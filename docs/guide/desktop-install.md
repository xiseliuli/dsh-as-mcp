# DSH Desktop Install, Deployment & Compatibility

[← Back to README](../../README.md) · English | [中文](desktop-install.zh.md)

## Installing into DSH Desktop (restart required)

On the current harness (0.2.1-rc.5) `dsh plugin --profile desktop add <tarball>` works from a plain
terminal: only the app's *managed* operations are refused there (for example `--dump-config` for the
`desktop` profile). The tarball route below is the simplest install; the hand-written patch layer in
the next section is the fallback for a host that refuses the subcommand. Either way, DSH Desktop
must then be **restarted**.

### Why a restart is required

`patchReload: live` in the profile manifest only governs the **CLI launcher**. The no-restart
recompose is implemented by `watchUserPatches()`, which lives in the CLI's `runProfile()`
(`apps/cli/src/profile-boot.ts`). DSH Desktop takes a different path: it calls `boot()` from
`@deepseek-ai/dsh-app-boot` with the patch list computed once at startup, and the shipping app
contains no such watcher at all:

```bash
grep -rn watchUserPatches <dsh-desktop>/dsh-plugin-desktop/src/    # no matches
```

Measured behaviour agrees: after editing the profile's `cordis.patch.yml`, the app log gained not
one line and the port never opened.

So: **a CLI-launched profile (`dsh --profile xxx`) applies patch edits immediately; DSH Desktop
must be restarted.** On either path the watcher only recomposes config rather than replacing
loaded modules, so editing `lib/` needs a restart regardless.

### If the app will not start afterwards

Reset `~/.dsh/profiles/desktop/cordis.patch.yml` to `[]` and the plugin takes no part in startup.
To remove it entirely: `cd ~/.dsh/profiles/desktop && pnpm remove dsh-as-mcp`.

### 1. Pack it and install into the desktop profile

```bash
cd /path/to/dsh-as-mcp && pnpm pack --pack-destination /tmp

# raw pnpm, bypassing the CLI's reserved-profile guard
cd ~/.dsh/profiles/desktop && pnpm add /tmp/dsh-as-mcp-0.1.0.tgz
```

> **Reinstalling over an existing install: change the tarball path.**
> `pnpm` keys a `file:` dependency on the *path*, and a reinstall from the same path
> reports `added 0` while leaving the previous content linked — a silently stale
> build that still boots and still runs the old code. Give each build a unique
> filename and the spec string changes with it:
>
> ```bash
> TARBALL=/tmp/dsh-as-mcp-$(date +%s).tgz
> cd /path/to/dsh-as-mcp && pnpm pack --pack-destination "$(dirname $TARBALL)"
> mv /tmp/dsh-as-mcp-0.1.0.tgz "$TARBALL"
> cd ~/.dsh/profiles/desktop && pnpm remove dsh-as-mcp && pnpm add "$TARBALL"
> ```
>
> Then confirm the bytes actually match, or you are testing the old build:
>
> ```bash
> wc -c ~/.dsh/profiles/desktop/node_modules/dsh-as-mcp/lib/index.js \
>       /path/to/dsh-as-mcp/lib/index.js
> ```

### 2. Put the plugin row in the profile's own patch layer

Edit `~/.dsh/profiles/desktop/cordis.patch.yml` (replace the `[]`):

```yaml
- insert:
    - id: dsh-as-mcp
      name: dsh-as-mcp
      config:
        http:
          enabled: true
          host: 127.0.0.1
          port: 8790
          path: /mcp
        tools:
          workspace: true
          session: true
          files: true
          shell: true
```

Then **restart DSH Desktop** to mount the plugin.

> ⚠️ **Do not also add `dsh-as-mcp` to `dsh.profile.bundles`.** The bundle contributes its own
> row, so the composed result carries **two rows sharing one id** (`dsh --profile <name>
> --dump-config` shows both). Use the patch layer or the bundle list, never both. Switch to the
> bundle route via `dsh plugin add` when you want it to persist across restarts.
>
> This is worse than a duplicated row: **every write from the settings panel is refused**, with
> `Configuration for "dsh-as-mcp" is overridden by a home patch or command-line overlay`. DSH's
> config editor validates an edit against the *first* composed row while the Loader applies the
> *last*, so with two rows they never agree and nothing is ever persisted. The panel only says
> `Write failed; the host state was re-read. Please retry.` — which reads like a transient
> failure, not a composition mistake. If you are on the bundle route, delete the hand-written
> `- insert:` row; if you are on the patch route, remove `dsh-as-mcp` from
> `dsh.profile.bundles`.

### 3. Smoke-test it

```bash
node ~/.dsh/profiles/desktop/node_modules/dsh-as-mcp/scripts/smoke.mjs
```

It reads `<DSH_HOME>/dsh-as-mcp/token`, shakes hands, lists tools, calls `dsh_info` to report which
harness services this profile actually mounted, then calls `workspace_list`. The last line is `OK`
on success and the exit status is non-zero on failure.

