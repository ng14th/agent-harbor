# Agent Harbor monorepo

One Git repository in the primary terminal-monitor checkout, three workspace packages, one shared runtime host. Admin and Employee are modules in the same folder; neither needs a separate Git checkout.

```
apps/
  admin/
    src/                  Admin browser application (Team, Terminal, accounts)
    public/               Admin-only PWA manifest and push worker
    employee-management/  Admin-only employee account management UI
    index.html
  employee/
    web/                  Employee workspace UI, CSS, theme-specific assets
    server/               Employee authorization, scoped API and attachment picker
common/
  assets/                 Shared provider logos (including original Codex icon)
  public/icons/           Shared Harbor brand icons
  *.js                    Shared contracts, media/attachment helpers, Team logic
server/                   Common HTTP/service composition, Team runner, native integration
scripts/                  Build, package and service tooling
test/                     Cross-module and integration tests
native/                   Rust and Go helpers
```

- `npm run build`: build both sites into `dist/`.
- `npm run build:admin`: update Admin assets and its employee-management UI without overwriting Employee workspace assets.
- `npm run build:employee`: independently copy Employee workspace and common browser assets, without rebuilding Admin.
- Workspace commands: `npm run build -w @agent-harbor/admin` and `npm run build -w @agent-harbor/employee`.
- Public routes remain `/`, `/employee/`, `/employee/admin.html`, `/api/*` and `/api/employee/*`. The employee-management page remains admin-only.
- The existing root `server/index.js` remains the shared service entrypoint: both sites use one Team runtime and one database. Do not duplicate lifecycle/account/media logic in Employee or bypass scope checks. Source-only web files are not needed in the packaged runtime; Employee server and common libraries are included.
- Browser modules must not import another site's private source. Shared pure contracts and assets belong in `common/`.
