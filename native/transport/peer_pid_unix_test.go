//go:build darwin || linux

package main

import (
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestUnixPeerPID(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "harbor-peer-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	address := &net.UnixAddr{Name: filepath.Join(dir, "socket"), Net: "unix"}
	server, err := net.ListenUnix("unix", address)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	client, err := net.DialUnix("unix", nil, address)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	accepted, err := server.AcceptUnix()
	if err != nil {
		t.Fatal(err)
	}
	defer accepted.Close()
	raw, err := accepted.SyscallConn()
	if err != nil {
		t.Fatal(err)
	}
	var pid int
	var peerErr error
	if err := raw.Control(func(fd uintptr) { pid, peerErr = unixPeerPID(int(fd)) }); err != nil {
		t.Fatal(err)
	}
	if peerErr != nil || pid != os.Getpid() {
		t.Fatalf("peer pid=%d want=%d err=%v", pid, os.Getpid(), peerErr)
	}
}
