# Project structure

The repository keeps one Node application and frontend build. JavaScript modules
are grouped by responsibility; Go and Rust remain separate native projects.

Runtime connections and build flow are illustrated in
[Infrastructure diagrams](infrastructure.md).

```text
.
├── src/
│   ├── main.js                 # Frontend entrypoint and application composition
│   ├── app/                    # Language, theme, viewport and live connection lifecycle
│   ├── components/             # Shared browser controls, composer and Markdown rendering
│   ├── features/
│   │   ├── accounts/           # Account grouping and quota rendering
│   │   ├── servers/            # Server selection and monitoring UI
│   │   ├── teams/              # Team chat, flow, live updates and usage
│   │   ├── terminals/          # Terminal input, output, clipboard, touch and links
│   │   └── workspace/          # Session images, documents, review and preview UI
│   ├── styles/                 # Global styles, theme overrides and mobile navigation
│   ├── locales/                # Translation catalogs
│   └── assets/                 # Static artwork and its licenses
├── server/
│   ├── index.js                # HTTP/WebSocket entrypoint and application composition
│   ├── ssh-worker.js           # Stable SSH companion entrypoint
│   ├── infrastructure/         # Persistent store, authentication primitives and network policy
│   ├── runtime/                # Native host adapter and OS file/folder pickers
│   └── modules/
│       ├── accounts/           # Profiles, credentials, installation, models and usage
│       ├── agents/             # Provider execution and persistent agent conversations
│       ├── servers/            # SSH connections, proxy, askpass and monitoring
│       ├── teams/              # Team orchestration, approval, pause, inbox and sudo
│       ├── terminals/          # Terminal sessions, API terminal and socket binding
│       └── workspace/          # Images, documents, Git review and web preview
├── shared/                     # Environment-independent code used by frontend and backend
├── native/
│   ├── host/                   # Rust metrics and PTY host
│   └── transport/              # Go SSH transport
├── test/                       # Node unit and integration tests
├── scripts/                    # Build, release, installation and service scripts
├── bin/                        # User-facing CLI entrypoint
├── docs/                       # Architecture and verification documentation
└── plans/                      # Implementation and deployment records
```

## Placement rules

- Name documentation files in lowercase, using hyphens between words, such as
  `README.md`, `project-structure.md` and `native-runtimes.md`.
- Put feature-specific browser code and CSS together in `src/features/<feature>/`.
  Reusable browser controls and their CSS belong in `src/components/`.
- Keep global CSS in `src/styles/`. The existing stylesheet import order in
  `src/main.js` defines the cascade and must be preserved during file moves.
- Put backend behavior in the corresponding `server/modules/<feature>/`.
  Storage and network primitives belong in `server/infrastructure/`; OS and
  native binary adapters belong in `server/runtime/`.
- Keep `shared/` independent of browser and server APIs. For example,
  `shared/installer-command.js` builds a command consumed by both environments.
- Keep `src/main.js`, `server/index.js`, `server/ssh-worker.js` and
  `bin/agent-harbor.js` at their existing paths. Service launch commands and
  remote SSH clients use these entrypoints.
- Keep the existing `test/*.test.js` convention and npm scripts. A file move
  must update imports, helper executable URLs, build/release inputs and tests.

## Generated output

`dist/`, `native-bin/`, `native/host/target/`, `node_modules/` and `release/`
contain generated output or dependencies and remain ignored by Git. Runtime
databases, certificates, provider profiles and session data are separate from
the source directory layout.

## Verification

After changing the directory layout, run `npm run build`, `npm test` and
`HARBOR_REQUIRE_NATIVE=1 node scripts/smoke-native.js`. A release check uses
`npm run package:release` after native binaries have been built. Production
packages include `server/`, `shared/` and the frontend bundle; they do not need
the frontend source tree.

### Directory migration validation — 2026-12-14

- Moved 78 files; application and SSH entrypoints, native sources, assets and
  test discovery paths stayed in place. JavaScript changes are limited to
  imports and executable paths, plus the release input list.
- Checked 278 relative imports/helper URLs and found no missing files or
  references to the moved files' old paths. Executable file modes were preserved.
- `npm run build` passed. Generated JavaScript and CSS were byte-identical to
  the pre-migration build; all eight stylesheet sources and their import order
  were preserved.
- `npm test` passed: 330 tests, zero failures and zero skips.
- Native-required monitoring and real PTY smoke passed in the source checkout.
- `npm run package:release` passed in an isolated temporary copy. The packaged
  application passed the same native-required smoke without a `src/` directory;
  the existing workspace release output was preserved.
