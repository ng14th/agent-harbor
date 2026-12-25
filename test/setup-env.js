// Tests create their own monitors and workspaces. A test run launched inside
// an agent session must not inherit the running service's deployment settings.
for (const key of [
  'HOST', 'PORT', 'PUBLIC_ORIGIN', 'LOCAL_PORT', 'DATA_DIR', 'WORKSPACE_ROOT',
  'ALLOWED_CLIENT_CIDRS', 'TLS_CERT_FILE', 'TLS_KEY_FILE', 'SESSION_COOKIE_NAME',
  'HARBOR_DB_PROVIDER', 'DOCKER_LOCAL_SETUP', 'VPN_ONLY', 'HARBOR_IMAGE_ROOT', 'HARBOR_IMAGE_SCOPE', 'HARBOR_API_RESOURCE_LIBRARIES', 'HARBOR_API_SHARED_RESOURCES',
  'HARBOR_FFMPEG', 'HARBOR_MEDIA_BINARY', 'HARBOR_SESSION_OUTPUT', 'HARBOR_SUDO_WRAPPER', 'HARBOR_TERMINAL_ACTIVITY',
]) delete process.env[key];