For one real round trip (temp workspace → session → hand the DSH agent a task → print the reply,
its tool calls, and the tokens it spent, then read the same total back through `session_usage`):

```bash
node ~/.dsh/profiles/desktop/node_modules/dsh-as-mcp/scripts/smoke.mjs \
  --prompt "In the current workspace create hello.txt containing hi, then read it back to confirm"
```

### 4. Uninstall

Reset `~/.dsh/profiles/desktop/cordis.patch.yml` to `[]` and restart, and the plugin no longer
mounts. To remove it entirely: `cd ~/.dsh/profiles/desktop && pnpm remove dsh-as-mcp`.

## Deployment requirements

Every tool names what it needs and reports an actionable error when the service is absent, and
`dsh_info.toolAvailability` derives the same mapping at runtime for the caller's own profile, but an
operator setting up a profile should be able to read the requirements in one place. "Required" means
the tool does not work at all without it; "configured" means the service is present in normal profiles
but a deployment can switch the capability off.

| Tool group | Requires | Notes |
| --- | --- | --- |
| `dsh_info`, `session_usage` (by id) | nothing beyond the durable log | `session_usage` by id works as long as a whole-log reader is present (`sessionQuery`, or the controller's `inspect` on ≤0.1.7; 0.2.2 removed `inspect`, and usage deliberately does not fall back to the bounded `events` page because it would under-count) |
| `session_create` / `session_list` / `session_prompt` / `session_messages` / `session_cancel` / `session_fork` / `session_rename` / `session_set_model` | `sessionController` | the bridge waits for it only where it must (`session_create`/`prompt`); elsewhere the tool reports the missing service |
| `session_search` | `sessionController.search` **and** a session-query index that is open | `session-query-sqlite` ships with `openAt: "never"`; set it to `startup` or `first-search` to enable search |
| `worktree_create` / `worktree_restore` / `session_create { worktree }` | `worktrees` **and** `sessionController.resolveAgent` | the forge bundle in DSH Desktop/Web provides the service (`@deepseek-ai/dsh-experimental-forge-bundle`); a bare profile has none, `dsh_info.toolAvailability` reports the tools unavailable, and `session_create { worktree }` is refused before the session exists. Git and Node must exist in the session's execution world |
| `session_status.workingDirectory` / `session_status.worktree` / `session_list { includeWorktree }` | readable session projections (`sessionController.projections` or `sessionQuery.observeSession`) | optional: without them both replies omit those two fields and the rest is unchanged |
| `session_archive` / `session_unarchive` / `session_pin` / `session_unpin` | `workspaceRegistry.archiveSession` / `pinSession` | the same registry sets the DSH sidebar's actions write; if the methods are missing the tools are reported unavailable |
| `session_command_list` / `session_command` / `session_goal` | `sessionController.resolveAgent` **and** `commands` / `goals` | both services are agent-scoped, so the session's live agent is the bridge; a profile without them reports the three tools unavailable in `dsh_info.toolAvailability`, and each call names the missing service and the bundle that provides it |
| `workspace_*` | `workspaceRegistry` | provided by the base bundle in normal profiles |
| `file_*` | `fs` | the deployment's sandbox policy still applies; `file_read_image` additionally needs a supported image format |
| `shell_*` | `shell` | `shell_run` uses `run()` when present and `execute()` otherwise; background jobs need `start()` or `execute()` |
| `dsh_tool_list` / `dsh_tool_call` | `tools` **and** `sessionController.resolveAgent` | `dsh_tool_call` auto-detects the host's tool-execution contract (single-call ≤0.1.7, batch on 0.2.2+); the allow-list is applied on top of the session's own policy |
| money in usage replies | `costMeter` | a third-party price plugin (`dsh-cost-meter`); absent by default, and the reply says so |
| `approval.policy: "allow"` | `approval` **and** a resolvable agent | absent service or agent means the create/fork reply reports `approvalPolicyError` |
| `http.mountOnWebServer` | `webServer` | the plugin waits for it and mounts; `dsh_info.mountNote` says while it is still waiting |

## Compatibility

- **Harness** ≥ `0.1.5-rc.1`, declared as `peerDependencies["@deepseek-ai/dsh"]:
  ">=0.1.5-rc.1"` with no upper bound. DSH's plugin loader reads that range straight from the
  manifest and semver-checks it against the single running runtime version (prereleases
  included) *before* the plugin is imported; an incompatible install is refused unless the host
  grants an exact-version exemption (`dsh plugin allow-version`).
- **Node** `^22.19.0 || >=24.0.0`.
- **MCP protocol eras.** One URL serves both the modern 2026-07-28 per-request protocol
  (`server/discover`, self-contained requests) and the 2025-era Streamable HTTP flow
  (`initialize` → `Mcp-Session-Id`, then stateful `POST`/`GET`/`DELETE`). A 2025 client that never
  takes the session id keeps the previous stateless serving unchanged, where `GET`/`DELETE` answer
  `405`; only a stateful session's `GET` is the push channel. Stateful sessions are capped at 8 and
  closed after 30 minutes idle (an evicted client re-initializes on the `404`), and the server does
  not implement resumability: `Last-Event-ID` replay is deliberately absent because every
  notification is payload-less, so a reconnecting client just re-reads the resource. The bundled
  `bin/mcp-stdio.mjs` uses the same stateful flow and forwards the stream's frames to stdout.
- The `@deepseek-ai/dsh` peer is declared **optional**, purely so `dsh plugin add` does not pull
  a full harness install into every profile just to satisfy it. Optional only changes
  installation — DSH's compatibility gate reads `peerDependencies` regardless of
  `peerDependenciesMeta`, so the version check above still applies in full.
- **Settings model.** Verified against `dsh 0.2.0-rc.2`, whose settings service replaced the
  0.1.x API this plugin first shipped against: `settings.installSection` is gone, a namespace is
  projected from the entry's own `Config` keyed by the Loader row id, and only `meta.volatile`
  fields are editable — a volatile write is committed into the running reference without a
  remount. The host half therefore declares no registration at all and reads its configuration
  through `plainConfig()` on every access, and the only settings call it still makes is
  `configure({ auto: false }, ctx.fiber)` (it ships its own page). **The panel needs the 0.2
  settings model**; on a 0.1.x runtime the endpoint still runs from the configuration file, but
  there is no panel, because that runtime only projects a form for a namespace a plugin
  registered through the removed call.
- **The Plugins-page seat is optional too.** The browser half registers into
  `plugins.bundle.config` only when the Plugins page declares that seat and the entry's form is
  being served; a host whose Plugins page declares none shows no configuration cell there, and
  the settings section keeps working unchanged. The seat is keyed by the bundle's package name,
  which is what the page dispatches — a different key would render nothing, silently.
- **0.2.2's tool-execution contract is auto-detected.** DSH 0.2.2 replaced
  `ctx.tools.execute`'s single-call input/output with a batch contract (raw calls with JSON-string
  arguments in, a `{ results }` batch out), which made `dsh_tool_call` fail with "Tool batch
  execution failed" while `dsh_tool_list` kept working. The driver now tells the two shapes apart
  by `tools.resolve` (shipped together with the batch executor), sends one call in the right
  envelope, and unwraps its result, so the same build works on ≤0.1.7 and 0.2.2+; the allow-list
  and scope checks run before either path.
