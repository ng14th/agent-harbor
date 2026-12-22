# Input tokens and prompt logs in team sessions

[Tiếng Việt](team-input-tokens.vi.md)

One user question can produce several model calls. A session's total input is the sum of input across those calls, not the length of the original question or the size of files on disk.

## What contributes to input

| Stage | Leader | Worker |
| --- | --- | --- |
| Conversation initialization / restoration | The CLI loads provider-specific configuration, system/developer instructions, tools, and conversation history. | The same process, using the worker's own conversation and configuration. |
| Harbor context | Role and prepared resource-index references, team roster, coordination and permission rules, and acceptance protocol. | The worker's role and resource directory references, team roster, and rules for reporting to or consulting the leader. |
| Work turn | The user request, new messages, checkpoint, and coordination instructions for the current round. | The relevant request, new messages, checkpoint, assignment, and completion criteria. |
| Resources actually read | Project files, skills, documents, tool results, and images that the CLI/model includes in context. | Resources the worker includes in context while carrying out the assignment. |
| Subsequent model calls | The leader's history, previous output/tool calls, worker reports, and new tool results. | The worker's history, previous output/tool calls, and new tool results. |

After an agent acknowledges a turn, Harbor resends only changed context, task, policy, and checkpoint sections. Messages use the cursor belonging to that native thread. This reduces the text Harbor sends again; history remains in the context managed by the CLI/provider. Keeping the same thread does not guarantee a cache hit.

When the team runtime starts, Harbor prepares immutable `role.md` snapshots and a per-agent resource reference index from the configured rule/skill libraries. The versioned, session-local index lives outside the prompt and does not contain full rule or skill contents. Bootstrap supplies only a short reference and lookup policy. Each agent reads its role, reuses guidance already present in context, looks up relevant resources, and opens only the matching files. TEAM lists peer role directories relative to a shared root. API agents retain read-only access to their configured resources; missing directories do not block the workspace or other valid resources.

Harbor launches each CLI with the agent's own configuration and authentication. Only an authorized leader receives the current session's sudo environment. Agents discover shared resources from the directories configured for them.

Harbor sends the bootstrap when a thread has not acknowledged it or references/configuration change. Older threads receive the compact bootstrap once and retain compatible task, policy and checkpoint acknowledgements. When the catalog changes, the next request carries an updated reference rather than repeating the full skill/rule list in each prompt. Within a dispatch, subsequent copies of long, identical message text point to the first full copy. Sender, target, order and timestamps remain in each message. Unique content, acceptance criteria and messages containing inline image references are sent in full. Review helpers also reference exact duplicates of the active user task and the assignment or report they are reviewing.

A local 10-agent fixture measured 49,444 → 41,334 bytes across the initial Harbor prompts (−16.4%). Adding three identical long reports reduced the aggregate from 126,894 to 68,904 bytes (−45.7%). These figures measure Harbor payload size. Use the per-agent provider usage and prompt log to measure billed input and cache behavior on real tasks.

Starting a CLI, reading model/effort settings, or listing files on disk does not automatically put all their contents into the model. Resources contribute to input only when their contents or metadata enter context. Skills may first appear through a catalog or brief instructions, with their full contents loaded when the agent reads a relevant skill. Exact behavior depends on the CLI.

In a review planning batch, identical long assignments or reports appear once per field. Each request keeps its worker, ID and acceptance criteria, and each individual reviewer receives the complete request. Text with inline image references stays inline. Direct API agents can request a known section of a workspace file or permitted resource using the inclusive, 1-based `start_line` and `end_line` options on `read_file`. Omit both options to read the whole file.

Effort is not a text block that adds a fixed number of tokens. It can affect reasoning, tool rounds, and output. CLI compaction, summarization, or retries may also create additional model calls when the CLI/provider performs them.

## Cache reads, cache writes, and total input

- Caching reuses matching context; it does not remove that context from the meaning of total input. Cache hits may reduce computation, latency, or price. Do not add cache reads to a total input count that already includes them.
- OpenAI reports cached input as part of input. Reused context must match the prefix and satisfy provider conditions; the same session does not guarantee a hit. See [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).
- The Claude API separates `input_tokens`, `cache_creation_input_tokens`, and `cache_read_input_tokens`. Normalized total input is the sum of those three fields. Cache writes and cache reads have separate pricing. For direct team calls, Harbor requests the 5-minute ephemeral cache on a follow-up or tool continuation when less than five minutes have elapsed since the previous request started. That elapsed time includes response generation and tool execution. Harbor saves the start time across reconnects. Isolated first calls and cold follow-ups begin without a cache write request. Cache writes can cost extra and a hit depends on the prefix, model and provider cache state. [Claude prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- Gemini/API input, cache, output, and thinking counts depend on what the API/transport exposes. Do not infer cache usage from character counts. Antigravity ACP may not expose every detail. See [Gemini token usage](https://ai.google.dev/gemini-api/docs/tokens).

For example, if a call reports 30,000 total input tokens, including 25,000 cache-read tokens, the remainder is 5,000; the total is not 55,000. Two consecutive calls using a large context may both report large input counts. Cache reads do not mean zero input. Token totals are neither an invoice nor an account quota percentage.

## Viewing raw prompts

Open **Agent flow → Raw prompt log** in a team session. The timeline follows Harbor's dispatch order; workers may run in parallel and finish in a different order. Select an agent on the diagram or use the filter to see its entries. The leader filter includes review turns associated with that leader.

Select an entry to inspect the exact prompt, dispatch time with milliseconds, role, provider, configured model/effort, permissions, thread/session, request, and status. Turns with a schema show it separately. Model `default` means the provider/CLI uses its default; it does not imply that the actual model name has been identified. Record character and byte counts are not input-token counts.

- CLI: prompts are logged immediately before Codex `turn/start`, a Claude user message, or Antigravity `session/prompt`. This also covers `turn/steer`, review planning, reviews, and permission approvals. These are the prompts Harbor hands to the CLI, not complete copies of every internal request the CLI sends to its provider. Internal system prompts, resources the CLI reads itself, KV caches, and internal tool rounds are not reconstructed through guesswork.
- Direct API: in addition to the Harbor prompt, each model call in the tool loop has a separate JSON record containing system instructions, tool definitions, history, and tool results. JSON is formatted for readability; base64 image data is replaced with an omission notice. Provider-reported usage appears under **API-reported usage** when available. API records are linked to their parent Harbor turn and do not represent new tasks.
- The status “Dispatched · no end recorded” confirms that the dispatch was saved, not that the provider completed it. Dispatched prompts remain logged even if the CLI/API fails. An abruptly stopped runner may have no completion marker.
- Logging begins with turns run after the update; earlier prompts are not reconstructed. Older team runners upgrade while idle on the next continuation/request, retaining native history. Turns running on older runtimes do not receive simulated logs.

Logs live outside conversation history and checkpoints and are not automatically loaded into agent prompts. Lists load metadata only; full contents load when a turn is selected. Polling does not replace the raw prompt currently being read. The logger does not collect authentication headers or environment credentials; literal text supplied by users/agents in prompts is retained for auditing. Log files use `0600` permissions, directories use `0700`, and the API requires authentication and returns `Cache-Control: no-store`. Permanently deleting session memory also deletes its logs; pause, resume, and restart preserve them.
