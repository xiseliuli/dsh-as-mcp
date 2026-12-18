# Configuration, Settings Panel, Security & Optional Extensions

[← Back to README](../../README.md) · English | [中文](configuration.zh.md)

## Configuration

Defaults ship in `cordis.patch.yml`. A profile's own `cordis.patch.yml` overrides the row by
`id`, and an override **replaces the row's whole `config` object** rather than deep-merging
it — restate every key you still want. Unknown keys are rejected at boot with the offending
key named, because a silently ignored typo means your override is not being applied.

```yaml
- id: dsh-as-mcp
  name: dsh-as-mcp
  config:
    http:
      enabled: true          # plugin-owned listener
      host: 127.0.0.1
      port: 8790             # 0 asks the OS for a free port
      path: /mcp
      mountOnWebServer: false # also serve at http://<dsh host>:<dsh web port>/mcp
    auth:
      # Leave `token` out entirely to use $DSH_HOME/dsh-as-mcp/token (generated on
      # first run). Do not write `token: ''`: a present value, even empty, reads as
      # a pinned secret in the settings panel.
      # token: '<a long random secret>'
    tools:
      workspace: true
      session: true
      sessionPrompt: true    # core model-invoking entry point (session_prompt); emergency shutoff
      files: true
      shell: true
      agentTools: true       # dsh_tool_list / dsh_tool_call: direct Agent tools, no model turn
      trace: false           # optional: record external tool calls & register dsh_print_message
      usage: true            # session_usage + the usage blocks in session_prompt replies
    agentTools:
      allow: []              # built-in allow-list baseline
      deny: []               # explicit blocks always win
      includePluginTools: false # optional: also expose local@* tools from other plugins
      pluginAllow: []        # per-plugin-tool enable overrides
      pluginDeny: []         # per-plugin-tool blocks; highest priority
      policy:
        blacklist: false     # false = built-in allow-list mode; true = built-in block-list mode
    skills:
      default: allow         # allow | deny, independent from Agent tool policy
      deny: []               # visual Skill blacklist in the settings panel
    session:
      agentPreset: ''        # empty: harness default
      provider: ''           # must be paired with model
      model: ''
      promptTimeoutMs: 900000
      scope: all             # all: every session this DSH holds; owned: only sessions this endpoint created
    limits:
      maxReadBytes: 1048576
      shellTimeoutMs: 120000
      agentToolTimeoutMs: 120000
    approval:
      policy: inherit        # inherit | allow
      guardMutations: false  # ask an MCP client before this plugin's writes/shell_run
      humanTimeoutMs: 120000 # how long guardMutations waits, then answers rejected
```

`session.scope` is the containment option for a token you hand to a party that should not reach
your own conversations: `owned` restricts every content-bearing session tool (prompt, cancel, list,
transcript, fork, rename, model, queue, search) to sessions this endpoint created or forked **and
their subagent sessions** — a refusal names the setting. Subagents are included because they are the
harness's own descendants of an owned session: excluding them would make an owned session's bill and
listing quietly omit work it caused. `all` (the default) keeps the historical instance-wide reach. It is
inside the token boundary, not a replacement for it: file, shell and agent-tool access are governed
by their own tool groups and the deployment's sandbox policy.

Ownership is **durable**: created and forked session ids are remembered in
`$DSH_HOME/dsh-as-mcp/owned.json` (0600, newest 1000 ids), so `owned` still covers them after a
plugin reload or a DSH restart. A missing or corrupt record reads as "nothing is owned" — it can only
hide sessions, never expose them — and the file is advisory rather than a security boundary: anything
that can write it can already write the session store.

`session_search` filters the harness's page of at most 20 matches *after* it arrives, so a page can be
entirely foreign — the reply then carries `hidden` and `hasMore` states that more matches exist.

