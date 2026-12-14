package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strings"
	"testing"
	"time"
)

func TestSSHFixture(t *testing.T) {
	mode := os.Getenv("HARBOR_TRANSPORT_TEST_HELPER")
	if mode == "" {
		return
	}
	encoder := json.NewEncoder(os.Stdout)
	_ = encoder.Encode(map[string]string{"type": "ready"})
	if mode == "html" {
		_, _ = io.WriteString(os.Stdout, `{"html":"`+strings.Repeat("<", 4096)+`"}`+"\n")
		time.Sleep(time.Hour)
		os.Exit(0)
	}
	if mode == "slow" {
		time.Sleep(time.Hour)
		os.Exit(0)
	}
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		var message map[string]any
		if json.Unmarshal(scanner.Bytes(), &message) == nil {
			_ = encoder.Encode(map[string]any{"id": message["id"], "text": "Tiếng Việt 🦀"})
		}
	}
	os.Exit(0)
}

type messageWriter chan []byte

func (w messageWriter) Write(data []byte) (int, error) {
	w <- append([]byte(nil), data...)
	return len(data), nil
}

func TestWireDoesNotExpandHTMLBeyondFrameBudget(t *testing.T) {
	input, writer := io.Pipe()
	output := make(messageWriter, 16)
	done := make(chan struct{})
	go func() { run(context.Background(), input, output); close(done) }()
	defer func() { _ = writer.Close(); <-done }()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"HARBOR_TRANSPORT_TEST_HELPER": "html"}
	if system := os.Getenv("SYSTEMROOT"); system != "" {
		env["SYSTEMROOT"] = system
	}
	if err = json.NewEncoder(writer).Encode(request{ID: "open", Type: "ssh-open", Connection: "html", Command: executable, Args: []string{"-test.run=^TestSSHFixture$"}, Env: env}); err != nil {
		t.Fatal(err)
	}
	timer := time.After(10 * time.Second)
	for {
		select {
		case data := <-output:
			var event struct{ Message map[string]string }
			if err = json.Unmarshal(data, &event); err != nil {
				t.Fatal(err)
			}
			if event.Message["html"] != "" {
				if len(data) > 4096+256 {
					t.Fatalf("wire expanded HTML frame: %d bytes", len(data))
				}
				return
			}
		case <-timer:
			t.Fatal("missing HTML frame")
		}
	}
}

func TestFiftyPeersAndSlowInputRemainIsolated(t *testing.T) {
	output := make(messageWriter, 2048)
	m := &manager{ctx: context.Background(), output: json.NewEncoder(output), peers: make(map[string]*peer)}
	defer func() {
		m.mu.Lock()
		peers := make(map[string]*peer)
		for id, p := range m.peers {
			peers[id] = p
		}
		m.mu.Unlock()
		for id, p := range peers {
			m.closePeer(id, p)
		}
		m.wg.Wait()
		if m.buffered.Load() != 0 {
			t.Error("queued frame budget leaked on shutdown")
		}
	}()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 50; index++ {
		mode := "echo"
		if index == 0 {
			mode = "slow"
		}
		env := make(map[string]string)
		for _, entry := range os.Environ() {
			parts := strings.SplitN(entry, "=", 2)
			if len(parts) == 2 && parts[0] != "" {
				env[parts[0]] = parts[1]
			}
		}
		env["HARBOR_TRANSPORT_TEST_HELPER"] = mode
		if !m.open(request{Connection: fmt.Sprint(index), Command: executable, Args: []string{"-test.run=^TestSSHFixture$"}, Env: env}) {
			t.Fatalf("peer %d did not start", index)
		}
	}
	if m.open(request{Connection: "51", Command: executable}) {
		t.Fatal("capacity exceeded")
	}
	// The first worker never drains stdin. Overflow must close only that worker.
	for index := 0; index < 200; index++ {
		m.receive(request{Type: "ssh-send", Connection: "0", Message: json.RawMessage(`{"data":"` + strings.Repeat("x", 32000) + `"}`)})
	}
	m.receive(request{Type: "ssh-send", Connection: "49", Message: json.RawMessage(`{"id":"healthy"}`)})
	timer := time.After(10 * time.Second)
	for {
		select {
		case data := <-output:
			var event struct {
				Connection string
				Message    struct {
					ID   string
					Text string
				}
			}
			if err := json.Unmarshal(data, &event); err != nil {
				t.Fatal(err)
			}
			if event.Message.ID == "healthy" {
				if event.Connection != "49" || event.Message.Text != "Tiếng Việt 🦀" {
					t.Fatalf("crossed channel: %s", data)
				}
				return
			}
		case <-timer:
			t.Fatal("slow peer blocked another server")
		}
	}
}

func TestRemoteFramesPreserveUnicodeAndReleaseBudget(t *testing.T) {
	m := &manager{}
	var messages []map[string]string
	m.readPeer(strings.NewReader("{\"text\":\"Tiếng Việt 🦀\"}\n{\"text\":\"next\"}\n"), func(frame []byte) {
		var message map[string]string
		if err := json.Unmarshal(frame, &message); err != nil {
			t.Fatal(err)
		}
		messages = append(messages, message)
	})
	if len(messages) != 2 || messages[0]["text"] != "Tiếng Việt 🦀" || messages[1]["text"] != "next" {
		t.Fatalf("corrupt frames: %#v", messages)
	}
	if m.buffered.Load() != 0 {
		t.Fatal("frame budget leaked")
	}
}

func TestOversizedAndIncompleteFramesNeverDispatch(t *testing.T) {
	for _, data := range []string{strings.Repeat("x", maxFrame+1), "{\"partial\":true}"} {
		m := &manager{}
		m.readPeer(strings.NewReader(data), func([]byte) { t.Fatal("invalid frame dispatched") })
		if m.buffered.Load() != 0 {
			t.Fatal("discarded frame budget leaked")
		}
	}
}

func TestFrameMemoryIsSharedAcrossConnections(t *testing.T) {
	m := &manager{}
	m.buffered.Store(maxBuffered - 3)
	m.readPeer(bytes.NewBufferString("large\n"), func([]byte) { t.Fatal("global budget exceeded") })
	if m.buffered.Load() != maxBuffered-3 {
		t.Fatal("another connection's reservation changed")
	}
}
