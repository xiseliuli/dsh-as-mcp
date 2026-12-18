# Design Notes, Development & Publishing

[← Back to README](../../README.md) · English | [中文](development.zh.md)

## Design notes

- **Capability detection, not `inject`.** The plugin loads in a bare CLI profile that has no
  web server, no session service, and no filesystem seam, and each tool then reports exactly
  which service is missing and which bundle provides it. Declaring `inject` would make the
  loader refuse to mount the plugin instead, which is a worse answer for a capability bridge.
- **Waiting for a turn.** The harness exposes no per-message "await this turn" call —
  `sessionController.prompt()` returns as soon as the message is queued. So `session_prompt` polls
  the durable session log for a `user/message` whose `source.rpcId` equals the `requestId` it
  passed to `prompt()` — the same correlation the session controller's own idempotency check uses
  — and then waits for *that* turn to close. Attribution is what makes this correct rather than
  plausible: a queued prompt's log entry sits inside the span of the turn that was already
  running, so a `turn/end` appearing after our message is usually someone else's turn, not ours.
  Turns on one session are additionally serialized, so two concurrent callers cannot interleave
  prompts and then disagree about which reply is theirs. The serialization covers the whole wait,
  not just the submission: a second `session_prompt` to a session whose first wait is still open
  does not even submit its message until that wait settles (up to its timeout), and a `steer` sent
  while another MCP wait is in flight is deferred until it, which turns it into a queued prompt.
  A `notifications/cancelled` for the open call is matched to its request id and
  cancels the turn (`session_cancel` under the hood), so a cancelled wait settles as
  aborted instead of running to completion.
  Callers that only want to queue a message should prefer `session_messages` polling over holding
  a long wait open. **Different sessions are not serialized against each other**: two sessions can
  run turns at the same time (measured: two prompts each blocked on a four-second tool step
  finished in 6.3 s total), and cancelling one session does not disturb the other.
- **Filesystem.** Only `workspace_create` touches `node:fs` `mkdir` — the directory it creates
  *is* the new sandbox root, so by definition it sits outside every root that exists before it,
  which is why the call cannot go through the filesystem seam and is instead gated on the
  read-only policy. The harness filesystem service deliberately exposes no `mkdir`; `file_write`
  relies on the seam's atomic write, which creates parents inside the fence. Every read and
  write goes through `ctx.fs`, so the same path rules and sandboxing the DSH agent lives
  under apply to the caller.
- **No session deletion.** The harness offers `archiveSession`/`unarchiveSession` but no
  delete, so neither does this plugin. `session_archive`/`session_unarchive` and
  `session_pin`/`session_unpin` write the same registry sets the DSH sidebar's actions write, and
  `session_list` reports each row's `archived`/`pinned` flags. Archiving keeps the log and is
  reversible; nothing here removes a transcript.
- **Push is a change signal, not a payload.** Every feed is a synthetic resource: a notification
  names one URI and `resources/read` returns the JSON, which is the only payload-carrying event a
  2026-07-28 subscription can receive and the same shape a 2025 session's GET stream can carry
  unchanged. One publish surface feeds both transports — the modern handler's subscription bus and
  every live stateful 2025 session — so the two eras cannot disagree about which resource changed.
  Publishes are coalesced per URI at 150 ms (turn settlement immediate), the assistant buffer is
  bounded and only collects while a feed has subscribers, the job feed reads a retained,
  non-consuming tail, and a dropped stream is recoverable by one read because the notification
  itself carried nothing to lose. `session.scope: "owned"` applies to publishes as well as reads,
  so the push channel cannot be used to probe session ids the tools would refuse.

## Development

```bash
pnpm install
pnpm build       # tsdown -> lib/
pnpm typecheck   # tsc --noEmit
pnpm test        # vitest
```

The test suite runs real HTTP against a real listener, spawns the real `bin/mcp-stdio.mjs`,
and loads the plugin into a real `@deepseek-ai/cordis` context — with `resolveConfig` doing the
config validation — so the wire protocol, the bridge, and the loader contract are all
exercised rather than mocked.

Two scripts run against a **live** endpoint, which is a different thing. Both resolve it the
same way — the `--url`/`--token` flag wins, then `DSH_AS_MCP_URL`/`DSH_AS_MCP_TOKEN`, then the
loopback default — and both print the endpoint they resolved and where it came from (`arg` /
`env` / `default`) to stderr before sending anything, so a stray run cannot silently land on
whatever DSH instance happens to be listening on the default port:

```bash
node scripts/smoke.mjs       # handshake, tools/list, dsh_info — is the wire up?
node scripts/exercise.mjs    # ~60 checks: create a workspace, start a session, have the
                             # DSH agent write code, read it back off disk, run it, check
                             # the transcript, verify the reply's token usage and the
                             # session_usage receipt against each other, and confirm the
                             # failure paths are legible
```

