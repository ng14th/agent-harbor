# Network access

`https://terminal.lab14.io.vn:8443` is a private Cloudflare Mesh endpoint. The hostname resolves to `100.96.0.3`; it is not a public web entry point.

## Connecting

- On another device, connect Cloudflare One Client / WARP to the enrolled organization with Mesh routing enabled, then open `https://terminal.lab14.io.vn:8443`.
- On the service Mac, use `http://localhost:4310`. A same-device connection to its own Mesh IP can time out even while remote VPN access works.
- Turning off VPN removes the route to the Mesh IP. DNS can still resolve the hostname, but this does not make the service reachable over the public Internet.

The service listens only on `100.96.0.3:8443` and `127.0.0.1:4310`. The HTTPS listener allows socket source addresses in `100.96.0.0/12`. Forwarded IP headers do not bypass that check. It does not listen on the Mac's LAN address or on `0.0.0.0`.

## Verification — 2026-12-16

| Check | Result |
| --- | --- |
| Public DNS query through `1.1.1.1` | A record `100.96.0.3` |
| Listener bindings | Mesh `8443` and loopback `4310` only |
| Separate enrolled Mesh node, HTTPS `/api/auth` | HTTP `200`, TLS verification result `0` |
| Ordinary Docker bridge without Mesh, same HTTPS URL | Connection timeout |
| Service Mac, `http://localhost:4310/api/auth` | HTTP `200`, anonymous login state |
| Service Mac, its own Mesh HTTPS URL | Connection timeout |
| Certificate | Matches the hostname; valid until 2027-03-10 |

No VPN, firewall, DNS, authentication, or listener restrictions were changed during these checks.

For a device that fails while VPN is already enabled, check that it is enrolled in the correct organization, has a route to the Mesh subnet, and is permitted by the organization's device-to-device policies. Being connected to a consumer VPN or to WARP in DNS-only mode does not establish the required Mesh route.
