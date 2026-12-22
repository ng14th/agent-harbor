// harbor-transport owns SSH I/O. Its only control interface is authenticated-parent stdio.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
)

const maxServers = 50

var version = "dev"

const maxFrame = 16 * 1024 * 1024
const maxPreviewWindow = 256 * 1024
const maxQueued = 8 * 1024 * 1024
const maxBuffered = 32 * 1024 * 1024

type request struct {
	ID         string            `json:"id"`
	Type       string            `json:"type"`
	Connection string            `json:"connection"`
	Command    string            `json:"command"`
	Args       []string          `json:"args"`
	Env        map[string]string `json:"env"`
	PreviewV1  bool              `json:"previewV1"`
	Message    json.RawMessage   `json:"message"`
}

type peer struct {
	command *exec.Cmd
	input   io.WriteCloser
	queue   chan []byte
	done    chan struct{}
	once    sync.Once
	mu      sync.Mutex
	queued  int
	closed  bool
}

type manager struct {
	ctx      context.Context
	output   *json.Encoder
	raw      io.Writer
	writeMu  sync.Mutex
	mu       sync.Mutex
	peers    map[string]*peer
	wg       sync.WaitGroup
	buffered atomic.Int64
}

func (m *manager) reserve(count int) bool {
	for {
		current := m.buffered.Load()
		if current+int64(count) > maxBuffered {
			return false
		}
		if m.buffered.CompareAndSwap(current, current+int64(count)) {
			return true
		}
	}
}

func (m *manager) releaseInput(p *peer, count int) {
	p.mu.Lock()
	p.queued -= count
	p.mu.Unlock()
	m.buffered.Add(-int64(count))
}

// Reserve partial frames before allocating them; 50 unterminated frames cannot grow unchecked.
func (m *manager) readPeer(reader io.Reader, consume func([]byte)) {
	m.readFrames(reader, consume, nil)
}

// The optional prefix is NUL + decimal request ID + ":" + decimal size + LF.
// Only negotiated links may send raw payloads, which share the JSON frame budget.
func (m *manager) readFrames(reader io.Reader, consume func([]byte), binary func(string, []byte)) {
	input := bufio.NewReaderSize(reader, 4096)
	var frame []byte
	reserved := 0
	defer func() { m.buffered.Add(-int64(reserved)) }()
	for {
		part, err := input.ReadSlice('\n')
		if len(frame)+len(part) > maxFrame || !m.reserve(len(part)) {
			return
		}
		reserved += len(part)
		frame = append(frame, part...)
		if err == bufio.ErrBufferFull {
			continue
		}
		if err != nil {
			return
		}
		if binary != nil && frame[0] == 0 {
			if len(frame) > 32 {
				return
			}
			id, size, ok := strings.Cut(string(frame[1:len(frame)-1]), ":")
			if _, err := strconv.ParseUint(id, 10, 64); !ok || err != nil || len(id) > 16 {
				return
			}
			length, err := strconv.ParseUint(size, 10, 32)
			if err != nil || length == 0 || length > maxPreviewWindow || !m.reserve(int(length)) {
				return
			}
			reserved += int(length)
			payload := make([]byte, length)
			if _, err := io.ReadFull(input, payload); err != nil {
				return
			}
			binary(id, payload)
		} else {
			consume(frame)
		}
		m.buffered.Add(-int64(reserved))
		reserved = 0
		frame = nil
	}
}

func (m *manager) emit(value any) {
	m.writeMu.Lock()
	defer m.writeMu.Unlock()
	// A closed parent pipe means no client remains; main also closes peers on stdin EOF.
	_ = m.output.Encode(value)
}

func (m *manager) reply(id string, err bool) {
	if id == "" {
		return
	}
	if err {
		m.emit(map[string]any{"id": id, "error": "Native transport operation failed"})
	} else {
		m.emit(map[string]any{"id": id, "result": map[string]bool{"ok": true}})
	}
}

func (m *manager) closePeer(id string, p *peer) {
	p.once.Do(func() {
		p.mu.Lock()
		p.closed = true
		p.mu.Unlock()
		close(p.done)
		_ = p.input.Close()
		_ = p.command.Process.Kill()
		m.mu.Lock()
		if m.peers[id] == p {
			delete(m.peers, id)
		}
		m.mu.Unlock()
		m.emit(map[string]any{"event": "ssh-close", "connection": id})
	})
}