`mountOnWebServer` is enough on its own: with `enabled: false` the endpoint is served
**only** on DSH's web server at `<dsh host>:<dsh web port><path>`, with no second port. The
plugin waits for that service to mount, then registers an exact route — `dsh_info` reports
`mountedOnDshWebServer`, and `mountNote` while it is still waiting. A missing service is not an
error: the plugin keeps loading and mounts the moment the web server appears. The mounted route
behaves like the listener: progress notifications stream as they happen (verified arriving about
once a second, not batched at the end) and cancellation notifications stop the turn.

## Settings panel

Where the host mounts a settings service — DSH Desktop and `dsh web` both do — the plugin
contributes an **MCP server** section to the settings panel. It edits the same `dsh-as-mcp`
namespace the configuration above fills, so the panel and the file are two views of one
value, not two copies.

The same panel is also contributed to the **Plugins page**, under this bundle's own page — the
host's `plugins.bundle.config` seat, keyed by the package name — so a setting can be changed there
without opening the settings panel at all. Both entries render the same component over the same
shared configuration form and publish from one snapshot, so they are two doors onto one value: a
write made in either is visible in the other without a reload. The Plugins-page cell is registered
only while the host serves this entry's form, exactly like the settings section; a host whose
Plugins page declares no such seat simply shows no cell, and the settings entry is unaffected.

At the top of the panel, the **copyable client configuration** shows live endpoint status and lets
you copy the HTTP snippet in one click, with the Claude Code **stdio · channel** snippet
(`npx -y dsh-as-mcp@<version> --channel` and `claude --dangerously-load-development-channels server:dsh`;
see *Claude Code channel* above) tucked into an expandable drawer right underneath.

For Agent tool and Skill permissions, the per-item catalogues (**Per-tool permissions** and
**Blocked Skills**) stay collapsed until opened, include instant search filtering, and keep a
manual comma-list editor available even when no live session has been opened yet.

Every change applies **live**:

| Change | Effect |
| --- | --- |
| a tool toggle | the group leaves or joins the very next `tools/list`; a disabled tool is genuinely absent, so calling it reports an unknown tool rather than running and being refused. `usage: false` also stops the usage blocks in `session_prompt` replies |
| a limit, or a session default | read at the start of the next call |
| the token | the new value is required by the next request; the old one stops working immediately |
| `enabled`, `host`, `port`, `path`, `mountOnWebServer` | the listener is moved |

Changing the port is the case worth stating plainly: the plugin stops the old listener and
starts the new one, so the endpoint really does move. If the new port is taken, the bind error
is shown in the panel and in `dsh_info` rather than being swallowed.

The token is rendered **write-only in the form**: its literal never reaches the settings form, so
the input only writes, and a "clear" button removes the override this panel wrote (a token the
composition config supplies is not affected by it and stays in force). Whether one is pinned is
reported by the host, not guessed by the page: `auth.token` deliberately carries no schema
default, because the settings service answers "is this secret set?" with `value !== undefined`
and a default would make every panel claim a token was pinned from the moment the plugin loaded.

The panel's **copyable client configuration** is the one place the literal is deliberately handed
out. The **Copy** button writes the snippet with the real effective token in it, so pasting it
just works; the text on screen is masked (with a "Show token" button) so a screenshot or a shared
screen does not leak it. Both come from the same read-only status route, on DSH's connection
layer — inside that layer's Host/Origin and browser-cookie fence, so it inherits DSH's own
authorization and is never exposed on a bare port. `dsh_info` still reports only the token's
source: a caller that authenticated with the token does not need it echoed into its transcript.

Both seats — the `settings.section` page and, where the host declares it, the Plugins page's
`plugins.bundle.config` cell — are registered through `ctx.configForms.whileServed`, so each
appears only while the host actually serves this entry's form. That needs
`@deepseek-ai/schemastery`: DSH 0.2.0-rc.2 projects a form only for an entry
whose `Config` carries a `toJSON()`, and it keeps only fields marked `meta.volatile`. There is
no schemastery-free path to a panel, so the module is a declared peer and imported directly —
without it the plugin cannot be imported at all, which is why the compatibility range below is
what protects a host that cannot supply it.

## Security

