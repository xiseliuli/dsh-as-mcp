/**
 * The single source of every configuration default.
 *
 * Two code paths can produce a plugin configuration: `normalizeConfig()` for the
 * composition entry (`cordis.patch.yml`), and the settings-service schema a user
 * edits in the DSH settings panel. If those two disagreed about a default, the
 * same knob would read one way from the file and another from the panel — a
 * difference that is invisible until someone sets one field and wonders why
 * another changed. Both read these constants, and a test asserts the two paths
 * resolve an empty input identically.
 */

import type {
  AgentToolsConfig,
  ApprovalConfig,
  AuthConfig,
  Config,
  HttpConfig,
  LimitsConfig,
  SessionConfig,
  ToolToggles,
} from './config.js'

/** {@link HttpConfig} defaults. */
export const DEFAULT_HTTP = {
  enabled: true,
  host: '127.0.0.1',
  port: 8790,
  path: '/mcp',
  mountOnWebServer: false,
} as const satisfies HttpConfig

/** {@link AuthConfig} defaults: no pinned token, so the file token is used. */
export const DEFAULT_AUTH = { token: '' } as const satisfies AuthConfig

/** {@link ToolToggles} defaults: every group exposed. */
export const DEFAULT_TOOLS = {
  workspace: true,
  session: true,
  files: true,
  shell: true,
  agentTools: true,
  trace: true,
  usage: true,
} as const satisfies ToolToggles

/**
 * {@link AgentToolsConfig} defaults.
 *
 * The secure default is an **allow-list**. An optional blacklist mode exists
 * for operators who deliberately want every currently visible built-in tool
 * admitted unless blocked, but it is not the default: the harness can add tools
 * that a deny-list has never heard of.
 *
 * - `run_code` is the programmatic-tool-calling entry point: one call runs a
 *   program that may invoke *any other tool by name* (`core/tools/src/ptc.ts:20`).
 *   Exposing it would void every other entry here.
 * - `cordis_run`, `cordis_define`, `cordis_undefine` … execute arbitrary plugin
 *   code. No shipped bundle mounts them, so a deny-list written against today's
 *   Desktop profile is blind in exactly the profile that adds them.
 * - `ask_user_question` and `present` reach the human at the keyboard.
 * - `workflow`, `ralph`, `spawn_teammate`, `send_message` and `schedule_create`
 *   start work that outlives the call; `create_goal` and `update_goal` sustain
 *   unattended execution.
 * - `create_worktree` changes the calling session's working directory (DSH 0.2.2+).
 *   This plugin exposes that as the first-class `worktree_create`, which scopes the
 *   operation to a session this endpoint may address and reports the retained
 *   branch and checkout; adding the model tool to this list would bypass that
 *   reporting and act on whatever session the agent happens to be.
 *
 * All of those are denied by omission, and a tool a future harness adds is denied
 * by default rather than exposed by default. What remains is the deterministic,
 * bounded set — file access and search, the two shells, web read, job
 * observation, todo/skill/goal reads — whose authority this bridge already grants
 * through `file_*` and `shell_run`, so exposing them widens nothing.
 */
export const DEFAULT_AGENT_TOOLS: AgentToolsConfig = {
  allow: [
    'read',
    'write',
    'edit',
    'glob',
    'grep',
    'str_replace_editor',
    'read_image',
    'bash',
    'pwsh',
    'web_search',
    'web_fetch',
    'job_list',
    'job_output',
    'job_kill',
    'todo_write',
    'skill',
    'get_goal',
  ],
  deny: [],
  includePluginTools: true,
  pluginDefault: 'deny',
  pluginAllow: [],
  pluginDeny: [],
  policy: { blacklist: false },
}

/** Default skill policy: expose skills unless explicitly blacklisted. */
export const DEFAULT_SKILLS = {
  default: 'allow',
  deny: [],
} as const

/** {@link SessionConfig} defaults: inherit the DSH agent route, 15-minute turns. */
export const DEFAULT_SESSION = {
  agentPreset: '',
  provider: '',
  model: '',
  promptTimeoutMs: 15 * 60_000,
  /**
   * `all` keeps the historical instance-wide reach. `owned` restricts every
   * content-bearing session tool to sessions this endpoint created or forked —
   * the containment option for handing a token to a party that should not reach
   * the user's own conversations.
   */
  scope: 'all',
} as const satisfies SessionConfig

/** {@link LimitsConfig} defaults: 1 MiB reads, 2-minute commands and agent tools. */
export const DEFAULT_LIMITS = {
  maxReadBytes: 1024 * 1024,
  shellTimeoutMs: 120_000,
  agentToolTimeoutMs: 120_000,
} as const satisfies LimitsConfig

/** {@link ApprovalConfig} defaults: never widen the harness policy implicitly. */
export const DEFAULT_APPROVAL = {
  policy: 'inherit',
  /** Off by default: an interactive guard changes what an agent-driven call does. */
  guardMutations: false,
  /**
   * Two minutes is long enough for a human to notice the prompt and short enough
   * that a client which disconnected does not stall the turn behind it.
   */
  humanTimeoutMs: 120_000,
} as const satisfies ApprovalConfig

/** Every default, as one configuration. */
export function defaultConfig(): Config {
  return {
    http: { ...DEFAULT_HTTP },
    auth: { ...DEFAULT_AUTH },
    tools: { ...DEFAULT_TOOLS },
    agentTools: {
      allow: [...DEFAULT_AGENT_TOOLS.allow],
      deny: [...DEFAULT_AGENT_TOOLS.deny],
      includePluginTools: DEFAULT_AGENT_TOOLS.includePluginTools,
      pluginDefault: DEFAULT_AGENT_TOOLS.pluginDefault,
      pluginAllow: [...DEFAULT_AGENT_TOOLS.pluginAllow],
      pluginDeny: [...DEFAULT_AGENT_TOOLS.pluginDeny],
      policy: { ...DEFAULT_AGENT_TOOLS.policy },
    },
    skills: { default: DEFAULT_SKILLS.default, deny: [...DEFAULT_SKILLS.deny] },
    session: { ...DEFAULT_SESSION },
    limits: { ...DEFAULT_LIMITS },
    approval: { ...DEFAULT_APPROVAL },
  }
}