func (m *manager) open(r request) bool {
	if r.Connection == "" || len(r.Connection) > 128 || len(r.Args) > 128 || r.Command == "" {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.peers) >= maxServers || m.peers[r.Connection] != nil {
		return false
	}
	cmd := exec.CommandContext(m.ctx, r.Command, r.Args...)
	cmd.Env = make([]string, 0, len(r.Env))
	for key, value := range r.Env {
		if strings.ContainsAny(key, "=\x00") || strings.ContainsRune(value, 0) {
			return false
		}
		cmd.Env = append(cmd.Env, key+"="+value)
	}
	input, err := cmd.StdinPipe()
	if err != nil {
		return false
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		_ = input.Close()
		return false
	}
	// Drain stderr directly; credentials and SSH diagnostics never become protocol frames.
	cmd.Stderr = io.Discard
	if err = cmd.Start(); err != nil {
		_ = input.Close()
		_ = output.Close()
		return false
	}
	p := &peer{command: cmd, input: input, queue: make(chan []byte, 64), done: make(chan struct{})}
	m.peers[r.Connection] = p
	m.wg.Add(2)
	go func() {
		defer m.wg.Done()
		defer func() {
			for {
				select {
				case data := <-p.queue:
					m.releaseInput(p, len(data))
				default:
					return
				}
			}
		}()
		for {
			select {
			case <-p.done:
				return
			case data := <-p.queue:
				_, err := p.input.Write(data)
				m.releaseInput(p, len(data))
				if err != nil {
					m.closePeer(r.Connection, p)
					return
				}
			}
		}
	}()
	go func() {
		defer m.wg.Done()
		var binary func(string, []byte)
		if r.PreviewV1 && m.raw != nil {
			binary = func(id string, payload []byte) {
				m.writeMu.Lock()
				defer m.writeMu.Unlock()
				// Keep the small header and the exact bytes contiguous across peers.
				_ = m.output.Encode(map[string]any{"event": "ssh-preview-bytes", "connection": r.Connection, "id": id, "length": len(payload)})
				_, _ = m.raw.Write(payload)
			}
		}
		m.readFrames(output, func(line []byte) {
			var object map[string]json.RawMessage
			if json.Unmarshal(line, &object) != nil || object == nil {
				return
			}
			m.emit(map[string]any{"event": "ssh-message", "connection": r.Connection, "message": json.RawMessage(line)})
		}, binary)
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		m.closePeer(r.Connection, p)
	}()
	return true
}

func (m *manager) receive(r request) {
	if r.Type == "ssh-open" {
		m.reply(r.ID, !m.open(r))
		return
	}
	m.mu.Lock()
	p := m.peers[r.Connection]
	m.mu.Unlock()
	if p == nil {
		m.reply(r.ID, true)
		return
	}
	if r.Type == "ssh-close" {
		m.closePeer(r.Connection, p)
		m.reply(r.ID, false)
		return
	}
	if r.Type != "ssh-send" || len(r.Message) == 0 || len(r.Message) > 2*1024*1024 || !json.Valid(r.Message) {
		m.reply(r.ID, true)
		return
	}
	data := append(append([]byte(nil), r.Message...), '\n')
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	if p.queued+len(data) > maxQueued || !m.reserve(len(data)) {
		p.mu.Unlock()
		m.closePeer(r.Connection, p)
		return
	}
	p.queued += len(data)
	select {
	case p.queue <- data:
		p.mu.Unlock()
	default:
		p.queued -= len(data)
		m.buffered.Add(-int64(len(data)))
		p.mu.Unlock()
		m.closePeer(r.Connection, p)
	}
}

func run(ctx context.Context, input io.Reader, output io.Writer) {
	encoder := json.NewEncoder(output)
	// This is stdio, not HTML. Escaping '<' could inflate a remote frame sixfold.
	encoder.SetEscapeHTML(false)
	m := &manager{ctx: ctx, output: encoder, raw: output, peers: make(map[string]*peer)}
	m.emit(map[string]any{"type": "ready", "protocol": 1, "runtime": "go-transport", "maxServers": maxServers, "previewV1": true, "previewWindowV1": true, "proxyV1": true})
	scanner := bufio.NewScanner(input)
	scanner.Buffer(make([]byte, 4096), 3*1024*1024)
	for scanner.Scan() {
		var r request
		if json.Unmarshal(scanner.Bytes(), &r) == nil {
			m.receive(r)
		}
	}
	m.mu.Lock()
	peers := make(map[string]*peer, len(m.peers))
	for id, p := range m.peers {
		peers[id] = p
	}
	m.mu.Unlock()
	for id, p := range peers {
		m.closePeer(id, p)
	}
	m.wg.Wait()
}

func main() {
	if len(os.Args) >= 2 && os.Args[1] == "peer-pid" {
		if len(os.Args) == 3 && os.Args[2] == "--probe" {
			if !peerPIDSupported {
				os.Exit(1)
			}
			_, _ = io.WriteString(os.Stdout, "peer-pid-v1\n")
			return
		}
		if len(os.Args) != 2 {
			os.Exit(1)
		}
		pid, err := unixPeerPID(3)
		if err != nil || pid <= 0 {
			os.Exit(1)
		}
		_, _ = io.WriteString(os.Stdout, strconv.Itoa(pid)+"\n")
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "--version" {
		_, _ = io.WriteString(os.Stdout, "harbor-transport "+version+"\n")
		return
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if len(os.Args) > 1 && os.Args[1] == "proxy" {
		if runProxyCommand(ctx, os.Args[2:], os.Stdin, os.Stdout) != nil {
			_, _ = io.WriteString(os.Stderr, "Không kết nối được proxy.\n")
			os.Exit(1)
		}
		return
	}
	go func() { <-ctx.Done(); _ = os.Stdin.Close() }()
	run(ctx, os.Stdin, os.Stdout)
}
