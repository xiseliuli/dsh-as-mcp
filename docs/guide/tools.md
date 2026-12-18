# Tools, Worktrees & Server Push

[← Back to README](../../README.md) · English | [中文](tools.zh.md)

## Tools

The data-returning tools (`dsh_info`, `session_list`, `session_usage`, `session_messages`, `file_list`,
`workspace_list`) also declare an output schema and return `structuredContent` beside the text block, so a
schema-aware client can read the object directly instead of parsing JSON out of text.

| Tool | What it does |
| --- | --- |
| `dsh_info` | Endpoint, version and uptime, token source, enabled groups, available harness services, usage/cost availability, the `catalog` of accepted providers, agent presets and sandbox mode, `toolAvailability` — the tools that passed every rule (`availableTools`, comparable with `tools/list`), those this deployment cannot serve, and why — and the push feed URIs in `notes`. `probeSearch` additionally exercises a real search to say whether the index answers, rather than just whether the tool is enabled. |
| `workspace_create` | Register a directory as a DSH workspace (creating it if needed; pass `createDirectory: false` to require that it already exists). |
| `workspace_list` | Every registered workspace with id, path, title, directory status, and the `sessionIds` **attached to the registration**, in the group's manual order (created with `workspaceId`, or attached later with `session_move`; a session merely run in that directory is not listed) — that count is not the number of sessions whose `cwd` happens to be the directory; `session_list { cwd }` answers that. |
| `workspace_delete` | Unregister a workspace (files and session history untouched); idempotent. |
| `workspace_rename` | Rename a workspace registration — the label the DSH sidebar shows and its rename action writes. The directory, every session and every group membership are untouched, so this is the safe way to make a caller-created workspace recognisable to the human. A blank `title` is refused, as the UI refuses it. |
| `session_move` | Attach an existing session to a workspace group, or detach it again — the sidebar's drag-between-groups action. The session keeps its log and its working directory; only the group membership changes, and `workspace_list`/`session_list` report the new grouping. `action` defaults to `attach`; `detach` leaves the session outside every group (where a `cwd`-only session already lives). |
| `session_reorder` | Move a session to a position in its workspace's manual order — the sidebar's drag-to-reorder action, which is what the DSH UI stores when the view is "Manual". `beforeSessionId` is the row the session should precede; omit it to move the session to the end of the group. The session must already be in that workspace's manual sequence. |
| `session_create` | Start a DSH agent session bound to a workspace or bare directory, optionally with its own Git checkout. Model selection falls back to this DSH instance's default route (`provider` and `model` must be given together — a half pair is refused before the session exists — and an unroutable pair still creates the session but reports `modelSelectionError`). Pass `worktree: true` (or `{ name, from }`) to create a Git branch and checkout from the workspace after the session exists and make it the session's live working directory: a session created with `workspaceId` keeps that workspace group (its durable directory stays the workspace), while a cwd-only session stays ungrouped. The reply carries the `worktree` record and the new `workingDirectory`; a failed worktree request leaves the session usable in the workspace and reports `worktreeError` (retry with `worktree_create`), and a profile with no worktrees service is refused before the session is created. |
| `worktree_create` | Create a Git branch and checkout from a session's current checkout and make it that session's working directory — the DSH UI's "New worktree" option, for a session that already exists (refused while a turn is running; concurrent worktree calls on one session are serialized). `name` is the new branch and the directory under the source checkout's `.agents/worktrees/`; `from` is a local commit, branch or tag (default the checkout's `HEAD`); uncommitted files stay in the source checkout, and an existing branch or checkout name fails. The reply carries `path`, `branch`, `baseCommit`, `repositoryRoot` and `from` — keep it for `worktree_restore`. Needs the worktrees service. |
| `worktree_restore` | Check a session's worktree out again at the recorded `path` after it was removed outside the session: the `branch` is checked out when it still exists, otherwise recreated at `baseCommit`, under the recorded `repositoryRoot`. The session's working directory is not changed, and uncommitted changes lost with the directory cannot be recovered. Pass the record `worktree_create` (or `session_status.worktree`) returned. Needs the worktrees service. |
| `session_fork` | Branch a session (live or restored from disk) into a child that inherits its event prefix, optionally up to `atSeq` (event position) or `atTurn` (turn boundary); with no boundary the harness picks the latest completed turn. Continuing from that point costs one turn, not a replay, and `session_usage` reports the inherited prefix separately. |
| `session_set_model` | Change the provider route and model later turns use: start cheap, escalate for a hard turn, or fall back when a route is unavailable. `reasoningEffort` optionally raises the thinking budget for the same route. The reply's per-model usage shows which route spent what. |
| `session_rename` | Set an explicit user title on a session, so what an external harness names a task stays the name a human sees in the DSH UI (and automatic title generation stops). A session currently held open by another DSH process is refused by the harness. |
| `session_search` | Search session **message content** (FTS tokens/phrases), returning `sessionId`, a snippet, and (when the session listing is readable) the match's `cwd`/`updatedAt`/`running` plus `parentSessionId`/`origin` for subagent sessions; the harness caps a search at 20 and reports `hasMore`. Matching is FTS tokens/phrases (not arbitrary substrings), and multiple terms must all match. **Opt-in:** shipped compositions configure `session-query` with `openAt: "never"`, in which case the tool explains how to enable the index instead of searching. |
| `session_list` | Live session summaries, most recently updated first; `includeTitle` also folds each session's latest title (one log read per session), `includeWorktree` folds each row's live `workingDirectory` and the forge panel's `worktree` record (one projection read per session — how rows of one workspace are told apart when each works in its own checkout), and `cwd`/`running` filter before the limit applies. Rows carry `archived` and `pinned` flags read from the same registry sets the DSH sidebar's archive and pin actions write. A subagent session carries `parentSessionId` and `origin: "subagent"`, and `origin` (`root` / `subagent`) filters before the limit, so the flat list becomes a tree view. The reply carries `total` (matches before the cut) and `truncated` when the limit hid some. |
| `session_status` | One session's live state, for work started with `session_prompt { wait: false }`: `running`, the open `turn`/`step`, the newest event (`lastEventSeq`/`lastEventAt`), `idleMs` (how long the log has been quiet), `stalled` (running but silent for a minute — a symptom, not a verdict), how the last turn ended (`lastTurn.reason`), and `failure` when it ended abnormally. When the profile can read session projections it also reports `workingDirectory` (the directory the session currently works in — a worktree checkout after it entered one) and `worktree` (the forge panel's record for a worktree it created); a change in either counts as a change for `waitMs`, so a held call reports entering a worktree instead of sleeping to its bound. `waitMs` holds the call until something changes or the bound elapses (capped at 60 s), so a supervisor polls once per change instead of on a guessed interval. Read-only. |
| `session_prompt` | Send one task to a DSH session; by default waits for the turn and returns the reply, the tool calls the agent made, that turn's wall-clock duration (`turn.durationMs`), and its token usage plus the session's running total. `toolCalls` controls how much of each call is echoed: `summary` (default) gives name/id/argument size, `full` also the arguments (bounded by `maxArgumentChars`), `none` just counts. Attach screenshots with `images` (png/jpeg/webp/gif, at most 4; the harness decodes them, so a header-only file that `file_read_image` would sniff is refused as malformed). Pass an `idempotencyKey` and a retried call returns the existing turn instead of sending the task twice — with `wait: true` that retry *waits* for the turn, which is how a caller awaits work it queued with `wait: false`. If the client sends a `progressToken`, the wait reports `notifications/progress` at most once a second, and its message separates the elapsed wait from the log silence (`turn 3: 2 tool call(s), 41s elapsed, log quiet for 12s`). `maxReplyChars` optionally caps the agent's final reply (a cut reply reports `replyTruncated` and its original `replyChars`), and `turn.models` lists the `provider/model` routes that answered. An abnormal ending is reported, not returned as an ordinary reply: `turn.failure` carries `{kind, message}` for the harness's `error`/`blocked`/`max-tokens`/`interrupted` endings, and for the two conditions the wait detects itself — `unreadable` (the log stopped being readable mid-wait) and `vanished` (the turn stopped without a `turn/end`); a completed turn carries no failure block, and `aborted: true` keeps meaning "the caller cancelled". A client cancellation (`notifications/cancelled` for this call) stops the turn and settles the wait with `turn.aborted: true` — the endpoint routes that notification itself, because the SDK version in use only acknowledges it. The usage snapshot carries `partial: true` only when it was taken while the turn was still running; a turn that settled on cancellation has final numbers. A second prompt **from this connection** while a turn is running waits behind it (the endpoint runs one turn at a time per session) instead of entering the harness inbox; a second MCP client is what queues a message behind a running turn, and `mode: "steer"` folds one into the running turn. |
| `session_messages` | Read a session's user/assistant transcript; `sinceSeq`/`role` make it an incremental poll, `maxCharsPerMessage` caps each message (a cut message reports `truncated` and its original `chars`), each message carries the `id` that queue mutations address (and user messages carry the admission `requestId` that `idempotencyKey` derives), `includeToolCalls` folds each assistant message's tool calls (name, call id, argument JSON length, and — once the tool has answered — the result's length and error flag) into the transcript, `includeToolResults` adds each tool result as its own `role: "tool"` row (callId, text, error) so one read covers the whole timeline (`"errors"` keeps only the failed ones); assistant and tool rows carry `turn`/`step`, and `turn: N` (or `fromTurn`/`toTurn`) narrows a read to one turn or a phase, and `beforeSeq` pages backwards so a transcript longer than the window stays reachable (pass the oldest seq you hold; the tail of the older window comes back). The reply carries `total` (messages matched by the filters) and `truncated` when the limit window hid older ones. |
| `session_queue` | Without `messageId`/`action`, list the session's **pending** inbox with the ids queue mutations address (a queued message has no transcript event yet, so `session_messages` cannot show it); each row carries its text, image count, and the harness's inbox `source` kind (a message queued through this endpoint reports `user` — it is the harness's classification, not a client identity). With `messageId` + `action`, mutate one: `remove` (it never runs), `edit` (replace its text; the id is preserved), or `steer` (deliver it into the running turn). `session_cancel` stops the running turn; this changes the work waiting behind it. |
| `session_tool_result` | Read one recorded tool result, addressed by `callId` (from `session_messages { includeToolCalls: true }`) or by `toolName` (the most recent completed call of that tool): the text, its original length, whether the harness marked it an error, `maxChars` to cap it, and `from: "end"` to keep the tail (a stack trace ends with the error). Debug a failing tool without re-reading the transcript. |
| `session_cancel` | Ask the agent to stop its current turn. |
| `session_archive` | Archive a session — the same registry-global archive the DSH sidebar's archive action writes. An archived session leaves the UI's grouping and its future turns are refused, but its log is kept, so `session_unarchive` restores it. Archiving a session that still has running work is refused unless `stopActivity: true` is passed, which also asks that work to stop; that flag is deliberately something the caller must ask for. Nothing is deleted. |
| `session_unarchive` | Return an archived session to its recorded position in the DSH UI. Idempotent: an id that is not archived is not an error, and the log was never touched, so the session is visible and promptable again. |
| `session_pin` | Pin a session to the top of the DSH UI's session list (the same pin set the sidebar writes). The session must exist and must not be archived; pinning is idempotent. |
| `session_unpin` | Remove a session from the DSH UI's pin set. Idempotent: an id that is not pinned is not an error. |
| `session_command_list` | The slash commands this session's agent can run — each with a one-line description, an optional `input` hint and a `permitted` flag — so a caller can see that a command exists while this endpoint deliberately will not run it (the admitted set is `/compact`, `/plan`, `/goal`, `/export`; `/permission` and `/feedback` are refused on purpose). A command executes without a model turn — the handler is invoked directly — which makes this the cheap way to compact a long session, export its log, enter plan mode or set a goal, exactly as a human typing into the DSH composer would. Read-only; run one with `session_command`. |
| `session_command` | Execute one slash command against a session's agent without spending a model turn, as if the human had typed it into the DSH composer: give the `command` with or without its leading slash, with its arguments in the same string (`"compact"`, `"/export"`, `"/goal <objective>"`, `"/plan off"`). The run goes through the harness's own command registry, so it is the same execution a human typing the line produces and the session log records it; the reply carries the harness's `commandId`, `ok` (`false` when the handler itself reported an error result), the handler's `text` and the `sourceEventSeq` it recorded when it reported one. Only the user-plane commands are admitted (`/compact`, `/plan`, `/goal`, `/export`); `/permission` (which would change the session permission preset) and `/feedback` (which would write the user's own review records) are refused before any handler runs, so a refused call writes nothing to the session log, and a name that is not registered on this profile is refused with the admitted set listed. A name or argument the registry did not admit is an error saying nothing was logged. Call `session_command_list` first to see the exact names and the input hint this agent accepts. |
| `session_goal` | Read or mutate the session's durable goal — the long-running objective the harness's round driver keeps advancing across turns, which is how a caller delegates multi-hour work instead of holding one turn open. `action` is `get` (which returns the `goal` or `null`), or one of `create` (needs `objective`), `edit` (needs `objective` and/or `maxGoalRounds`), `pause`, `resume`, `complete`, `clear`; every action except `create` acts on the goal that exists now, so its ref comes from a read rather than from the caller. Pass `expectedRevision` (from a previous read) to refuse a mutation whose goal changed underneath you — the equivalent of the DSH UI's conflict handling. A goal reports `id`, `revision`, `objective`, `phase` (`active`/`paused`/`blocked`/`complete`), `activation` (`armed`/`disarmed`), `maxGoalRounds`, `roundsStarted`, `blockedReason` when blocked, and `createdAt`/`updatedAt`; `clear` returns `goal: null` (and `cleared: true`), while `complete` returns the completed goal. |
| `agent_list` | Every agent this DSH instance currently holds live — one per session with an agent in memory — with its `sessionId`, the `status` it reports (`idle`/`running`) and whether it is a `root` (not spawned by another agent). This answers "what is DSH doing right now", which `session_list` cannot: that tool sees every session on disk, while this one sees only live agents. Under `session.scope: "owned"` only agents of sessions this endpoint created or forked are reported. Read-only. |
| `subagent_tree` | The sessions one session spawned, as the DSH Subagent panel renders them: each child\'s `id`, `createdAt`, `mode` (one-shot/external/continuable/unknown) and `label` when it has one. With `includeDescendants` the whole subtree is returned too, each row carrying `parentId` and `depth`; a child that could not be read appears with a `reason` (`corrupt`/`unsupported`/`unavailable`) instead of being dropped. Read-only; `session.scope` applies to the parent session. |
| `skill_list` | The instruction library the DSH agent can load, as the harness reports it: each skill\'s `name`, `description`, `whenToUse`, `provider`, `source` (project/user/runtime/bundled), model/user invocability and `path` when it is a file. `cwd` selects the project-scoped providers, so the same instance can offer different skills per checkout; `sessionId` reads the catalog through that session\'s agent preset (where the shipped presets\' bundled skills live — a host-only read sees fewer); `complete: false` means a provider is still loading and the list is not exhaustive. Read-only. Refused while `session.scope` is `"owned"`, because that catalog belongs to the instance rather than to a session. |
| `skill_read` | The full definition of one skill including its instruction body — the same text the DSH agent loads — so a caller can follow the user\'s own project conventions instead of inventing them. Give the exact `name` from `skill_list`; `sessionId` reads it through that session\'s preset and `cwd` selects the project scope. The body is bounded by `maxChars` (default 32 KiB, max 128 KiB) and flagged `textTruncated` when cut. Read-only. Refused while `session.scope` is `"owned"`. |
| `approval_list` | The approval requests currently blocking a turn, oldest first — the `approvalId` to answer, the `sessionId`/`toolName` that raised it, the harness `reason` (plus a localized `displayReason` when it has one), `createdAt` and the `expiresAt` it will be answered `rejected` at. Only populated when `approval.policy` is `"human"`; that is the setting which routes approvals raised by sessions this endpoint created to a connected client instead of deciding them. `includeSettled` also returns the recent decisions with who answered (`tool`, `elicitation`, `timeout`, `cancelled`), for audit. Also published as the `dsh://approvals` resource, so a client can subscribe and be told when something needs an answer. Read-only. |
| `approval_decide` | Answer one pending approval request as a human clicking Allow or Reject would: `decision: "allow"` lets the tool run once, `"reject"` refuses it, and an optional `reason` is recorded with the settlement. An id that is no longer pending (it timed out, the turn was cancelled, or another client answered) returns `decided: false` with the reason instead of an error, so a race is not a failure. Requires `approval.policy: "human"`. |
| `schedule_create` | Create a **Host** scheduled task: an instruction the harness delivers to a conversation at each occurrence, whether or not this endpoint or any client is connected. Give exactly one timing form — `rrule` (one `DTSTART` line plus one `RRULE` line, the RFC 5545 subset the DSH Automation page writes, e.g. `"DTSTART;TZID=Asia/Singapore:20260901T080000\nRRULE:FREQ=DAILY;COUNT=3"`), `afterSeconds` for a one-shot N seconds from now, or `everySeconds` for a fixed interval. `target` decides where each delivery lands: `"session"` updates an existing conversation (needs `sessionId`), `"new_once"` creates one conversation on the first delivery and reuses it, `"new"` starts a fresh conversation every time; the two new-conversation targets accept `cwd` and `agentPreset`. The default target is `"session"` when `sessionId` is given and `"new"` otherwise. The reply is the stored task with its generated id, `scheduledAt`, `status` and timing variant fields. Tasks are Host records, not session records, so this surface is refused while `session.scope` is `"owned"`. |
| `schedule_list` | One page of Host scheduled tasks, active ones first by next occurrence and paused/ended ones after. `active: true` keeps only active tasks, `false` only paused and ended ones; absent returns every task. `limit` is 1–200 (default 20) and `offset` skips rows. Each row carries the task `id`, `title`, `prompt`, its timing fields, `scheduledAt`, `status`, `target` and the last delivery once it has fired. Lists tasks any session created; refused while `session.scope` is `"owned"`. |
| `schedule_view` | One Host scheduled task by `scheduleId`, with the same fields `schedule_list` reports plus its delivery target detail. An id that no longer exists answers `{ "found": false, "id": ... }` rather than an error, so a cleanup loop stays idempotent. Refused while `session.scope` is `"owned"`. |
| `schedule_edit` | Change or remove one Host scheduled task. `action: "update"` needs at least one of `title`, `prompt`, a timing form (`rrule`, `afterSeconds` or `everySeconds`), a `target` (with `sessionId` for `"session"`, or `cwd`/`agentPreset` for `"new"`/`"new_once"`), or `active` — `false` pauses the task, `true` resumes it, and a resume may need a new timing when the old rule is exhausted. `action: "delete"` removes the task and its saved delivery records and accepts no change fields. `expectedUpdatedAt` is the lost-update guard: if the task changed after that read the call answers `conflict: true` and changes nothing. Outcomes are data, not errors: `{ updated: true, task }`, `{ deleted: true }`, `{ found: false }` or `{ conflict: true }`. Refused while `session.scope` is `"owned"`. |
| `forge_changes` | The change requests (pull requests) bound to a session, as the DSH forge panel shows them: each binding's `url` and `origin`, the repository and `number` once the forge resolved one, and the cached snapshot — `title`, `state`, `draft`, `author`, `headBranch`/`baseBranch`, `additions`/`deletions`, `mergeability`, `mergeReady`, `mergeMethods`, `reviewDecision`, `checksRollup` plus the `checks` themselves, `unresolvedThreads`, `updatedAt`. A binding whose snapshot could not be read is still reported with `failure` (for example `unauthenticated`), because that is what the panel shows too. `includeChecks` refreshes each request's checks through the forge (one call per request, needs forge sign-in; a failed refresh keeps the cached snapshot and marks `checksStale`), and `includeDiff` adds the changed-file listing bounded by `maxFiles`. Read-only — nothing is submitted, marked ready or merged. Needs the forge bundle and a session the harness currently holds live. |
| `forge_local_diff` | The local Git diff the forge panel shows for a session, so a caller can see what the agent actually changed. `scope` picks the panel view: `uncommitted` (default, everything not committed), `branch` (the session branch against its base), `staged` or `unstaged`. Without `path` the reply is a file listing — `path`, `previousPath`, `status`, additions/deletions, `hunks` count and the `binary`/`oversized`/`untracked` flags — bounded by `maxFiles` and `omitted`. With `path` it returns that one file's unified patch text, bounded by `maxChars` (default 16 KiB, max 64 KiB) and flagged `textTruncated` when cut. Read-only; needs the forge bundle and a live session. |
| `forge_branches` | The branches in a session's checkout and which one is `current` — the list the forge panel's branch selector offers, and what `worktree_create`'s `from` accepts as a base revision. Read-only; needs the forge bundle and a live session. |
| `session_usage` | Token usage per session (its subagents included by default): exact bucket counts, a per-model breakdown, optional per-turn detail, and money when a price plugin is installed. Pass `sessionIds` to tally several known sessions in one receipt, or `cwd` to total every session that ran in one workspace directory. |
| `file_read` | Read a UTF-8 file through DSH's filesystem service. Bounded by a byte limit; `offset`/`nextOffset` page through a larger file (both are **byte** offsets, so an offset at or past EOF is an empty complete read), `maxBytes` asks for a smaller window so reading a slice costs less, and `sha256: true` returns the whole file's hash as the compare-and-swap value for a later write/edit. |
| `file_read_image` | Read an image (png/jpeg/gif/webp/bmp, detected from the bytes) and return it as an MCP image block, preceded by a metadata block (path, mimeType, bytes), so you can look at a screenshot or chart instead of guessing. Capped at 8 MiB. |
| `file_write` | Create or replace a file through DSH's filesystem service. Missing parents are created by default (`createDirectories: false` requires them to exist), and `expectedSha256` makes the write compare-and-swap: it is refused when the file changed since the hash was read. |
| `file_edit` | Replace literal text (`oldText` → `newText`) in one file: exact match, unique unless `replaceAll`, nothing written on an ambiguous match, and `expectedSha256` refuses the edit when the file changed since it was read. Editing no longer costs a full read + write of the file. |
| `file_list` | List a directory through DSH's filesystem service; `recursive` walks subdirectories (bounded by `maxDepth` and an entry cap, with `truncated`) and gives each entry a relative `path`; `sha256: true` hashes each file for bulk change detection. |
| `file_delete` | Delete a single file through the filesystem seam, so the same path rules and sandbox as `file_read`/`file_write` apply. Files only: a directory is refused, because a recursive delete is a different operation and belongs in `shell_run` where the exact command is visible in the session log. `expectedSha256` makes it compare-and-swap (`file_read { sha256: true }` supplies the value) and needs the file to be readable within `limits.maxReadBytes` — the error says so when it is too large to verify. A path that does not exist is an error, not a no-op. |
| `file_move` | Move or rename a single file inside the filesystem seam: `source` and `destination` are each absolute or relative to `cwd`. The seam writes the destination first and removes the source afterwards, and the reply reports both phases: `operation` (`create`/`update`) and `sourceDeleted` — when the removal failed, `sourceFailure` carries the reason instead of the move pretending to be atomic. An existing destination is refused unless `overwrite: true`, in which case the current destination version is the guard. Files only; for a directory tree use `shell_run` with the exact `mv`. |
| `shell_run` | Run one command through DSH's shell service and wait for it. |
| `shell_start` | Start a command in the background (build, test run, dev server) and return a job id; optional watchdog. At most 16 jobs are retained: a finished one is evicted to make room, but a 17th *running* job is refused rather than silently stopping someone else's process. |
| `shell_output` | Read a background job's new output, once each, with `done`/`status`/`pendingBytes`; `truncated` says something was not delivered and `lossy` says the shell service itself dropped bytes (spill paths then hold the full stream). |
| `shell_kill` | Stop a background job (`jobId`) and wait briefly (`waitMs`) for it to settle; idempotent. |
| `shell_list` | Every background job with status, timestamps, exit code and unread bytes. |
| `dsh_tool_list` | The agent tools this endpoint permits, with the schema DSH's own agent sees. |
| `dsh_tool_call` | Run one of them directly, through the same pipeline the agent uses. `maxResultChars` caps what comes back so a large tool result does not flood the caller. |

The typical coding flow:

```
workspace_create { path: "/Users/me/project" }
  -> session_create { workspaceId: "..." }
  -> session_prompt { sessionId: "...", prompt: "Add a --verbose flag to the CLI and a test for it." }
```

`session_prompt` is how you get work done *by* DSH: the DSH agent plans, edits files, runs
its own tools, and can spawn subagents. `file_*` and `shell_run` are for when you want to do
something yourself without involving the agent.

`dsh_tool_call` is the third option: it runs one of DSH's *own* tools without spending a model
turn to decide to call it. Call `dsh_tool_list` first — it reports exactly what is permitted, and
a name it does not report is refused. Both require a `sessionId`, because that session's agent
*is* the policy: it is what makes the harness apply a sandbox, run guards, and file the call under
a transcript.

There is deliberately no session-less form. DSH registers a tool into the scope of the context
that registers it, and every tool package ships inside an agent preset, so the global layer is
empty — an unscoped listing really does return zero tools, and an unscoped call answers
`unknown tool`. A `dsh_tool_list` without a session therefore **fails loudly** rather than
reporting an empty toolbox, which would read as "nothing is permitted". For the agentless path
use `file_read` / `file_write` / `file_edit` / `file_list` / `shell_run`, which resolve the deployment policy
directly and need no session.

The permitted set is an **allow-list**, and it is deliberately narrow. Everything absent is
refused *and* hidden from `dsh_tool_list`. The omissions that matter:

- **`run_code`** is DSH's programmatic-tool-calling entry point: one call runs a program that
  can invoke *any other tool by name*. Exposing it would void the list entirely.
- **`cordis_run`, `cordis_define`, …** execute arbitrary plugin code. No shipped bundle mounts
  them, so a deny-list written against today's profile would be blind in exactly the profile
  that adds them — which is why this is an allow-list.
- **`ask_user_question` and `present`** reach the human at the keyboard.
- **`workflow`, `ralph`, `send_message`, `spawn_teammate`, `schedule_create`** start work that
  outlives the call; **`create_goal` and `update_goal`** sustain unattended execution.
- **`create_worktree`** (DSH 0.2.2+) changes the calling session's working directory. The same
  operation is exposed as the first-class `worktree_create`, which scopes it to a session this
  endpoint may address and reports the retained branch and checkout; admitting the model-facing
  tool would let an agent move whatever session it happens to be in and hide the record.

An operator can widen this deliberately with the `agentTools.allow` setting, or subtract from
the default with `agentTools.deny`.

### Session orchestration

Some work is not a single prompt. Compacting a long session, exporting its log, entering plan mode or
setting a goal are user-plane actions a human performs by typing a slash command into the DSH
composer; a durable goal also turns a one-turn request into an objective the harness's round driver
keeps advancing across turns. Neither path costs a model turn of its own. The intended flow:

```
session_command_list { sessionId }                                    # what this agent accepts; permitted marks the admitted set
  -> session_command { sessionId, command: "/compact" }               # run one; no model turn
  -> session_goal { sessionId, action: "create", objective: "Finish the migration", maxGoalRounds: 20 }
  -> session_goal { sessionId, action: "get" }                        # poll phase/revision...
     or subscribe to dsh://session/<id>/projections                   # ...or be told when the goal changes
  -> session_goal { sessionId, action: "pause", expectedRevision: 3 } # then resume / complete / clear
```

`session_command_list` reports each entry's `permitted` flag instead of hiding the refused commands, so
a caller can see that `/permission` and `/feedback` exist on the profile and that this endpoint
deliberately will not run them: `/permission` would change the session's permission preset and
`/feedback` would write the user's own review records, and neither reaches a handler or writes anything
to the session log. `session_status` reports the session's turn and log state, not the goal itself; the
goal's phase and revision come from `session_goal { action: "get" }`, and the
`dsh://session/<id>/projections` feed (which includes `goal`) publishes when it changes, so following a
goal is a poll or a subscription rather than a prompt per turn. A mutation without `expectedRevision`
acts on the goal that exists at that moment; pass the revision a read returned when two supervisors
could race.

### Scheduled automation

A scheduled task is the one surface here that outlives the process: the harness stores it and delivers
its prompt at each occurrence, so it keeps working when no MCP client is connected. Tasks are **Host**
records rather than session records — `schedule_list` shows tasks any session created, and `target`
decides whether a delivery updates one conversation, reuses a conversation created on first delivery, or
starts a fresh one each time:

```
schedule_create { title: "Daily dependency check", prompt: "Run the dependency audit and report",
                  rrule: "DTSTART;TZID=Asia/Singapore:20260901T080000\nRRULE:FREQ=DAILY",
                  target: "new_once", cwd: "/repo" }
schedule_create { title: "Check the build in ten minutes", prompt: "Check whether the build is green",
                  afterSeconds: 600, target: "session", sessionId }
  -> schedule_list { active: true }                       # id, next occurrence, status
  -> schedule_edit { scheduleId, action: "update", active: false }   # pause
  -> schedule_edit { scheduleId, action: "update", title: "..." , everySeconds: 3600 }
  -> schedule_edit { scheduleId, action: "delete" }       # removes the task and its deliveries
```

Because a Host record has no owning session, this whole surface is **refused while `session.scope` is
`"owned"`**: an ownership filter cannot be expressed on it, and a task's delivery target may name any
conversation on the instance. The refusal says so and points at `scope: "all"`. `expectedUpdatedAt`
carries the harness's own revision, so a stale edit answers `conflict: true` and changes nothing instead
of overwriting what the user just changed in the Automation page.

## Worktrees

A session can work in its own Git checkout of the same repository. The operation is the one the
DSH UI's "New worktree" option performs: a new branch is created from a revision, checked out under
the source checkout's `.agents/worktrees/`, and made the session's live working directory. This is
how several sessions in one workspace group each isolate their work.

The ordering is what keeps the sidebar grouping intact. `session_create { worktree: true }` creates
the session **first**, bound to the workspace (or bare directory) the caller named, then creates the
worktree from that checkout. The session's durable directory stays the workspace, so a session
created with `workspaceId` stays in that workspace group in the DSH UI; a session created with a
bare `cwd` was never in a group and stays ungrouped. Its tools, commands and prompts run in the
worktree. For a session that already exists, `worktree_create { sessionId, name?, from? }` performs
the same move and is refused while the session has a running turn (concurrent calls on one session
are serialized).

Typical flow:

```
session_create { workspaceId: "...", worktree: true }
  -> session_prompt { sessionId: "...", prompt: "Implement the feature here; main stays clean." }
  -> session_status { sessionId: "..." }          # workingDirectory is the new checkout
```

The reply of `session_create` (and of `worktree_create`) carries the record `worktree_restore`
needs: `path`, `branch`, `baseCommit`, `repositoryRoot` (plus the `from` revision, `null` for
`HEAD`). Keep it: if the checkout directory is removed outside the session, `worktree_restore`
checks that branch out again — recreating it at `baseCommit` when the branch was deleted too — and
does not change the session's current working directory. Uncommitted changes lost with the directory
cannot be recovered.

Two limits are worth stating. **The tools need a worktrees service**, shipped by the forge bundle
in DSH Desktop/Web; `dsh_info.harnessServices.worktrees` reports it, and `toolAvailability` names the
tools a profile cannot serve. On a profile without it, `session_create { worktree }` is refused
before a session is created and the rest of the endpoint is unchanged. **The worktree is not a
commit**: it is a branch plus a checkout, so uncommitted files stay in the source checkout and are
not copied, and an existing branch or checkout name fails rather than being reused.

`session_status` reports `workingDirectory` and the forge panel's `worktree` record when the profile
can read session projections, and `session_list { includeWorktree: true }` folds the same two fields
into its rows. The full host-side contract — service signatures, grouping proof, failure matrix and
the recommended order of operations — is `docs/WORKTREE-INTEGRATION-CONTRACT.md`; the capability
audit behind this release is `docs/NEW-CAPABILITIES-0.2.2.md`.

## Server push and the two transports

An MCP server cannot call a client on its own, so every "something changed" travels as a
resource notification. This endpoint publishes one change-feed surface over both standard push
channels, and each notification is **payload-less**: it names a synthetic resource, and the
client reads that resource for the JSON. No tools were added for this — the surface is still the
38 in the table above — and push has no configuration key: it is always on and costs nothing
while nobody subscribes.

| Client era | Handshake | Server→client channel | How push is requested |
| --- | --- | --- | --- |
| **2026-07-28 (modern)** | `server/discover`; every request carries its own `_meta` envelope plus the `mcp-protocol-version` / `mcp-method` headers, so there is no session | one long-lived `subscriptions/listen` stream | name the feeds in `notifications.resourceSubscriptions`; the server answers `notifications/subscriptions/acknowledged` and then publishes `notifications/resources/updated` |
| **2025-era Streamable HTTP** | `initialize` answers with an `Mcp-Session-Id`; later `POST`/`DELETE` carry it | that session's long-lived `GET` with `Accept: text/event-stream` | the endpoint advertises `resources.subscribe` and publishes its feeds to every live stateful session, so the same `notifications/resources/updated` frames arrive on the stream; `resources/read` fetches the payload |
| **stdio** (`bin/mcp-stdio.mjs`) | the bridge POSTs `initialize` over HTTP and keeps the issued session id | its own long-lived `GET` on that session | each notification, and any server→client request, is written to stdout as one JSON line; the channel reconnects with 500 ms→30 s backoff |

The bridge reacts to a stateless endpoint — an `initialize` that carried no session id, or a `GET`
answered `404`/`405` — by printing one push-disabled note and leaving request/reply untouched.

A concrete modern exchange (a 2025 client replaces steps 1–2 with the stateful handshake and its
GET stream; the payloads are identical):

```json
// 1. open one stream and name the feeds. Session feeds exist with tools.session,
//    the job feeds with tools.shell; resources/list and resources/templates/list
//    advertise them.
{ "jsonrpc": "2.0", "id": 1, "method": "subscriptions/listen",
  "params": { "notifications": { "resourceSubscriptions": [
    "dsh://sessions",
    "dsh://session/<sessionId>/events",
    "dsh://session/<sessionId>/assistant",
    "dsh://jobs" ] } } }

// 2. the acknowledgement names the subset the server honored
{ "jsonrpc": "2.0", "method": "notifications/subscriptions/acknowledged",
  "params": { "notifications": { "resourceSubscriptions": [ … ] } } }

// 3. every change is one payload-less frame …
{ "jsonrpc": "2.0", "method": "notifications/resources/updated",
  "params": { "uri": "dsh://session/<sessionId>/events" } }

// 4. … and resources/read on that URI returns the data
{ "jsonrpc": "2.0", "id": 2, "method": "resources/read",
  "params": { "uri": "dsh://session/<sessionId>/events" } }
```

| Feed URI | Payload | Published when |
| --- | --- | --- |
| `dsh://sessions` | the session list as `session_list` reports it, minus titles (`sessions`, `total`) | a session is added, removed, created or disposed, starts or stops running, changes activity or status, or a subagent starts or ends |
| `dsh://session/{id}/events` | the newest durable events, projected to `{seq, type, at, turn, step, summary, error}` with `asOfSeq` (at most 64 events per read; `summary` is a bounded preview and `error` marks a failed tool result or an abnormal turn end) | every durable append to that session |
| `dsh://session/{id}/assistant` | live assistant frames `{seq, at, turn, step, kind, text, done}` with `asOfSeq` and `truncated`; `kind` is `start`, `text`, `reasoning`, `tool`, `finish` or `end`, and `seq` is monotonic per session | while a model turn streams — a frame for its start and end, then one per text, reasoning or tool-call delta, plus the finish frame |
| `dsh://session/{id}/status` | the same payload as `session_status` | any new durable event for that session, or a change in the agent's status |
| `dsh://session/{id}/projections` | the allowlisted projection values: `workingDirectory`, `worktree`, `goal`, `plan`, `todos`, `agentPreset`, `title` | a turn ends, an agent preset is selected, a user message is appended, or the goal changes |
| `dsh://jobs` | every background shell job this endpoint started (`jobs`) | a job starts or settles, or its status or pending bytes change |
| `dsh://jobs/{id}` | one job plus its retained output tail (`tail`, `tailTruncated`) | its output tail grows or its status changes |
| `dsh://session/{id}/turn` | the same payload as `session_status` | that turn settles — the resource from 0.52.86, still published immediately rather than coalesced |

**Backpressure, so a token stream does not become a request storm.** Publishes are coalesced per
URI: the first one goes out at once, later ones for the same URI collapse into a single trailing
publish after 150 ms (`PUSH_COALESCE_MS`), and different URIs never wait on each other. A token
stream therefore costs at most one notification per 150 ms per URI rather than one per token.
Turn settlement is the exception — it is a discrete event a caller is waiting for, so it is
published immediately. A notification is payload-less, so a burst of deltas costs one
`resources/read`, not one reply-sized payload per token. The live feeds are bounded in process:
the assistant buffer keeps at most 256 KiB / 2,000 frames per session, and a read returns at most
200 frames and roughly 32 KiB of text (newest first, with `truncated` when older frames were
dropped or not returned), an events read is capped at 64 events, and a job read returns at most
the last 8,192 characters of a tail retained at 16 KiB. The job feed is polled about once a
second, and only while somebody is subscribed: with no subscriber the collectors return early and
no harness service is read, so a fire-and-forget prompt with no listener costs exactly what it
did before. The job tail is deliberately non-consuming — `shell_output` still owns the delivery
buffer, so watching `dsh://jobs/{id}` cannot steal bytes from the caller that polls it.

**The 2025-era leg is stateful, and the old stateless behavior is preserved.** A 2025 `initialize`
now answers with an `mcp-session-id` header; requests carrying it are served by a per-session
server and transport, so `GET` (the notification stream) and `DELETE` (session teardown) work,
and `notifications/resources/updated` reaches a 2025 client at last. At most 8 sessions are kept:
the least recently used is evicted when a ninth opens, and a session silent for 30 minutes is
closed, after which its id answers `404 Session not found` and the client re-initializes. A
client that never takes the session id keeps the previous stateless serving unchanged — every later
`POST` (one that is not another `initialize`) is answered from a fresh instance — and its
`GET`/`DELETE` are `405`: the stateless legacy GET is **not** a push channel, a *stateful session's*
GET is. Push has no replay store: a dropped stream reconnects without a cursor (`Last-Event-ID` is
not honored), which is safe precisely because notifications carry no payload — the client re-reads
the resource it was told about.

**Security and scope.** Every request goes through the bearer check — the long-lived 2025 `GET`
stream and session `DELETE` included — so there is no unauthenticated push path; a rejected
request answers `401` with `WWW-Authenticate: Bearer realm="dsh-as-mcp"`. `session.scope:
"owned"` gates notifications as well as reads: only a session this endpoint created or forked
(the recorded owned ids) produces a frame, so the channel cannot be used to enumerate other
sessions' ids. An owned session's own subagent sessions therefore produce no frames either —
their parent's feeds publish, and their feeds remain readable because reads follow the owned
tree like the tools do. The `dsh://jobs` feeds are not session-scoped: they show the background
jobs this endpoint started.

One bound is unchanged and still deliberate: for the turn feed, the stream must be open **before**
the prompt is admitted; a prompt admitted while nothing is listening arms no watcher, so a later
subscription may miss that settlement. The watcher is the same wait a blocking `session_prompt`
performs (same `promptTimeoutMs` bound, same cancellation behaviour), one per request id, and a
watch that timed out publishes nothing rather than claiming an ending it never saw. Push does not
replace polling: a client that subscribes to nothing behaves exactly as before.
