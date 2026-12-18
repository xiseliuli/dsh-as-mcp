<p align="center">
  <!-- Absolute URLs on purpose: npm renders the README from the tarball and does
       not resolve relative image paths, so a relative src shows up broken there.
       Two variants because the wordmark is dark navy, which vanishes on GitHub's
       dark theme. -->
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/xiseliuli/dsh-as-mcp/main/assets/logo-dark.png">
    <img src="https://raw.githubusercontent.com/xiseliuli/dsh-as-mcp/main/assets/logo-light.png" width="380" alt="dsh-as-mcp">
  </picture>
</p>

<p align="center">English | <a href="README.zh.md">中文</a></p>

<p align="center">
  <a href="https://github.com/xiseliuli/dsh-as-mcp/actions/workflows/ci.yml"><img src="https://github.com/xiseliuli/dsh-as-mcp/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/xiseliuli/dsh-as-mcp/releases"><img src="https://img.shields.io/github/v/release/xiseliuli/dsh-as-mcp?label=release&color=2f81f7" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/xiseliuli/dsh-as-mcp?color=3fb950" alt="License: MIT"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%5E22.19.0%20%7C%7C%20%3E%3D24-339933?logo=nodedotjs&logoColor=white" alt="Node"></a>
  <a href="https://modelcontextprotocol.io/"><img src="https://img.shields.io/badge/MCP-server-8B5CF6" alt="MCP server"></a>
  <a href="https://github.com/topics/dsh-plugin"><img src="https://img.shields.io/badge/DSH-plugin-4B8BBE" alt="DSH plugin"></a>
</p>

Expose a running **DeepSeek Harness** as an **MCP server**, so any other agent — Claude
Code, Codex, another DSH, a CI job, your own script — can drive it: create workspaces,
start sessions, hand the DSH agent a coding task, read and write files, run commands.

The endpoint runs *inside* the DSH host process, so a session created over MCP is a real
DSH session. It appears live in the DSH UI, runs inside the DSH sandbox, and is subject to
the same permission policy as anything you type yourself. Nothing about the agent is
reimplemented.

## How it works

```mermaid
flowchart LR
  subgraph clients["Any MCP client"]
    direction TB
    c1["Claude Code"]
    c2["Codex"]
    c3["another DSH"]
    c4["a CI job"]
    c5["your own script"]
  end

  subgraph host["DSH host process"]
    direction TB
    plugin["dsh-as-mcp<br/>(this plugin)"]
    tools["workspace_* · session_*<br/>file_* · shell_* · dsh_tool_*"]
    services["the harness's own services<br/>workspace · session · fs · shell"]
    plugin --> tools --> services
  end

  clients -- "Streamable HTTP or stdio<br/>bearer token" --> plugin
```

---

## Install

**From npm (recommended — prebuilt, no build approval needed):**

```bash
dsh plugin --profile <name> add dsh-as-mcp
```

**From a GitHub Release tarball (also prebuilt):**

```bash
dsh plugin --profile <name> add \
  https://github.com/xiseliuli/dsh-as-mcp/releases/download/v<version>/dsh-as-mcp-<version>.tgz
```

**From GitHub source:**

```bash
dsh plugin --profile <name> add github:xiseliuli/dsh-as-mcp
```

Git installs build `lib/` via `prepare`, so pnpm's supply-chain gate stops the first run with
`ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`. Approve the build once in
`~/.dsh/profiles/<name>/pnpm-workspace.yaml` (pnpm ≥ 11.19.0, bundled with DSH 0.2.1-rc.5+):

```yaml
allowBuilds:
  'dsh-as-mcp@git+https://github.com/xiseliuli/dsh-as-mcp.git': true
  esbuild: true
```

**Restart DSH after installing** (bundle patches are loaded at boot). For DSH Desktop
step-by-step instructions, tarball caching caveats, and version compatibility, see
[DSH Desktop Install & Compatibility](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/desktop-install.md).

---

## Connect a client

Every request carries a bearer token, resolved in order from `auth.token` →
`$DSH_HOME/dsh-as-mcp/token` (generated on first run with mode `0600`). The default endpoint is
`http://127.0.0.1:8790/mcp`.

