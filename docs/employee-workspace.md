# Employee Workspace

Employee Workspace is a separate entry point at `/employee/`. In the Admin Workspace, click the avatar and select **Chuyển site** to open the employee view with the same Admin login; **Chuyển site Admin** returns to Admin. The Employee site always uses the Team's configured default working directory for new tasks, including the switched Admin view. Admin can override the default only when creating a session in the Admin site. Existing tasks keep their original working directory. New tasks wait idle until the first chat message. The switched view projects existing Team sessions with filtered user requests and final results, without raw logs or paths. Existing administrative Team sessions inherit the host-level sudo policy. Reauthorize once in Admin Server information after the service restarts; restricted Employee tasks never inherit host sudo.

## Employee accounts

1. Sign in as Admin and open **Nhân viên** in the header (or `/employee/admin.html`).
2. Create a distinct username and password of at least 12 characters.
3. Assign specific Teams with an existing, dedicated default working directory configured in Team settings. Legacy Teams without a default temporarily retain the prior per-account grant. Optionally enter the reviewed, shareable role MD for each member. The employee cannot edit Team configuration. The creation dialog has Task information, Members and Leader support tabs. The Team folder is read-only in creation; select any subset of Team members; the configured Leader is mandatory. Model and effort come from the administrator-managed agent profiles. In Admin, the Leader agent information stores default helper model, effort and concurrency; saving defaults never enables helpers. Admin can apply the defaults only to new sessions, or to currently running sessions of the same Team and Leader that already opted in; disabled and stopped sessions are not changed and incompatible sessions are reported. Each new session/task explicitly decides whether to enable helpers, with an adjustable concurrency of 1–10.
4. Enable execution only after assessing the Team's provider credentials, permissions and working directory. It is off by default. Employees use the separate login at `/employee/`.

The workspace displays only assigned Teams, tasks created by that account, bounded progress/status summaries, safe error categories, reviewed role MD, a count of code changes, and explicitly produced output files. Existing Admin sessions are not assigned to an employee automatically. Agent commands, provider responses, account IDs, raw logs, workspace paths and Git diffs are not part of the employee API response. HTML output previews are static, sandboxed, and cannot run scripts; media is delivered from the task output namespace using opaque versioned references.

Revoking an account immediately revokes its login sessions. It does not cancel a Team execution that has already started; an administrator can stop that session in Admin.

## Security boundary

The Employee API requires its own session cookie and applies account/Team/task authorization server-side. Restricted provider permissions are enforced. Employee requests cannot select arbitrary host paths, override model/effort or grant full access/sudo. The server validates roster membership and the mandatory Leader; optional Leader support uses the Admin-configured defaults and the read-only review helper pool, never sudo. **CLI processes still run under the server OS account**. Provider-level permissions are not multi-tenant filesystem/process isolation. Before allowing untrusted employees to execute arbitrary prompts, use isolated OS accounts/containers, dedicated credentials and review output publishing policy. Do not grant execution in directories containing secrets or shared production data. Admin view is not a second authentication role; its default project is represented by an opaque ID and its existing agent output is available through scoped media references.

The current employee workspace is local-host Team execution only; SSH companion and Windows execution are not enabled.

## Verification

`npm run build` and `node --import ./test/setup-env.js --test test/mixed-teams.test.js`. The integration suite exercises a real Team runner with local mock provider CLIs (no third-party model calls or real user data), account scoping, server-side summary filtering, restricted creation, sandboxed output, follow-up and revocation.

For a local-only rollout, set `HARBOR_EMPLOYEE_LOCAL_ONLY=1`. The employee pages, APIs and Admin site-switch controls are restricted to direct loopback requests with the configured localhost port; forwarded/public-origin access is denied.

The conversation occupies the left pane. The right pane switches between **Review kết quả** and searchable **Workspace kết quả**, with the live Team flow below. Media previews preserve the intrinsic aspect ratio, and video opens in a native-control player. Markdown artifact links in the Admin switched view become scoped buttons for the exact shared file.
