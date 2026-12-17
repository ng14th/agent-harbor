package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

const tunnelBanner = "SSH-FIXTURE\n"
const tunnelData = "client fixture"

type proxyFixture func(net.Conn) error

func proxyListener(t *testing.T, handle proxyFixture) (int, <-chan error) {
	t.Helper()
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	_ = listener.SetDeadline(time.Now().Add(3 * time.Second))
	done := make(chan error, 1)
	go func() {
		conn, err := listener.Accept()
		if err == nil {
			defer conn.Close()
			_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
			err = handle(conn)
		}
		done <- err
	}()
	return listener.Addr().(*net.TCPAddr).Port, done
}

func proxyArgs(t *testing.T, kind, user, password string, proxyPort int, host string) []string {
	t.Helper()
	file := filepath.Join(t.TempDir(), "proxy.json")
	data, err := json.Marshal(map[string]any{
		"proxy":         map[string]any{"type": kind, "host": "127.0.0.1", "port": proxyPort, "username": user},
		"proxyPassword": password,
		"password":      "unrelated ssh fixture password",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return []string{file, host, "22"}
}

func proxyTransfer(t *testing.T, args []string, done <-chan error, expected string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	out := new(bytes.Buffer)
	if err := runProxyCommand(ctx, args, strings.NewReader(tunnelData), out); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if out.String() != expected {
		t.Fatalf("wrong tunnel bytes: got %d, want %d", out.Len(), len(expected))
	}
}

func echoAfterEOF(conn net.Conn, input io.Reader, padding string) error {
	data, err := io.ReadAll(input)
	if err != nil || string(data) != tunnelData {
		return fmt.Errorf("wrong client stream: %q (%v)", data, err)
	}
	_, err = io.WriteString(conn, padding+string(data))
	return err
}

func TestProxyHTTPTransfersBufferedBytes(t *testing.T) {
	for _, authenticated := range []bool{false, true} {
		t.Run(strconv.FormatBool(authenticated), func(t *testing.T) {
			const extra = proxyResponseLimit + 200
			padding := strings.Repeat("x", extra)
			user, secret, authorization := "", "", ""
			if authenticated {
				user, secret, authorization = "user", "pass", "Basic dXNlcjpwYXNz"
			}
			port, done := proxyListener(t, func(conn net.Conn) error {
				reader := bufio.NewReader(conn)
				req, err := http.ReadRequest(reader)
				if err != nil {
					return err
				}
				if req.Method != "CONNECT" || req.Host != "[::1]:22" || req.Header.Get("Proxy-Authorization") != authorization {
					return fmt.Errorf("unexpected request method, host or fixture authorization")
				}
				if _, err := io.WriteString(conn, "HTTP/1.1 200 Connection Established\r\n\r\n"+tunnelBanner); err != nil {
					return err
				}
				return echoAfterEOF(conn, reader, padding)
			})
			proxyTransfer(t, proxyArgs(t, "http", user, secret, port, "::1"), done, tunnelBanner+padding+tunnelData)
		})
	}
}

func expectProxyBytes(input io.Reader, expected []byte) error {
	data := make([]byte, len(expected))
	if _, err := io.ReadFull(input, data); err != nil {
		return err
	}
	if !reflect.DeepEqual(data, expected) {
		return fmt.Errorf("unexpected fixture bytes: %v", data)
	}
	return nil
}

func TestProxySOCKSTransfersFragmentedReplies(t *testing.T) {
	cases := []struct {
		host           string
		user, password string
		address        []byte
	}{
		{"target.example", "", "", append([]byte{3, 14}, "target.example"...)},
		{"127.0.0.1", "user", "pass", []byte{1, 127, 0, 0, 1}},
		{"::1", "user", "pass", []byte{4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1}},
	}
	for _, c := range cases {
		t.Run(c.host, func(t *testing.T) {
			port, done := proxyListener(t, func(conn net.Conn) error {
				method := byte(0)
				if c.user != "" {
					method = 2
				}
				if err := expectProxyBytes(conn, []byte{5, 1, method}); err != nil {
					return err
				}
				if _, err := conn.Write([]byte{5}); err != nil {
					return err
				}
				if _, err := conn.Write([]byte{method}); err != nil {
					return err
				}
				if method == 2 {
					if err := expectProxyBytes(conn, []byte{1, 4, 'u', 's', 'e', 'r', 4, 'p', 'a', 's', 's'}); err != nil {
						return err
					}
					if _, err := conn.Write([]byte{1, 0}); err != nil {
						return err
					}
				}
				if err := expectProxyBytes(conn, append(append([]byte{5, 1, 0}, c.address...), 0, 22)); err != nil {
					return err
				}
				if _, err := conn.Write([]byte{5, 0, 0, 3}); err != nil {
					return err
				}
				if _, err := conn.Write(append([]byte{1, 'a', 0, 22}, tunnelBanner...)); err != nil {
					return err
				}
				return echoAfterEOF(conn, conn, "")
			})
			proxyTransfer(t, proxyArgs(t, "socks5", c.user, c.password, port, c.host), done, tunnelBanner+tunnelData)
		})
	}
}

func TestProxyDenialsReturnGenericErrorWithoutOutput(t *testing.T) {
	for _, kind := range []string{"http", "socks5"} {
		t.Run(kind, func(t *testing.T) {
			port, done := proxyListener(t, func(conn net.Conn) error {
				if kind == "socks5" {
					if err := expectProxyBytes(conn, []byte{5, 1, 2}); err != nil {
						return err
					}
					_, err := conn.Write([]byte{5, 255})
					return err
				}
				if _, err := http.ReadRequest(bufio.NewReader(conn)); err != nil {
					return err
				}
				_, err := io.WriteString(conn, "HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n")
				return err
			})
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			out := new(bytes.Buffer)
			args := proxyArgs(t, kind, "user", "fixture-secret", port, "target.example")
			if err := runProxyCommand(ctx, args, strings.NewReader(""), out); err != proxyFailure || out.Len() != 0 {
				t.Fatalf("wanted generic failure without stdout, got %v (%d bytes)", err, out.Len())
			}
			if err := <-done; err != nil {
				t.Fatal(err)
			}
		})
	}
}
