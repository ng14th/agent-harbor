package main

import "errors"

const peerPIDSupported = false

func unixPeerPID(fd int) (int, error) {
	return 0, errors.New("Unix peer credentials unavailable")
}
