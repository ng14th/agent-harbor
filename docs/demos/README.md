# Demo clips

Both READMEs use the fresh English, dark-theme recordings captured on 2026-12-16. Each clip keeps the same dark caption background and loops.

| Clip | Duration | Previous duration | Frames | Size |
| --- | --- | --- | --- | --- |
| [Agent terminal / Shell](en/agent-terminal-dark.gif) | 63.20 s | 35.00 s | 13 | 1280 × 930 |
| [Agent team](en/agent-team-dark.gif) | 70.00 s | 29.68 s | 11 | 1280 × 930 |

## Recorded workflows

- Terminal: create a Codex terminal, type and send a request, read its real response, create a Shell in the same project, run a command, and switch between both sessions with retained output.
- Team: create a session with Coordinator, Developer, and Reviewer; configure coordination and submit a task; inspect assignments and the combined result; send a follow-up; watch both specialists working in the live graph; and read the next combined result.

The sample `greeting.js` exports a small greeting function. Agents review it without edits. The team leader delegates to both specialists and collects their replies. The follow-up compares a named greeting with an empty name.

## Source and pacing

These are new native Safari captures of the current application, taken through Computer Use against a separate loopback-only demo instance. Its database, project, accounts, and sessions are isolated from the running workspace. Agent replies and Shell output are real; no prior GIF or screenshot is reused in these English clips.

The GIFs present recorded keyframes rather than a continuous real-time take. Browser chrome is cropped, frames are resized, and English captions plus a progress line are added. Scenes hold for 2.2–10 seconds, with the longest pauses on responses. Idle waiting and form-entry navigation are condensed. Both clips are substantially longer than their predecessors.

The older Vietnamese GIFs remain in `vi/` as previous recordings; the READMEs now display the new English clips.

## Verification

All 24 source frames were reviewed in contact sheets. Both encoded GIFs were fully decoded to check every frame, exact delays, dimensions, infinite looping, and total duration. Decoded terminal-switching and parallel-team frames were inspected at full size. README asset links were checked locally. This update changes media and documentation only.