`smoke.mjs` answers "does this speak MCP". `exercise.mjs` answers "can an outside agent
actually drive a DSH instance through it" — and to answer that it hands a real prompt to a real
DSH agent, making real LLM calls and costing real money against whatever endpoint it resolved
to, so read the endpoint line it prints before letting it run. It is the only check that catches
a whole class of bug a green unit suite misses — a test stub more forgiving than the harness
service it stands in for. That class produced four real failures here, three in a primary use
case, so run it after any change to the driver. `docs/STUB-FIDELITY-AUDIT.md` is the audit that
enumerated the class; it is worth reading before writing a double for a harness service.

Because `tools/live-checks.mjs` reads the advertised surface first, it can validate a **narrowed**
deployment too, not only a fully-enabled one. These shapes have each been run against the current
build:

| Tool groups enabled | Tools advertised | Last result |
| --- | --- | --- |
| all six | 38 | live-checks 195/195 with `--with-model --with-subagent` and acceptance 166/166 — one boot, search index open |
| `session`, `usage` only | 23 | live-checks 95/95 with `--with-model` (file/shell/workspace sections skip) |
| `workspace`, `session`, `agentTools`, `usage` | 28 | live-checks 64/64 (a disabled group's reason names its `tools.<group>` switch) |
| `files`, `shell` only | 11 | live-checks 68/68 (session/usage/queue/search sections skip) |

The advertised counts are the current surface (0.55.0: 21 session-group tools and 38 overall); the
last-result column records runs made against 0.52.86, before the 0.53.0 additions, and has not been
re-measured since.

A fifth shape, `mountonly`, boots with `http.enabled: false` and `mountOnWebServer: true` and
checks the endpoint over DSH's own web server: 109/109, all cheap, including the assertions that
`dsh_info` reports `listening: false`, `mountedOnDshWebServer: true` and an endpoint string that
describes where it lives rather than echoing a URL.

A sixth shape, `hybrid`, enables **both** entries (plugin listener and web-server mount). It runs
the same suite through the listener and then three cross-entry checks through the second URL: both
entries advertise the same tools, report the same build and listener state, and see the same
registered workspaces — plus state: a session created through the listener is listed through the
web-server entry, a rename made there is what the listener reports, and admission is the same on
both doors (no bearer or a wrong one is `401` + `WWW-Authenticate: Bearer`). 116/116.

The two turn-running rows are measured with `--with-model`; `tools/release.sh --shapes` without it
exercises the cheap subset and reports 110/47/64/68 for the same four group shapes.

`node tools/shapes.mjs [--with-model]` reproduces that table in one command: for each shape it boots a
throwaway profile with that shape's `tools` block, installs the packaged tarball, waits until the harness
services are mounted (the socket answers before that), runs `tools/live-checks.mjs`, and prints the counts,
cleaning up every profile and process. Use it instead of hand-measuring the table.

`docs/LIVE-VERIFICATION.md` also records the **flake discipline** learned from the rounds that produced these checks (a check must create the condition it relies on, or it measures the machine), and
with the version that shipped each one and how to reproduce the check — including the list of
things that are *not* verified here and why.

The release-by-release record is [CHANGELOG.md](./CHANGELOG.md); a Chinese summary of every release —
the same version headings, enforced by `tools/check-docs.mjs` — lives in
[CHANGELOG.zh.md](./CHANGELOG.zh.md).

`tools/check-docs.mjs` compares the two README tool tables against the tools the code registers, each
README's configuration sample against the keys `normalizeConfig` accepts, the settings panel's field
paths against those same keys (a config key with no field silently disappears from the panel, and a
field for an unknown key writes nothing), the `package.json` version against the newest changelog
heading, the shipped `files` list against what exists (and against maintainer-only directories), and
every `docs/*.md` and script path the READMEs tell readers to use, that every version cited in
`docs/LIVE-VERIFICATION.md` has a changelog entry (a cited release that never happened is drift too), and
that the settings panel's localized keys exist in both dictionaries with the same key set, that **every input-schema option reaches the driver** (an option added to a tool schema but never passed on by its handler is accepted and silently ignored — a mistake this project shipped three times before the check existed), the caps stated in prose (image size, request body, prompt images, background jobs, remembered owned ids) against the constants that enforce them, every scalar in **each** README's yaml configuration sample against `src/defaults.ts` (a copied sample must not silently change behaviour), and that the tool count in `docs/CAPABILITY-GAPS.md`'s opening line and its capability-probe count both match the code. It runs inside `tools/release.sh` and as part of the test suite (`vitest run` fails with
the drift instead of leaving it to the release step); run it alone after editing
documentation or configuration.

