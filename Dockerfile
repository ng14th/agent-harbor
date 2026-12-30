FROM golang:1.24-bookworm AS transport
WORKDIR /build
COPY native/transport/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /harbor-transport .

FROM rust:1.88-bookworm AS host
WORKDIR /build
COPY native/host/Cargo.toml native/host/Cargo.lock ./
COPY native/host/src ./src
RUN cargo build --release --locked

FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/employee/package.json ./apps/employee/package.json
COPY common/package.json ./common/package.json
COPY scripts/prepare-pty.js ./scripts/prepare-pty.js
RUN npm ci
COPY apps ./apps
COPY common ./common
COPY vite.config.js ./vite.config.js
COPY scripts ./scripts
RUN npm run build && npm prune --omit=dev \
    && node --input-type=module -e "import { prunePty } from './scripts/prune-pty.js'; prunePty(process.cwd())"

FROM node:24-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash ca-certificates curl git openssh-client procps tmux \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4310 \
    HOME=/home/node \
    DATA_DIR=/home/node/.local/share/terminal-monitor \
    WORKSPACE_ROOT=/home/node/workspaces \
    NPM_CONFIG_PREFIX=/home/node/.local \
    PATH=/home/node/.local/bin:$PATH \
    LANG=C.UTF-8
ENV HARBOR_REQUIRE_NATIVE=1 \
    HARBOR_HOST_BINARY=/app/native-bin/harbor-host \
    HARBOR_TRANSPORT_BINARY=/app/native-bin/harbor-transport
COPY --from=transport /harbor-transport ./native-bin/harbor-transport
COPY --from=host /build/target/release/harbor-host ./native-bin/harbor-host
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
COPY conversation-team ./conversation-team
COPY common ./common
COPY runtime/team-browser ./runtime/team-browser
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/employee/package.json ./apps/employee/package.json
COPY apps/employee/server ./apps/employee/server
COPY scripts ./scripts
RUN mkdir -p /home/node/.local/share/terminal-monitor /home/node/.local/bin /home/node/workspaces \
    && chown -R node:node /home/node
USER node
EXPOSE 4310
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:4310/api/auth').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
