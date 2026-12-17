package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestPreviewFramesStayScopedAndReleaseMemory(t *testing.T) {
	m := &manager{}
	payload := bytes.Repeat([]byte{0, '\n', 0xff, 0x7f}, 65536)
	var source bytes.Buffer
	source.WriteString("{\"ready\":true}\n\x0017:262144\n")
	source.Write(payload)
	source.WriteString("{\"after\":true}\n")
	var lines []string
	seen := false
	m.readFrames(&source, func(frame []byte) { lines = append(lines, string(frame)) }, func(id string, data []byte) {
		if len(lines) != 1 || id != "17" || !bytes.Equal(data, payload) || m.buffered.Load() < int64(len(payload)) {
			t.Fatal("lost frame data or reservation")
		}
		seen = true
	})
	if !seen || len(lines) != 2 || lines[1] != "{\"after\":true}\n" || m.buffered.Load() != 0 {
		t.Fatal("frame boundary or budget mismatch")
	}
}

func TestPreviewRejectsInvalidLengthsAndPartialPayloads(t *testing.T) {
	for _, data := range []string{"\x001:0\n", "\x001:262145\n", "\x001:3\nab", "\x00x:2\nab", "\x001:bad\nab"} {
		m := &manager{}
		m.readFrames(strings.NewReader(data), func([]byte) { t.Fatal("unexpected JSON frame") }, func(string, []byte) { t.Fatal("invalid binary frame dispatched") })
		if m.buffered.Load() != 0 {
			t.Fatal("preview reservation leaked")
		}
	}
	m := &manager{}
	m.buffered.Store(maxBuffered - 6)
	m.readFrames(strings.NewReader("\x001:2\nab"), func([]byte) { t.Fatal("unexpected JSON frame") }, func(string, []byte) { t.Fatal("exceeded shared budget") })
	if m.buffered.Load() != maxBuffered-6 {
		t.Fatal("peer's reservation changed")
	}
}