> **Tip:** Open **Settings → MCP server** (or the plugin's own page) in DSH to copy a ready-to-paste
> configuration with the live token already filled in.

**Streamable HTTP client** (Claude Code, Codex, etc.):

```json
{
  "mcpServers": {
    "dsh": {
      "type": "http",
      "url": "http://127.0.0.1:8790/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

**stdio-only client** (bundled bridge):

```json
{
  "mcpServers": {
    "dsh": {
      "command": "npx",
      "args": ["-y", "dsh-as-mcp"],
      "env": { "DSH_AS_MCP_TOKEN": "<token>" }
    }
  }
}
```

**Claude Code channel push (research preview)** — pass `--channel` to wake Claude Code whenever a
DSH turn finishes:

```json
{
  "mcpServers": {
    "dsh": {
      "command": "npx",
      "args": ["-y", "dsh-as-mcp", "--channel"]
    }
  }
}
```

Then launch Claude Code with `claude --dangerously-load-development-channels server:dsh` (token is
read automatically from `$DSH_HOME/dsh-as-mcp/token` on loopback; use `--channel-scope=owned|all`
to filter notifications).

Start by calling **`dsh_info`**: it reports enabled tool groups, live harness capabilities,
available providers/presets/models (`includeModels: true`), and push feeds.

---

## Capabilities at a glance

`dsh-as-mcp` exposes **56 tools** organized into toggleable groups — see the full
[Tools, Worktrees & Server Push reference](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/tools.md).

| Group | Highlights |
| --- | --- |
| **Diagnostics** | `dsh_info` — endpoint health, capabilities, provider/preset/model catalog |
| **Workspaces** | Create, list, rename, delete workspaces; move & reorder sessions |
| **Sessions & Orchestration** | Create, prompt (`session_prompt` with images, progress, cancel, steer), fork, queue, transcript, Git worktrees, slash commands, durable goals, schedules, Forge diffs/CRs, subagents, skills, human-in-the-loop approvals |
| **Files** | `file_read`, `file_read_image`, `file_write`, `file_edit`, `file_list`, `file_delete`, `file_move` |
| **Shell** | Foreground `shell_run` plus background jobs (`shell_start`, `shell_output`, `shell_kill`, `shell_list`) |
| **Direct Agent tools** | `dsh_tool_list` & `dsh_tool_call` — invoke permitted DSH tools directly without spending a model turn |
| **Usage & Cost** | `session_usage` plus per-turn / cumulative token & cost receipts on `session_prompt` ([Usage Accounting](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/usage-accounting.md)) |
| **Live Push** | Session events, assistant text stream, turn-settled, status, and background job feeds over MCP push transports |

---

## Configuration & settings panel

In DSH Desktop and `dsh web`, open **Settings → MCP server** (or the bundle's Plugins page) to
configure the endpoint, token, tool switches, session defaults, limits, approvals, and per-tool /
Skill permissions — every change applies **live without restarting**.

Optional extensions — **direct tool-only mode** (`tools.sessionPrompt: false`), **third-party
plugin tools** (`agentTools.includePluginTools`, off by default), and **external tool-call trace**
(`tools.trace`, off by default) — stay opt-in so standard DSH-as-MCP setups are unaffected.

See [Configuration, Settings Panel, Security & Optional Extensions](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/configuration.md)
for the complete YAML schema, security model, and extension details.

---

## Documentation

| Guide | Contents |
| --- | --- |
| [Tools, Worktrees & Server Push](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/tools.md) | Full 56-tool reference table, Git worktree isolation, MCP push transports & feeds |
| [Configuration, Security & Extensions](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/configuration.md) | Complete `cordis.patch.yml` options, settings panel behavior, security boundaries, optional extensions |
| [Usage Accounting](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/usage-accounting.md) | Token & cost receipt format, pricing rules, subagent rollups |
| [DSH Desktop Install & Compatibility](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/desktop-install.md) | DSH Desktop installation walkthrough, deployment requirements, version matrix |
| [Development & Publishing](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/development.md) | Design notes, local dev/test/smoke scripts, release & npm trusted publishing |

---

## License

MIT. See [LICENSE](https://github.com/xiseliuli/dsh-as-mcp/blob/main/LICENSE).