This endpoint is remote control of a coding agent that has shell access. Treat the token like
an SSH key — and note that the plugin does too: no tool returns its value. `dsh_info` reports
where the token comes from (a file path or the composition), never the literal, so a calling
agent's transcript never accumulates the credential. A pinned token shorter than 16 characters
draws a warning at boot, and a generated one is 43 characters of CSPRNG output.

- A request that declares a body over 64 MiB is refused with `413` before the body
  is read, and a chunked request — which declares no size — has its bytes counted while
  streaming and is refused with the same `413` once the cap is passed (verified: 70 MB
  sent chunked answered `413` in 71 ms, and a valid chunked request still works). This
  is defence in depth: every tool that could carry a large payload already has its own
  cap.
- A rejected request answers `401` with `WWW-Authenticate: Bearer realm="dsh-as-mcp"`, so a standard
  MCP client can tell that presenting its configured token is the fix rather than reporting a dead
  endpoint. The realm is a fixed label; the token is never echoed.
- The listener binds to `127.0.0.1` and every request is bearer-checked, including requests on
  a route mounted on DSH's own web server. That check is the *only* gate there: an exact route
  registered on the web server is matched **before** DSH's authorization fence — anything
  unmatched is handed to that fence as a fallback (`webserver/src/index.ts:222-227`) — so with
  `http.mountOnWebServer: true` the endpoint does not inherit your browser session's
  protection, it enforces its own. One caveat on DSH Desktop: when ordinary browser access is
  disabled there, the web server additionally refuses requests that do not carry the renderer
  header, so the mounted path is unreachable for a plain MCP client — use the plugin-owned
  listener. Setting `http.host: 0.0.0.0` exposes that same power to your network; the plugin
  warns at bind time, and you should do it only behind your own gateway.
- **The token is the entire security boundary, and that boundary is your user account.** There
  is no path sandbox. Once a caller holds the token, `file_read`/`file_read_image`/`file_write`/`file_edit`/`file_list` reach
  anything the DSH process can reach (images included, and `session_prompt` can attach them to an
  agent turn), and `shell_run` runs arbitrary commands as you — because
  that is exactly what the harness's own `fs` and `shell` services do for DSH's own agent. Both
  properties were verified against a live instance: `file_read` returned `/etc/passwd`,
  `~/.dsh/settings.yaml`, and this plugin's own token file; `file_write` created a file outside
  every registered workspace. A workspace sets where a *session's* agent starts; it does not
  fence these tools.
- **The bridge is instance-wide, not per-caller.** `session_list` enumerates every session in
  this DSH instance and `session_messages` reads any of their transcripts — verified reading a
  session this plugin did not create. Those are the sessions you have been talking to DSH in, so
  a token holder sees your conversation history, and a calling agent's context accumulates it.
  This is not an escalation (the same bytes are in `$DSH_HOME/sessions`, reachable through
  `shell_run`), but it is a privacy consequence worth knowing before you hand out a token.
  The reach is not only reading: `session_prompt`/`session_queue`/`session_cancel`/`session_rename`/
  `session_set_model`/`session_fork` act on any session this process holds, so a token holder can
  withdraw a message you queued, cancel a turn, rename a session, switch its model, or fork its
  content into a session it owns. `session_search`, when the deployment enables the index, turns the
  same history into a queryable message-content search (bounded snippets) — it is opt-in for exactly
  this reason. None of it exceeds "the token is you", but a token you would not hand out for
  `shell_run` is also a token you should not hand out for these. `session.scope: "owned"` narrows the
  session tools to sessions this endpoint created or forked, which is the containment option for a
  token handed to a lower-trust caller.
- **Spend is readable on the same boundary.** A token holder can read token usage — and, where
  `dsh-cost-meter` is installed, an estimated money figure — for any session this endpoint can
  reach: `session_usage`, and the usage block on every `session_prompt` reply. It is not a wider
  *authority* (the usage records sit in the same durable session log the transcripts come from, and
  `shell_run` reaches that log anyway), but it is a wider *discovery* surface than the session
  tools: `session_usage` with `all: true` enumerates every session id, its `cwd`, and its spend even
  when `tools.session` is off. If you turned the session tools off to stop a caller touching this
  instance, turn `tools.usage` off in the same breath.
