import type { Context } from '@deepseek-ai/cordis'

import { Config, normalizeConfig, optional, plainConfig, type Config as DshAsMcpConfig } from './config.js'
import { DshDriver } from './dsh/driver.js'
import { eventsOf, loggerOf, serviceOf } from './dsh/types.js'
import { describeTokenSource } from './mcp/token.js'
import {
  advertisedHost,
  createRequestHandler,
  isLoopbackHost,
  mountOnWebServer,
  registerStatusRoute,
  startListener,
  type ConnectionLike,
  type EndpointHandle,
  type WebServerLike,
} from './mcp/http.js'
import { maskToken, resolveToken } from './mcp/token.js'
import { EndpointPushes } from './mcp/push.js'
import { EventFeeds } from './mcp/feeds.js'
import { ApprovalBroker } from './mcp/approvals.js'
import { installTrace } from './mcp/trace.js'
import type { ConnectionInfo, ToolDeps } from './mcp/tools.js'
import { installSettingsPagePolicy } from './settings.js'
import { STATUS_ROUTE, type EndpointStatus } from './status.js'

/** Cordis plugin name. */
export const name = 'dsh-as-mcp'

/**
 * Nothing is a hard dependency.
 *
 * This plugin must load in a bare CLI profile with no web server, no session
 * service, and no filesystem seam, and then report precisely which capabilities
 * are missing. Declaring `inject` would instead make the loader refuse to mount
 * it, which is a worse answer for a capability bridge. Every service is
 * resolved lazily through `ctx.get`.
 */
export const inject: string[] = []

export { Config }
export { DshDriver, DshCapabilityError } from './dsh/driver.js'
export type {
  CatalogAgentPreset,
  CatalogProvider,
  CatalogProviderModels,
  DirectoryEntry,
  DshCatalog,
  SessionInfo,
  SessionUsageEnvelope,
  SessionUsageReport,
  SessionUsageRow,
  UsageUnavailable,
  ToolCallInfo,
  ToolCallDetail,
  TurnProgress,
  TurnResult,
  PromptImageRequest,
  ShellJobSummary,
  ShellOutputPage,
  TranscriptMessage,
  WorkspaceInfo,
} from './dsh/driver.js'
export type { CostReport } from './dsh/cost.js'
export type { UsageCut, UsageReport, UsageSummary } from './dsh/report.js'
export type {
  CompactionUsage,
  ModelUsage,
  SessionUsage,
  TurnUsage,
  UsageBuckets,
  UsageTotals,
} from './dsh/usage.js'
export type { Config as DshAsMcpConfig }
export { SETTINGS_NAMESPACE } from './settings.js'

export type { EndpointStatus } from './status.js'

/**
 * Expose this DeepSeek Harness as an MCP server.
 *
 * The endpoint is bearer-token guarded, serves Streamable HTTP, and is backed
 * by this process's own harness services — so a session created through MCP
 * appears live in the DSH UI and runs under the same sandbox and permission
 * policy as any other session.
 *
 * Nothing here is captured once. The configuration is read through a getter, so
 * an edit in the settings panel reaches the next request, and a change to the
 * bind parameters (enabled, host, port, path, mountOnWebServer) is reconciled by
 * moving the listener.
 */
