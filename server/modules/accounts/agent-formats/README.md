# Private agent layouts

`codex/layout.json`, `claude/layout.json` and `gemini/layout.json` are the runtime
templates consumed by `resource-copy.js` for create, clone, update and refresh.
`home` is relative to the private profile; the other paths are relative to `home`.
`extras` are optional shared assets, not required directories. Never put tokens,
account settings or login files into these templates.

```text
codex/                       claude/                     gemini/ (agy)
  AGENTS.md                    CLAUDE.md                   .gemini/
  skills/<name>/SKILL.md       skills/<name>/SKILL.md        GEMINI.md
  rules/*.rules                rules/*.md                    config/skills/<name>/SKILL.md
  agents/*.toml                agents/*.md                   config/rules/*.md
                                                             config/agents/*.md
```

The CLI reads the private profile, not the repository templates. Team members
also get real copies at their visible member root. For Codex and Claude the
runtime profile remains `auth/` for session compatibility. Antigravity links
one existing private account per team and keeps its original private HOME.
System profiles are never written. `agent.md` is Harbor's role, not a vendor
filename. A guide combines saved role and selected guidance when supplied.

## Vendor references

- OpenAI: [instructions](https://developers.openai.com/codex/guides/agents-md/),
  [rules](https://developers.openai.com/codex/rules/), [subagents](https://developers.openai.com/codex/subagents/),
  [skills](https://developers.openai.com/codex/skills/). The preferred user location is
  `$HOME/.agents/skills`; `$CODEX_HOME/skills` is a [compatibility location](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs).
  Harbor uses the latter for private copies without redirecting the user's HOME.
  Global and repository skills can still be discovered. Markdown rules contribute
  to AGENTS.md and are not converted to command approval policies.
- Anthropic: [memory and rules](https://code.claude.com/docs/en/memory),
  [skills](https://code.claude.com/docs/en/skills), [agents](https://code.claude.com/docs/en/sub-agents).
  `CLAUDE_CONFIG_DIR` selects the profile instead of `~/.claude`.
- Google: the `gemini` provider here runs **Antigravity (`agy`)**:
  [skills](https://antigravity.google/docs/skills), [rules](https://antigravity.google/docs/rules-workflows),
  [agents](https://antigravity.google/docs/subagents). Do not substitute the
  separate Gemini CLI layout, which uses [`.gemini/skills`](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md)
  and [`.gemini/agents`](https://github.com/google-gemini/gemini-cli/blob/main/docs/core/subagents.md).
