# Network configuration

Agent Harbor runs locally by default at `http://localhost:4310`. The public
repository does not configure a VPN provider, domain, Mesh IP, or certificate.

## Default service

`agent-harbor install` creates a loopback-only service: `io.agentharbor.app` on
macOS and `agent-harbor.service` on Linux. The installer does not read private
deployment settings or configure remote access.

After installation, `agent-harbor start 4333` switches the localhost service to
`http://localhost:4333`, restarting it if already running. The port and browser
origin are saved for later starts and restarts. `agent-harbor start` without a
port preserves the configuration; reinstalling resets the port to 4310. Ports
must be decimal integers from 1 to 65535.

## Custom deployment

Keep your VPN setup, DNS records, certificates, and service definition outside
the checkout, such as in your user's configuration directory. Your own launchd,
systemd, or process-manager configuration can start `node server/index.js` from
the app checkout with these environment variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `HOST` | Address present on the server to bind | `127.0.0.1` |
| `PORT` | Main HTTP or HTTPS port | `4310` |
| `PUBLIC_ORIGIN` | Exact browser origin, including scheme and nonstandard port | `http://localhost:4310` |
| `TLS_CERT_FILE` | Certificate file path; set together with the key | Unset; HTTP |
| `TLS_KEY_FILE` | Private key file path | Unset |
| `ALLOWED_CLIENT_CIDRS` | Comma-separated CIDRs permitted by actual socket source IP | Unset; no source IP filter |
| `LOCAL_PORT` | Optional second loopback listener for local administration; use a different port from `PORT` | Unset |
| `VPN_ONLY` | Set to `1` to label the deployment as VPN-only in server metadata; enforce access with the bind address, CIDRs, and network policy | Unset |

The built-in installer explicitly sets `ALLOWED_CLIENT_CIDRS` to loopback
addresses. A custom deployment must supply the source restrictions appropriate
to its network. Forwarded IP headers do not bypass the source filter. Host and
Origin validation use `PUBLIC_ORIGIN`; first-time setup requires loopback access.

Manage your custom service separately from the built-in localhost service.
`agent-harbor install` writes the default service definition again, and
`agent-harbor uninstall` removes the app's default data directory. Avoid running
both services against the same ports or data directory.

## Troubleshooting

1. Verify the app responds locally at `http://localhost:4310/api/auth` when the
   default service or a local administration listener is enabled.
2. Verify DNS resolves to the address configured for your deployment.
3. Verify the server has that address and is listening on the intended port.
4. For VPN access, verify both devices are enrolled in the intended network,
   client routes cover the server address, and network policies permit traffic.
5. Check HTTPS certificate validation, the exact browser origin, and allowed
   source CIDRs after establishing the TCP connection.

Some VPNs do not support a device connecting to its own VPN address. Test remote
access from another enrolled device and use loopback for local administration.
