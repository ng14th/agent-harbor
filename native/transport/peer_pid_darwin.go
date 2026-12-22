package main

import "syscall"

const peerPIDSupported = true

// LOCAL_PEERPID is a kernel-authenticated PID from the connected Unix socket.
// SOL_LOCAL = 0, LOCAL_PEERPID = 2 on macOS.
func unixPeerPID(fd int) (int, error) {
	return syscall.GetsockoptInt(fd, 0, 2)
}