`tools/release.sh` is the release checklist as an executable: both typechecks, the test suite, the two
bundles, the pack, an assertion that the package contains no maintainer-only directory, optional live
checks (`--live URL [--with-model] [--with-subagent]`, or `--full-live` for both), `--shapes` to verify every documented deployment shape (`tools/shapes.mjs`), an optional full acceptance run against a throwaway profile it
boots and tears down (`--acceptance`), and optional install into the desktop profile with a rollback
directory (`--install`). It refuses to reinstall the version already in that profile, because pnpm
treats the same tarball path as already-installed.

A third script is maintainer-only and **not in the published package**: `tools/live-checks.mjs`. It
covers what the shipped two cannot — the protocol contract a generic MCP client relies on (parse
error, method-not-found, the 401 Bearer challenge, the declared-oversize refusal), list/paging
contracts that need real services on the other end, and, with `--with-model`, the two features that
need a real turn: progress notifications streaming while the turn runs, and MCP
`notifications/cancelled` ending the wait promptly with `turn.aborted`, and — with `--with-subagent` —
that a real subagent turn is billed inside its parent's usage as its own row and is readable through the
owned tree. It resolves the endpoint and token exactly like the shipped scripts and exits non-zero on a
failure.

```bash
node tools/live-checks.mjs --url http://127.0.0.1:8821/mcp                     # no LLM calls
node tools/live-checks.mjs --url http://127.0.0.1:8821/mcp --with-model        # spends real tokens
node tools/live-checks.mjs --url http://127.0.0.1:8821/mcp --with-model         # also spends real turns
node tools/live-checks.mjs --url http://127.0.0.1:8821/mcp --with-model --with-subagent
node tools/live-checks.mjs --url http://127.0.0.1:8790/mcp --old-endpoint      # older deployment: mismatches are skips
```

Checks are gated on the endpoint's own `tools/list`, so a build that predates a tool reports it as skipped
rather than failed; `--old-endpoint` also turns a contract mismatch (a missing `total`, an absent
`WWW-Authenticate` challenge) into a skip, which is how pointing this script at an older deployment
describes what that build lacks instead of failing.

Two rules this codebase learned the hard way:

- **A double must enforce the service's real preconditions.** A stub that returns `undefined`
  where the real call *rejects*, or that accepts both arguments where the real one rejects the
  pair, converts a production failure into a green test. Where a double cannot model a service,
  the missing double is itself the finding — the filesystem and shell seams had none, and the
  worst bug lived there.
- **A test can lock a bug in.** One asserted that a `turn/start` *before* our message meant the
  turn was not ours; a real session log showed that is exactly the ordinary shape, and the
  assertion kept every waiting `session_prompt` timing out on turns that had completed.

## Publishing (maintainers)

**One-time setup**, once the GitHub repo exists:

1. Replace every `xiseliuli/dsh-as-mcp` placeholder in this repo (package.json's `repository`,
   `homepage`, and `bugs`, plus both READMEs) with the real `xiseliuli/dsh-as-mcp` — a single global
   find-and-replace works, since every occurrence uses the identical spelling.
2. Tag the repo with the topic plugin discovery keys on:
   `gh repo edit xiseliuli/dsh-as-mcp --add-topic dsh-plugin`.
3. Trusted Publishing cannot perform a package's *first* publish — npm requires the package to
   already exist on the registry before a Trusted Publisher can be attached to it (the
   [`npm trust` docs](https://docs.npmjs.com/cli/v11/commands/npm-trust/) state the prerequisite
   outright: "Package must exist: The package you're configuring must already exist on the npm
   registry."). So the first release has to go out by hand: `npm publish --access public` from a
   checkout (or `npm login --auth-type=web` first, if you'd rather not touch a long-lived
   credential at all). Only after that publish succeeds does the package have a Settings page to
   configure.
4. On npmjs.com, open the package → **Settings** → **Trusted Publisher**, and add a GitHub
   Actions publisher with this repo's owner, repo name, and the exact workflow filename
   `release.yml`. Every release after this one goes out through
   `.github/workflows/release.yml`'s OIDC flow — no `NPM_TOKEN` involved.

**Every release:**

```bash
npm version patch   # or minor / major
git push --follow-tags
```

The pushed tag triggers `release.yml`, which verifies the tag matches `package.json`'s version,
builds, tests, and publishes — under the `next` dist-tag instead of `latest` if the version is a
prerelease.

**After a release, verify it actually installs:**

```bash
dsh plugin --profile <name> add dsh-as-mcp
dsh --profile <name> --dump-config | grep -A 30 '# == dsh-as-mcp'
```

That is the same install/verify pair from "Install" above, run against the version that just
shipped.