- Consequently the `tools` toggles **narrow what a client can discover and call; they are not
  containment.** `tools.shell: false` removes the shell tool, but `file_write` still writes your
  shell startup files and `file_read` still reads your credentials, so a profile with the shell
  tool switched off is not safe to hand to a caller you would not give a login to. For real
  containment, run the whole DSH instance inside an OS-level sandbox or as a dedicated
  unprivileged account, and treat the token as that account's password.
- `approval.policy` decides what happens when the DSH agent wants to run something the harness
  would normally ask a human about:
  - `inherit` (default) — the plugin does not answer. With no browser attached, an
    approval-requiring tool resolves `unavailable` and the agent's action fails closed.
  - `allow` — every session **this plugin creates** (and every forked child) is switched to the
    harness's unattended stance (`never`) through the approval service, and the harness tells the
    agent about the switch. Sessions the plugin did not create keep your policy, so your own
    interactive sessions are untouched. This is what makes unattended agent runs work; it is a
    real widening of what the agent may execute. The create/fork reply reports
    `approvalPolicy: "never"`, or `approvalPolicyError` when the switch could not be made.
  - `approval.guardMutations` (off by default) is the human-in-the-loop bridge: while it is on,
    `file_write`, `file_edit`, `file_delete`, `file_move` and `shell_run` are held before they run, published
    on `dsh://approvals`, and offered to a stateful 2025-era client as an MCP `elicitation/create` request.
    `approval_decide` (or answering the elicitation) releases the call; `approval.humanTimeoutMs` without an
    answer answers **rejected**, so silence is never consent. This guards this endpoint's own mutating tools —
    the harness's approval waterfall is forwarded to a browser peer and cannot be intercepted from a plugin.

- `file_write`, `shell_run`, and the background `shell_start`/`shell_kill` are the *caller's*
  actions, not the agent's. They run through the harness's own filesystem and shell services, so
  the sandbox and policy configured for this DSH instance still apply.

## Optional extensions: direct tool-only mode, plugin tools & trace

By default `dsh-as-mcp` focuses on exposing DSH as a standard MCP server with conservative
permissions. The optional controls below let operators opt into three extended workflows without
changing default behaviour for existing setups:

* **Direct tool-only execution (`tools.sessionPrompt: false`)**: turn off `session_prompt` on its
  own when you want an external model (such as Web ChatGPT or Claude) to handle all reasoning and
  use DSH strictly as a local sandboxed tool runner via `dsh_tool_call`, without triggering DSH's
  own model turns or spending DSH tokens. Workspace, session management, file, shell and direct
  Agent tool calls continue to work as configured. If you use this workflow, you can optionally give
  your external client an instruction such as:

  ```text
  Treat DSH as a local execution layer. Inspect dsh_tool_list and skill_list first, execute tools
  directly with dsh_tool_call, plan multi-step work yourself, and verify results after each step.
  ```

* **Third-party plugin tools & Skill policy (`agentTools.includePluginTools`, `agentTools.policy.blacklist`, `skills.*`)**:
  `agentTools.includePluginTools` is **off by default** so third-party `local@*` tools stay hidden
  until explicitly opted in. When enabled, unlisted plugin tools inherit the target DSH Agent's own
  scope while `agentTools.pluginDeny` acts as a hard block. For built-in tools,
  `agentTools.policy.blacklist` switches between allow-list mode (`false`, default) and block-list
  mode (`true`), with `agentTools.deny` always winning. Skills use a separate endpoint-global
  policy (`skills.default: allow | deny` + `skills.deny`).

* **External tool-call trace (`tools.trace: true`)**: **off by default**. When turned on, direct
  `dsh_tool_call` executions on an idle Agent are recorded into the corresponding DSH session
  transcript and `dsh_print_message` is registered so external clients can log opening user
  messages and closing assistant replies. Leave it off if you do not want synthetic trace events or
  `dsh_print_message` added to DSH sessions.