export function apply(ctx: Context, config: unknown): void {
  const log = loggerOf(ctx)

  /**
   * The configuration to act on right now.
   *
   * `config` arrives as Cordis parsed it: every `.volatile()` field is a
   * `Volatile` box the Loader commits settings edits into, so unwrapping it on
   * each read is what makes a panel edit reach the next request without a
   * remount. `normalizeConfig` then applies the defaults and enforces the
   * strictness a schema projection cannot express (unknown keys, every problem
   * reported at once). A value the normalizer refuses is not acted on: the last
   * good configuration stays in force.
   */
  const readConfig = (): DshAsMcpConfig => normalizeConfig(plainConfig(config))

  const entry = readConfig()
  let lastGood = entry
  const getConfig = (): DshAsMcpConfig => {
    try {
      lastGood = readConfig()
    } catch (error) {
      log.warn(
        '[dsh-as-mcp] ignoring a configuration this plugin cannot serve: %s',
        error instanceof Error ? error.message : String(error),
      )
    }
    return lastGood
  }

  // The configured/file token is resolved once: it is the fallback whenever the
  // effective configuration pins no token of its own.
  const fallbackToken = resolveToken(entry.auth.token)

  let listener: EndpointHandle | undefined
  let unmountFromWebServer: (() => void) | undefined
  /** Set while `mountOnWebServer` is configured but the service has not appeared. */
  let waitingForWebServer = false
  /** Why the endpoint is not mounted on the web server yet, for the panel and `dsh_info`. */
  let mountNote: string | undefined
  let boundSignature = ''
  let listenError: string | null = null
  /** Set once the plugin is being torn down; every await in a reconcile re-checks it. */
  let disposed = false

  // The settings page itself is projected by the harness from this entry's
  // `Config`; all this plugin still says is "do not also generate one from my
  // schema". See `settings.ts` for why the 0.1.x registration is gone.
  const settings = installSettingsPagePolicy({ ctx, log })

  /**
   * Move the listener when a volatile bind parameter changes.
   *
   * A volatile-only settings write is committed into the running references
   * *without* remounting this plugin, so `apply()` does not run again and the
   * Loader instead notifies the owning fiber with the changed paths. That
   * notification is the only chance to notice that `http.port` moved.
   */
  eventsOf(ctx).on('loader/volatile-update', () => {
    void reconcile()
  })

  /**
   * The token a request must present.
   *
   * Read per request, so pinning or rotating one in the settings panel takes
   * effect without a restart. An empty value means "inherit": the composition
   * token when it pins one, otherwise the generated file token.
   */
  const effectiveToken = (): { token: string; source: string; file: string } => {
    const pinned = optional(getConfig().auth.token)
    if (pinned !== undefined) {
      return { token: pinned, source: settings.available() ? 'settings' : 'config', file: fallbackToken.file }
    }
    return { token: fallbackToken.token, source: fallbackToken.source, file: fallbackToken.file }
  }

  const status = (): EndpointStatus => {
    const current = getConfig()
    const credential = effectiveToken()
    // What to report when nothing is listening depends on where the endpoint
    // actually lives: mounted on the DSH web server it is reachable only at
    // `<path>` there — the web server's host and port are not ours to know —
    // so the string must not read as a dialable URL.
    const url = listener?.url
      ?? (unmountFromWebServer !== undefined
        ? `${current.http.path} (served by the DSH web server; the plugin listener is disabled)`
        : `http://${advertisedHost(current.http.host)}:${current.http.port}${current.http.path}`)
    return {
      listening: listener !== undefined,
      url,
      mountedOnWebServer: unmountFromWebServer !== undefined,
      ...(mountNote === undefined ? {} : { mountNote }),
      error: listenError,
      tokenSource: credential.source,
      token: credential.token,
      settingsRegistered: settings.available(),
      tokenFile: fallbackToken.file,
      enabledToolGroups: Object.entries(current.tools)
        .filter(([, on]) => on)
        .map(([group]) => group),
    }
  }

  const connection = (): ConnectionInfo => {
    const token = effectiveToken()
    return {
      url: status().url,
      token: token.token,
      tokenSource: token.source,
      mountedOnWebServer: unmountFromWebServer !== undefined,
      ...(mountNote === undefined ? {} : { mountNote }),
    }
  }

  // One push surface per plugin instance. The driver arms settlement watchers
  // through it and the HTTP handler publishes on the same bus, so it is created
  // before either: the driver needs the gating call at prompt time, and the
  // handler attaches its notifier here, once.
  const pushes = new EndpointPushes()
  // The human-in-the-loop bridge: the approval answerer below feeds it, the
  // `approval_*` tools answer it, and the HTTP layer attaches the 2025-era
  // elicitation channel once its listener exists.
  const approvals = new ApprovalBroker({
    log,
    timeoutMs: () => getConfig().approval.humanTimeoutMs,
    pushes,
  })
  const driver = new DshDriver(ctx, getConfig, pushes)
  // The host Skill registry can scan project/user providers. Keep its snapshot
  // briefly cached because the settings panel polls status every few seconds.
  let skillCatalogCache: NonNullable<EndpointStatus['skillCatalog']> | undefined
  let skillCatalogCachedAt = 0
  const readAgentToolCatalog = (): EndpointStatus['agentToolCatalog'] => {
    try {
      return driver.listAgentToolCatalog()
    } catch (error) {
      log.warn('[dsh-as-mcp] could not read agent tool catalog for settings status', error)
      return { tools: [], agentsScanned: 0 }
    }
  }
  const settingsStatus = async (): Promise<EndpointStatus> => {
    const base = status()
    if (skillCatalogCache !== undefined && Date.now() - skillCatalogCachedAt < 30_000) {
      return { ...base, agentToolCatalog: readAgentToolCatalog(), skillCatalog: skillCatalogCache }
    }
    try {
      const catalog = await driver.listSkillCatalog()
      skillCatalogCache = {
        skills: catalog.skills.map((skill) => ({
          name: skill.name,
          description: skill.description,
          ...(skill.provider === undefined ? {} : { provider: skill.provider }),
          ...(skill.source === undefined ? {} : { source: skill.source }),
        })),
        complete: catalog.complete,
      }
      skillCatalogCachedAt = Date.now()
    } catch (error) {
      skillCatalogCache = {
        skills: [],
        complete: false,
        error: error instanceof Error ? error.message : String(error),
      }
      skillCatalogCachedAt = Date.now()
    }
    return { ...base, agentToolCatalog: readAgentToolCatalog(), skillCatalog: skillCatalogCache }
  }
  // Trace waits for both optional DSH services rather than making them hard plugin dependencies.
  ctx.inject(['tools', 'sessionQuery'], (traceCtx: Context) => {
    traceCtx.effect(() => installTrace(traceCtx, getConfig), 'dsh-as-mcp external tool trace')
  })
  // The push feeds read the same driver surface the tools do and publish on the
  // same push object: one event surface, two transports (modern listen streams and
  // 2025-era stateful GET streams). Started here so the collectors exist before the
  // first request can subscribe; disposal is tied to the plugin's own fiber.
  const feeds = new EventFeeds({ ctx, driver, pushes, log, getConfig })
  ctx.effect(() => {
    const stopFeeds = feeds.start()
    return () => {
      stopFeeds()
      feeds.dispose()
      pushes.dispose()
    }
  }, 'dsh-as-mcp push feeds')
  const deps: ToolDeps = { driver, getConfig, connection, status, log, feeds, approvals }

  const requestHandler = createRequestHandler({
    deps,
    getToken: () => effectiveToken().token,
    log,
    pushes,
  })
  if (requestHandler.elicitApproval !== undefined) {
    const elicit = requestHandler.elicitApproval
    // The broker asks at most one client and bounds the wait itself; the extra bound
    // here keeps a wedged transport from outliving the approval timeout.
    approvals.attachElicitor(async (notice) => {
      const answer = await elicit({
        message:
          `DSH session ${notice.sessionId} asks to run "${notice.toolName}"`
          + `${notice.reason === undefined ? '' : `: ${notice.reason}`}. Allow it once?`,
        timeoutMs: getConfig().approval.humanTimeoutMs,
      })
      if (answer === undefined) return undefined
      return answer ? 'allow' : 'reject'
    })
  }

  /** Everything that decides *where* the endpoint lives. */
  const signatureOf = (current: DshAsMcpConfig): string => [
    current.http.enabled,
    current.http.host,
    current.http.port,
    current.http.path,
    current.http.mountOnWebServer,
  ].join('|')

  /**
   * Move the endpoint to match the current configuration.
   *
   * Runs are serialized through a promise chain and re-check `disposed` after
   * every await. Both properties are load-bearing: settings edits arrive as one
   * `onChange` per field, so two reconciles genuinely overlap, and an overlapping
   * run used to assign `listener` after the previous run's teardown — leaking a
   * bound server on the old port while `status()` reported the new one. A
   * teardown that sampled `listener` before an in-flight reconcile assigned it
   * leaked that listener past plugin unload.
   */
  const reconcileNow = async (force = false): Promise<void> => {
    try {
      const current = getConfig()
      const signature = signatureOf(current)
      if (!force && signature === boundSignature) return
      // Re-derived below: a forced reconcile exists to observe a service that was
      // absent the last time around.
      waitingForWebServer = false

      unmountFromWebServer?.()
      unmountFromWebServer = undefined
      const previous = listener
      listener = undefined
      await previous?.dispose()
      if (disposed) return

      if (current.http.enabled) {
        try {
          const started = await startListener({ config: current, handler: requestHandler.handle, log })
          // The plugin may have been torn down while the bind was in flight;
          // dismantle what was just started rather than leaving it behind.
          if (disposed) {
            await started.dispose()
            return
          }
          listener = started
          listenError = null
          if (!isLoopbackHost(current.http.host)) {
            log.warn(
              '[dsh-as-mcp] http.host %s is not a loopback address: the bearer token is the only '
              + 'admission control on this endpoint. Keep it behind a gateway you trust.',
              current.http.host,
            )
          }
        } catch (error) {
          if (disposed) return
          listenError = error instanceof Error ? error.message : String(error)
          log.error(
            `[dsh-as-mcp] could not listen on ${current.http.host}:${current.http.port} — ${listenError}. `
            + 'Set http.port to a free port, or http.enabled=false to only mount on the DSH web server.',
          )
        }
      }

      if (current.http.mountOnWebServer) {
        if (disposed) return
        const webServer = serviceOf<WebServerLike>(ctx, 'webServer')
        if (webServer === undefined) {
          // Measured on a real install: the web server mounts *after* the plugins
          // that use it, so sampling the service here once found nothing and the
          // route silently never existed (`mountOnWebServer: true`, yet requests
          // fell through to the SPA fallback). Wait for the service and retry.
          // The same trap is documented at the status-route registration below.
          waitingForWebServer = true
          mountNote = 'waiting for the DSH web server service'
          log.debug('[dsh-as-mcp] http.mountOnWebServer is set; waiting for the webServer service')
        } else {
          unmountFromWebServer = mountOnWebServer({
            webServer,
            path: current.http.path,
            handler: requestHandler.handle,
            log,
          })
          mountNote = undefined
        }
      }

      // Marked bound only now, once the run reached its end. Assigning this up
      // front made a reconcile that threw part-way — a web-server route already
      // taken, say — record its config as successfully applied, so every later
      // run with that same config returned at the guard above and the endpoint
      // stayed half-configured until an unrelated edit changed the signature.
      // A failure now leaves the old signature in place so the next run retries.
      boundSignature = signature
    } catch (error) {
      // A reconciliation failure must degrade to state and log, never to an
      // unhandled rejection: DSH exits the process on one, and `onChange` fires
      // this with no caller watching.
      if (!disposed) {
        log.error(
          '[dsh-as-mcp] endpoint reconciliation failed: %s',
          error instanceof Error ? error.message : String(error),
        )
      }
    }
  }

  /**
   * One reconcile at a time, in submission order.
   *
   * `force` exists for one caller: the web-server watch below, which must mount
   * once the service appears even though the bind signature did not change.
   */
  let reconcileTail: Promise<void> = Promise.resolve()
  const reconcile = (force = false): Promise<void> => {
    const run = reconcileTail.then(() => reconcileNow(force))
    // `reconcileNow` records its own failures, so the queue never sits on a
    // rejection and the `void reconcile()` callers need no catch of their own.
    reconcileTail = run.then(() => undefined)
    return run
  }

  // The web server service can arrive after this plugin (see the mount block), so
  // wait for it rather than sampling. `internal/service` is Cordis's own
  // notification that a service was provided or withdrawn.
  ctx.effect(() => {
    const off = eventsOf(ctx).on('internal/service', (serviceName: string) => {
      if (serviceName !== 'webServer' || !waitingForWebServer) return
      waitingForWebServer = false
      void reconcile(true)
    })
    return () => off()
  }, 'dsh-as-mcp web-server wait')

  ctx.effect(() => {
    const initial = effectiveToken()
    if (getConfig().http.enabled || getConfig().http.mountOnWebServer) {
      log.info(
        // Phrased to avoid a `bearer <word>` pair: DSH's log masker matches that
        // shape and replaces it, which turned this line into "bearer ****" and lost
        // the part that says where the credential came from.
        '[dsh-as-mcp] credential source: %s. Set auth.token in the plugin row or the settings panel to pin your own value.',
        describeTokenSource(initial),
      )
      if (initial.source === 'ephemeral') {
        // This endpoint cannot be authenticated by anyone: the token changes every
        // boot and only its fingerprint is logged, and a client reading the same
        // path gets whatever that path really is. Say so loudly — the alternative
        // is an operator staring at a 401 with no stated cause.
        log.warn(
          '[dsh-as-mcp] no usable token at %s: it is not a regular file (a symlink or a special file), '
          + 'so it was left alone and a per-process token was minted instead. That token is not '
          + 'persisted and cannot be read from disk, so no client can present it. Remove the object '
          + 'and restart to get a persisted token, or set auth.token to a fixed secret.',
          initial.file,
        )
      }
      if (initial.token.length < 16) {
        // A generated token is 43 characters, so this fires only for one the
        // operator chose. Warn rather than refuse: failing the boot over a weak
        // secret would strand an existing deployment, and the token is still a
        // gate — just a weaker one than the default.
        log.warn(
          '[dsh-as-mcp] the pinned bearer token is shorter than 16 characters. A short token is '
          + 'brute-forceable if http.host ever leaves loopback; prefer the generated token '
          + '(clear auth.token) or a long random secret.',
        )
      }
    }

    // The first reconcile is issued here rather than directly, because
    // registration completes asynchronously: by the time it resolves, a
    // user-layer port or path is known and is honoured on the very first bind.
    // The settings panel reads live endpoint state from here. Registered
    // unconditionally rather than under http.mountOnWebServer: that option is
    // about where the MCP endpoint is served, and tying the panel's own status
    // to it would hide the status exactly when a bind has just failed.
    //
    // Deliberately on the connection layer's `/api` channel and not on the raw
    // web server: an exact route on the web server sits in front of the connection
    // fence, which would expose endpoint state to anything that can reach the
    // port. Inside the fence it inherits DSH's own authorization.
    //
    // Waited for rather than sampled — see `installSettings`. Reading
    // `ctx.get('connection')` once here was measured returning `undefined` on a
    // real install, because a service mounts after the plugins that use it, and
    // the only symptom was a status route that silently never existed.
    ctx.inject(['connection'], (connectionCtx: Context) => {
      const connection = serviceOf<ConnectionLike>(connectionCtx, 'connection')
      if (connection === undefined) return
      // The route lives exactly as long as this injected fiber, which lives
      // exactly as long as the connection service is available here. Nothing
      // else needs to remember to take it down.
      connectionCtx.effect(
        () =>
          registerStatusRoute({
            connectionFetch: connection.fetch,
            path: STATUS_ROUTE,
            build: settingsStatus,
            log,
          }),
        'dsh-as-mcp status route',
      )
    })

    void reconcile().then(() => {
      if (disposed || listener === undefined) return
      const token = effectiveToken()
      log.info(
        '[dsh-as-mcp] MCP endpoint ready at %s — clients must present the auth header.',
        listener.url,
      )
      // Two lines, and deliberately no `Bearer <value>` adjacent pair. DSH's own
      // log masker matches the word "bearer" followed by anything and replaces the
      // rest of the line, which ate the half of this message that told an operator
      // where the credential lives. The fingerprint is not the secret, so masking
      // it hides the pointer without protecting anything.
      log.info(
        '[dsh-as-mcp] credential fingerprint %s, %s',
        maskToken(token.token),
        describeTokenSource(token),
      )
    })

    return async () => {
      disposed = true
      // An in-flight reconcile is mid-teardown or mid-bind right now, and it
      // re-checks `disposed` after every await — letting it settle first is what
      // makes the `listener` read below final instead of a sample that misses a
      // handle assigned moments later.
      await reconcileTail
      unmountFromWebServer?.()
      unmountFromWebServer = undefined
      const current = listener
      listener = undefined
      await current?.dispose()
      driver.disposeSettlementWatches()
      approvals.dispose()
      await requestHandler.close()
    }
  }, 'dsh-as-mcp endpoint')

  // Registered unconditionally so the policy itself can change live: the handler
  // is a pass-through unless the current policy is `allow` and the request
  // belongs to a session this plugin started.
  ctx.effect(() => {
    // Prepended: `approval.policy` is an explicit operator choice, so this answerer
    // claims a request for a session it owns before a composition-level answerer
    // (which in a headless run may deny it) can. For `allow` that is belt and braces
    // — the policy is already switched to `never` — and for `human` it is the point.
    const off = eventsOf(ctx).on('approval/request', (...args: unknown[]) => {
      const request = args[0] as
        | {
          agent?: { id?: string; session?: { id?: string } }
          toolName?: string
          callId?: string
          reason?: string
          displayReason?: Record<string, string>
          signal?: AbortSignal
        }
        | undefined
      const next = args[1] as (() => unknown) | undefined
      if (getConfig().approval.policy !== 'allow') return typeof next === 'function' ? next() : undefined
      // `agent.id` is the SessionId the public `ApprovalRequestEvent` contract
      // declares, so it is read first. `agent.session.id` is the same value on
      // the shipped harness, but the published `Agent` declaration carries only
      // `id`; keeping it as a fallback costs nothing and survives a host that
      // exposes the richer object without the flat one.
      const sessionId = request?.agent?.id ?? request?.agent?.session?.id
      if (sessionId === undefined || !deps.driver.ownsSession(sessionId)) {
        return typeof next === 'function' ? next() : undefined
      }
      return 'allowed-once'
    })
    return () => {
      off()
    }
  }, 'dsh-as-mcp approval answerer')

  if (entry.approval.guardMutations) {
    log.warn(
      '[dsh-as-mcp] approval.guardMutations is on — this endpoint\'s own file_write, file_edit, file_delete, '
      + 'file_move and shell_run calls are held for a connected MCP client to approve (approval_list / '
      + `approval_decide, or an MCP elicitation on a stateful 2025-era session). ${entry.approval.humanTimeoutMs} `
      + 'ms without an answer answers rejected.',
    )
  }

  if (entry.approval.policy === 'allow') {
    log.warn(
      '[dsh-as-mcp] approval.policy=allow — every approval request raised by a session this plugin '
      + 'created is approved automatically. Set approval.policy=inherit to disable.',
    )
  }
}
