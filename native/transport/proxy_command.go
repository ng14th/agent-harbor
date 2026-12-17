package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const proxyHandshakeTimeout = 10 * time.Second
const proxyConfigLimit = 64 * 1024
const proxyResponseLimit = 32 * 1024

var proxyFailure = errors.New("proxy connection failed")
var proxyHostSyntax = regexp.MustCompile("^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*|[a-fA-F0-9:]+)$")

type proxyConfig struct {
	Proxy struct {
		Type     string `json:"type"`
		Host     string `json:"host"`
		Port     int    `json:"port"`
		Username string `json:"username"`
	} `json:"proxy"`
	Password string `json:"proxyPassword"`
}

func validProxyHost(host string) bool {
	return len(host) <= 253 && proxyHostSyntax.MatchString(host)
}

func readProxyConfig(path string) (proxyConfig, error) {
	var config proxyConfig
	file, err := os.Open(path)
	if err != nil {
		return config, proxyFailure
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > proxyConfigLimit {
		return config, proxyFailure
	}
	raw, err := io.ReadAll(io.LimitReader(file, proxyConfigLimit+1))
	if err != nil || len(raw) > proxyConfigLimit || json.Unmarshal(raw, &config) != nil {
		return config, proxyFailure
	}
	p := config.Proxy
	if !validProxyHost(p.Host) || p.Port < 1 || p.Port > 65535 ||
		(p.Type != "http" && p.Type != "socks5") || len(p.Username) > 255 ||
		strings.Contains(p.Username, ":") ||
		strings.ContainsAny(config.Password, "\x00\r\n") || len(config.Password) > 3*4096 ||
		(p.Username != "" && (len(config.Password) == 0 || (p.Type == "socks5" && len(config.Password) > 255))) {
		return config, proxyFailure
	}
	for _, char := range p.Username {
		if char < ' ' {
			return config, proxyFailure
		}
	}
	return config, nil
}

func connectHTTPProxy(conn net.Conn, config proxyConfig, host string, port int) (io.Reader, error) {
	authority := net.JoinHostPort(host, strconv.Itoa(port))
	auth := ""
	if config.Proxy.Username != "" {
		auth = "Proxy-Authorization: Basic " +
			base64.StdEncoding.EncodeToString([]byte(config.Proxy.Username+":"+config.Password)) + "\r\n"
	}
	if _, err := fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n%s\r\n", authority, authority, auth); err != nil {
		return nil, proxyFailure
	}
	reader := bufio.NewReader(io.LimitReader(conn, proxyResponseLimit))
	response, err := http.ReadResponse(reader, &http.Request{Method: http.MethodConnect})
	if err != nil || response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, proxyFailure
	}
	// ReadResponse may prefetch the SSH banner. Drain only bytes already buffered
	// by the HTTP parser, then resume raw streaming without the HTTP header limit.
	return io.MultiReader(io.LimitReader(reader, int64(reader.Buffered())), conn), nil
}

func proxyTargetAddress(host string) []byte {
	if addr, err := netip.ParseAddr(host); err == nil {
		if addr.Is4() {
			bytes := addr.As4()
			return append([]byte{1}, bytes[:]...)
		}
		bytes := addr.As16()
		return append([]byte{4}, bytes[:]...)
	}
	return append([]byte{3, byte(len(host))}, host...)
}

func connectSOCKSProxy(conn net.Conn, config proxyConfig, host string, port int) (io.Reader, error) {
	method := byte(0)
	if config.Proxy.Username != "" {
		method = 2
	}
	var reply [4]byte
	if _, err := conn.Write([]byte{5, 1, method}); err != nil {
		return nil, proxyFailure
	}
	if _, err := io.ReadFull(conn, reply[:2]); err != nil || reply[0] != 5 || reply[1] != method {
		return nil, proxyFailure
	}
	if method == 2 {
		user, password := config.Proxy.Username, config.Password
		auth := append([]byte{1, byte(len(user))}, user...)
		auth = append(append(auth, byte(len(password))), password...)
		if _, err := conn.Write(auth); err != nil {
			return nil, proxyFailure
		}
		if _, err := io.ReadFull(conn, reply[:2]); err != nil || reply[0] != 1 || reply[1] != 0 {
			return nil, proxyFailure
		}
	}
	request := append([]byte{5, 1, 0}, proxyTargetAddress(host)...)
	if _, err := conn.Write(binary.BigEndian.AppendUint16(request, uint16(port))); err != nil {
		return nil, proxyFailure
	}
	if _, err := io.ReadFull(conn, reply[:]); err != nil || reply[0] != 5 || reply[1] != 0 || reply[2] != 0 {
		return nil, proxyFailure
	}
	var addressBytes int64
	switch reply[3] {
	case 1:
		addressBytes = 4
	case 4:
		addressBytes = 16
	case 3:
		if _, err := io.ReadFull(conn, reply[:1]); err != nil {
			return nil, proxyFailure
		}
		addressBytes = int64(reply[0])
	default:
		return nil, proxyFailure
	}
	if _, err := io.CopyN(io.Discard, conn, addressBytes+2); err != nil {
		return nil, proxyFailure
	}
	// Reads consumed only handshake bytes, not payload after the reply.
	return conn, nil
}

// runProxyCommand is OpenSSH's raw stdin/stdout tunnel, not the manager's
// JSONL protocol. The only secret passed to this mode is the local file path.
func runProxyCommand(ctx context.Context, args []string, stdin io.Reader, stdout io.Writer) error {
	if len(args) != 3 || !validProxyHost(args[1]) {
		return proxyFailure
	}
	port, err := strconv.Atoi(args[2])
	if err != nil || port < 1 || port > 65535 {
		return proxyFailure
	}
	config, err := readProxyConfig(args[0])
	if err != nil {
		return proxyFailure
	}
	connect, cancel := context.WithTimeout(ctx, proxyHandshakeTimeout)
	defer cancel()
	deadline, _ := connect.Deadline()
	dialer := net.Dialer{}
	socket, err := dialer.DialContext(connect, "tcp", net.JoinHostPort(config.Proxy.Host, strconv.Itoa(config.Proxy.Port)))
	if err != nil {
		return proxyFailure
	}
	conn := socket.(*net.TCPConn)
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	if conn.SetDeadline(deadline) != nil {
		return proxyFailure
	}
	handshake := connectHTTPProxy
	if config.Proxy.Type == "socks5" {
		handshake = connectSOCKSProxy
	}
	source, err := handshake(conn, config, args[1], port)
	if err != nil || conn.SetDeadline(time.Time{}) != nil {
		return proxyFailure
	}
	cancel()
	// EOF from OpenSSH closes only the TCP write side. Keep draining the
	// reverse stream. If the remote closes first, returning lets this short-
	// lived process exit even if its stdin copier is still waiting for input.
	inputFailed := make(chan struct{}, 1)
	go func() {
		if _, err := io.Copy(conn, stdin); err != nil {
			inputFailed <- struct{}{}
			_ = conn.Close()
			return
		}
		_ = conn.CloseWrite()
	}()
	if _, err := io.Copy(stdout, source); err != nil || ctx.Err() != nil {
		return proxyFailure
	}
	select {
	case <-inputFailed:
		return proxyFailure
	default:
		return nil
	}
}