- **0.2.2 removed `sessionController.inspect`.** Log reads now prefer `sessionQuery`, keep using
  `inspect` on ≤0.1.7, and on 0.2.2 fall back to the controller's `events` message-aligned pages —
  enough for "what is open now" and for the transcript, though a bounded page can cover less of a
  very long log. Usage needs the whole log and deliberately does not use the paged reader, because
  it would silently under-count: without `sessionQuery` (or `inspect` on ≤0.1.7) it reports an
  explicit capability error instead of the `TypeError` a missing method used to produce.
  `session_search` remains disabled on shipped Desktop profiles regardless: the `session-query`
  index is configured with `openAt: "never"`, and the tool explains that instead of searching.
- **Worktrees (Git).** `worktree_create`, `worktree_restore` and `session_create { worktree }`
  need `ctx.worktrees`, first verified in DSH `0.2.2-rc.1` and provided by the experimental forge
  bundle (`@deepseek-ai/dsh-experimental-forge-bundle`) that Desktop/Web compose. On an older or
  bare profile the worktree tools are reported unavailable in `dsh_info.toolAvailability` and
  `session_create { worktree }` is refused before a session is created; the rest of the endpoint
  is unchanged. `session_status.workingDirectory` and `session_list { includeWorktree }` also work
  without the forge bundle when a projections reader is available; without one the two fields are
  omitted rather than guessed.
- **Usage needs the session log.** Token figures are folded from the durable log through
  `sessionQuery` (preferred) or, on ≤0.1.7, `sessionController.inspect`; 0.2.2 removed `inspect`,
  and its bounded `events` page is deliberately not used for usage because it would under-count, so
  a 0.2.2 profile without `sessionQuery` reports `tokenUsage: false`. `dsh_info` reports this as
  `tokenUsage`. Without either, a `session_prompt` reply says `usageUnavailable` with a reason
  instead of pretending the turn was free, the session tools keep working, and `session_usage` with
  a `sessionId` returns an `error` row (its totals exclude it). Without a `sessionId` it reports the
  sessions it created itself (or an empty report explaining why) — but `all: true`, which needs to
  enumerate sessions, fails with the capability error. Money additionally needs the third-party
  `dsh-cost-meter`, reported by `dsh_info` as `costMeter`.
- **No other hard `@deepseek-ai/*` dependency.** This package resolves every other capability
  structurally through `ctx.get(name)`. The one exception is `@deepseek-ai/schemastery`, a
  declared peer imported directly: DSH offers no schemastery-free path to a settings form.
