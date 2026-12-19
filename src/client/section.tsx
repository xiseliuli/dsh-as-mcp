import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { Config } from '../config.js'
import { DEFAULT_AGENT_TOOLS } from '../defaults.js'
import type { EndpointStatus } from '../status.js'
import type { SettingsPathOp, SettingsScopeSnapshot } from './contract.js'
import { GROUPS, formatList, parseNumberDraft, parseList, pathKey, readPath, type FieldSpec, type GroupSpec } from './fields.js'
import {
  CHANNEL_LAUNCH_COMMAND,
  clientSnippet,
  dialableEndpoint,
  endpointUrl,
  maskSecret,
  sourceLabel,
  stdioChannelSnippet,
  TOKEN_PLACEHOLDER,
} from './snippet.js'

/** Injected by `scripts/build-client.mjs` from package.json; absent when the source runs unbundled. */
declare const __DSH_AS_MCP_VERSION__: string | undefined

const PLUGIN_VERSION = typeof __DSH_AS_MCP_VERSION__ === 'string' ? __DSH_AS_MCP_VERSION__ : undefined

/** The bound settings namespace, as the section consumes it. */
export interface SectionStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): SettingsScopeSnapshot<Config>
  mutate(ops: readonly SettingsPathOp[], revision?: number): Promise<void>
  /**
   * Whether a token is pinned, per the settings describe mirror. The settings
   * form never carries the literal; the live value the Copy button needs comes
   * from {@link SectionStore.readStatus}.
   */
  secretIsSet(): boolean
  /** Live endpoint state, or `undefined` when the host route is not reachable. */
  readStatus(): Promise<EndpointStatus | undefined>
}

/** Props the slot hands this component. */
export interface SectionProps {
  t(key: string): string
  store: SectionStore
  /** Where the generated token lives, for the copyable client configuration. */
  tokenFile: string
  /**
   * Draw a panel heading.
   *
   * The settings shell titles its pages through its own nav, so the
   * `settings.section` entry must not add a second one. The Plugins page renders
   * a bundle's configuration inside a bare `section.detailSection` that draws no
   * title at all, so that cell asks for one.
   */
  heading?: boolean
}

/**
 * Commit on blur, not on every keystroke.
 *
 * A settings write is a round trip through the host document, so writing per
 * character would queue a request per character. Holding a local draft also
 * means a value arriving from another surface cannot overwrite what the user is
 * currently typing.
 */
function DraftInput({
  value,
  disabled,
  placeholder,
  type,
  min,
  max,
  onCommit,
}: {
  value: string
  disabled: boolean
  placeholder?: string
  type: 'text' | 'number' | 'password'
  min?: number
  max?: number
  /** @returns `false` when the draft was not written and should be reset. */
  onCommit(next: string): boolean | void
}) {
  const [draft, setDraft] = useState(value)
  const editing = useRef(false)

  useEffect(() => {
    if (!editing.current) setDraft(value)
  }, [value])

  return (
    <input
      className="dshmcp_input"
      type={type}
      value={draft}
      disabled={disabled}
      {...(placeholder === undefined ? {} : { placeholder })}
      {...(min === undefined ? {} : { min })}
      {...(max === undefined ? {} : { max })}
      onFocus={() => {
        editing.current = true
      }}
      onChange={(event) => {
        setDraft(event.target.value)
      }}
      onBlur={() => {
        editing.current = false
        if (draft === value) return
        if (onCommit(draft) === false) {
          // A rejected draft must not linger: the field showed a value the host
          // never received. Reset to the last committed value.
          setDraft(value)
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
        if (event.key === 'Escape' && editing.current) {
          editing.current = false
          setDraft(value)
          ;(event.target as HTMLInputElement).blur()
        }
      }}
    />
  )
}

/** One labelled control. */
function FieldRow({
  t,
  field,
  value,
  disabled,
  onWrite,
}: {
  t(key: string): string
  field: FieldSpec
  value: unknown
  disabled: boolean
  onWrite(next: unknown): void
}) {
  const stacked = field.kind === 'text' || field.kind === 'number' || field.kind === 'list'
  return (
    <label className={`dshmcp_row${stacked ? ' dshmcp_rowStack' : ''}`} data-field={pathKey(field.path)}>
      <span className="dshmcp_rowMain">
        <span className="dshmcp_label">{t(field.label)}</span>
        {field.hint !== undefined && <span className="dshmcp_hint">{t(field.hint)}</span>}
      </span>
      <span className="dshmcp_control">
        {field.kind === 'toggle' && (
          <input
            className="dshmcp_check"
            type="checkbox"
            checked={value === true}
            disabled={disabled}
            onChange={(event) => {
              onWrite(event.target.checked)
            }}
          />
        )}
        {field.kind === 'list' && (
          // Comma-separated, editing a real `string[]` on the host. The joined
          // form is what `DraftInput` compares against, so an untouched field
          // writes nothing.
          <DraftInput
            type="text"
            value={formatList(value)}
            disabled={disabled}
            {...(field.placeholder === undefined ? {} : { placeholder: field.placeholder })}
            onCommit={(next) => {
              onWrite(parseList(next))
            }}
          />
        )}
        {(field.kind === 'text' || field.kind === 'number') && (
          <DraftInput
            type={field.kind === 'number' ? 'number' : 'text'}
            value={value === undefined || value === null ? '' : String(value)}
            disabled={disabled}
            {...(field.placeholder === undefined ? {} : { placeholder: field.placeholder })}
            {...(field.min === undefined ? {} : { min: field.min })}
            {...(field.max === undefined ? {} : { max: field.max })}
            onCommit={(next) => {
              if (field.kind === 'text') {
                onWrite(next)
                return
              }
              // A number input can hold an empty or half-typed value; neither is a
              // number the host would accept, so a draft like "1" on the way to
              // "1000" must not become a write — and the editor must not keep
              // showing a value that was never written.
              const parsed = parseNumberDraft(field, next)
              if (parsed === undefined) return false
              onWrite(parsed)
            }}
          />
        )}
        {field.kind === 'select' && (
          <select
            className="dshmcp_input"
            value={value === undefined || value === null ? '' : String(value)}
            disabled={disabled}
            onChange={(event) => {
              onWrite(event.target.value)
            }}
          >
            {(field.options ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.label)}
              </option>
            ))}
          </select>
        )}
      </span>
    </label>
  )
}

/** One titled group. */
function Group({
  t,
  group,
  value,
  disabled,
  onWrite,
}: {
  t(key: string): string
  group: GroupSpec
  value: unknown
  disabled: boolean
  onWrite(field: FieldSpec, next: unknown): void
}) {
  return (
    <section className="dshmcp_group">
      <h3 className="dshmcp_groupTitle">{t(group.title)}</h3>
      <p className="dshmcp_groupDesc">{t(group.description)}</p>
      <div className="dshmcp_rows">
        {group.fields.map((field) => (
          <FieldRow
            key={pathKey(field.path)}
            t={t}
            field={field}
            value={readPath(value, field.path)}
            disabled={disabled}
            onWrite={(next) => {
              onWrite(field, next)
            }}
          />
        ))}
      </div>
    </section>
  )
}

/** The write-only token control. */
function TokenRow({
  t,
  isSet,
  disabled,
  onWrite,
  onClear,
}: {
  t(key: string): string
  isSet: boolean
  disabled: boolean
  onWrite(value: string): void
  onClear(): void
}) {
  const [draft, setDraft] = useState('')
  return (
    <label className="dshmcp_row dshmcp_rowStack" data-field="auth.token">
      <span className="dshmcp_rowMain">
        <span className="dshmcp_label">
          {t('field.auth.token')}{' '}
          <span className={`dshmcp_badge${isSet ? ' dshmcp_badgeOk' : ''}`}>
            {isSet ? t('field.auth.token.set') : t('field.auth.token.unset')}
          </span>
        </span>
        <span className="dshmcp_hint">{t('field.auth.token.hint')}</span>
      </span>
      <span className="dshmcp_control">
        <input
          className="dshmcp_input"
          type="password"
          value={draft}
          disabled={disabled}
          placeholder={t('field.auth.token.placeholder')}
          autoComplete="off"
          onChange={(event) => {
            setDraft(event.target.value)
          }}
          onBlur={() => {
            // An empty box means "I did not type anything", never "clear it" —
            // clearing is its own button, because it cannot be undone from here.
            if (draft !== '') {
              onWrite(draft)
              setDraft('')
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
          }}
        />
        {isSet && (
          <button
            className="dshmcp_btn"
            type="button"
            disabled={disabled}
            onClick={onClear}
          >
            {t('field.auth.token.clear')}
          </button>
        )}
      </span>
    </label>
  )
}

/** The read-only pane: where to point a client, and whether the endpoint is up. */
function ClientConfig({
  t,
  url,
  mounted,
  token,
  tokenSource,
  tokenFile,
  status,
  statusRead,
}: {
  t(key: string): string
  url: string
  mounted: boolean
  /** The live bearer token, or `undefined` while the host has not reported one. */
  token: string | undefined
  tokenSource: string | undefined
  tokenFile: string
  status: EndpointStatus | undefined
  statusRead: boolean
}) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle')
  const [revealed, setRevealed] = useState(false)

  // Two renderings of one snippet. What is shown masks the token so a shared
  // screen does not leak it; what the button copies carries the real value, so
  // the pasted configuration works without a trip to the token file. Until the
  // host answers — or on a profile that mounts no status route — both fall back
  // to the placeholder rather than inventing a value.
  const known = token !== undefined && token !== ''
  const copyText = clientSnippet(url, known ? token : TOKEN_PLACEHOLDER)
  const shownText = clientSnippet(url, known ? (revealed ? token : maskSecret(token)) : TOKEN_PLACEHOLDER)
  const source = sourceLabel(t, tokenSource)

  return (
    <section className="dshmcp_group">
      <h3 className="dshmcp_groupTitle">{t('client.title')}</h3>
      <p className="dshmcp_groupDesc">{t('client.description')}</p>
      <pre className="dshmcp_code">{shownText}</pre>
      <div className="dshmcp_control">
        <button
          className="dshmcp_btn"
          type="button"
          onClick={() => {
            void navigator.clipboard
              .writeText(copyText)
              .then(() => {
                setCopied('ok')
              })
              .catch(() => {
                setCopied('failed')
              })
          }}
        >
          {copied === 'ok' ? t('client.copied') : copied === 'failed' ? t('client.copyFailed') : t('client.copy')}
        </button>
        {known && (
          <button
            className="dshmcp_btn"
            type="button"
            onClick={() => {
              setRevealed((on) => !on)
            }}
          >
            {revealed ? t('client.hide') : t('client.reveal')}
          </button>
        )}
        {statusRead && (
          <span className={`dshmcp_badge${status?.listening === true ? ' dshmcp_badgeOk' : ''}`}>
            {status?.listening === true ? t('client.listening') : t('client.notListening')}
          </span>
        )}
        {mounted && <span className="dshmcp_badge">{t('client.mounted')}</span>}
      </div>
      <p className="dshmcp_note">
        {t('client.tokenSourceLabel')}
        {source ?? t('client.tokenUnknown')}
      </p>
      {!known && (
        <p className="dshmcp_note">
          {t('client.tokenUnknownHint')} <code>{tokenFile}</code>
        </p>
      )}
      {Array.isArray(status?.enabledToolGroups) && status.enabledToolGroups.length > 0 && (
        <p className="dshmcp_note">
          {t('client.toolsLabel')}
          {status.enabledToolGroups.join(', ')}
        </p>
      )}
      {status?.error != null && (
        <p className="dshmcp_error">
          {t('client.errorLabel')}
          {status.error}
        </p>
      )}
    </section>
  )
}

/** A copy-to-clipboard button that reports its own outcome. */
function CopyButton({ t, text }: { t(key: string): string; text: string }) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle')
  return (
    <button
      className="dshmcp_btn"
      type="button"
      onClick={() => {
        void navigator.clipboard
          .writeText(text)
          .then(() => {
            setCopied('ok')
          })
          .catch(() => {
            setCopied('failed')
          })
      }}
    >
      {copied === 'ok' ? t('client.copied') : copied === 'failed' ? t('client.copyFailed') : t('client.copy')}
    </button>
  )
}

/** A code block with its copy button; `shown` may differ from `copy` (a masked token). */
function CopyBlock({ t, shown, copy }: { t(key: string): string; shown: string; copy: string }) {
  return (
    <>
      <pre className="dshmcp_code">{shown}</pre>
      <div className="dshmcp_control">
        <CopyButton t={t} text={copy} />
      </div>
    </>
  )
}

/** The Claude Code stdio bridge (channel mode), collapsed until needed. */
function StdioChannelConfig({ t, url, token }: { t(key: string): string; url: string; token: string | undefined }) {
  const known = token !== undefined && token !== ''
  // Same rule as the HTTP snippet: shown masked, copied real, placeholder when unknown.
  const copyText = stdioChannelSnippet({ url, version: PLUGIN_VERSION, token: known ? token : undefined })
  const shownText = stdioChannelSnippet({ url, version: PLUGIN_VERSION, token: known ? maskSecret(token) : undefined })
  return (
    <details className="dshmcp_fold">
      <summary className="dshmcp_foldSummary">
        <span className="dshmcp_foldTitle">{t('client.stdio.title')}</span>
      </summary>
      <div className="dshmcp_foldBody">
        <p className="dshmcp_groupDesc">{t('client.stdio.description')}</p>
        <CopyBlock t={t} shown={shownText} copy={copyText} />
        <p className="dshmcp_note">{t('client.stdio.launchLabel')}</p>
        <CopyBlock t={t} shown={CHANNEL_LAUNCH_COMMAND} copy={CHANNEL_LAUNCH_COMMAND} />
        <p className="dshmcp_note">{t('client.stdio.note')}</p>
      </div>
    </details>
  )
}

/**
 * Collapsible per-tool catalogue for Agent tools, with search, bulk presets,
 * and a manual comma-list fallback when no live session has been opened yet.
 */
function AgentToolCatalog({
  t, tools, agentsScanned, includePluginTools, blacklist, builtinAllow, builtinDeny,
  pluginAllow, pluginDeny, disabled, onModeChange, onBulkMode, onManualWrite,
}: {
  t(key: string): string
  tools: readonly { name: string; description: string; source: 'builtin' | 'plugin'; scopes: number }[]
  agentsScanned: number
  includePluginTools: boolean
  blacklist: boolean
  builtinAllow: readonly string[]
  builtinDeny: readonly string[]
  pluginAllow: readonly string[]
  pluginDeny: readonly string[]
  disabled: boolean
  onModeChange(name: string, source: 'builtin' | 'plugin', mode: 'default' | 'allow' | 'deny'): void
  onBulkMode(mode: 'allow' | 'deny' | 'recommended'): void
  onManualWrite(field: 'allow' | 'deny', next: string[]): void
}) {
  const [query, setQuery] = useState('')
  const safeTools = Array.isArray(tools) ? tools : []
  const visible = safeTools.filter((tool) => tool.source === 'builtin' || includePluginTools)
  const q = query.trim().toLowerCase()
  const filtered = q === ''
    ? visible
    : visible.filter((tool) => (tool.name ?? '').toLowerCase().includes(q) || (tool.description ?? '').toLowerCase().includes(q))
  const defaultAllowList = DEFAULT_AGENT_TOOLS.allow.length === builtinAllow.length
    && DEFAULT_AGENT_TOOLS.allow.every((name) => builtinAllow.includes(name))

  return (
    <details className="dshmcp_fold">
      <summary className="dshmcp_foldSummary">
        <span className="dshmcp_foldTitle">{t('group.pluginCatalog.summary')}</span>
        {visible.length > 0 && (
          <span className="dshmcp_badge">{visible.length} {t('group.pluginCatalog.count')}</span>
        )}
      </summary>
      <div className="dshmcp_foldBody">
        {agentsScanned === 0 && <p className="dshmcp_note">{t('group.pluginCatalog.noAgents')}</p>}
        {visible.length > 0 && (
          <div className="dshmcp_toolbar">
            <input
              className="dshmcp_search"
              type="text"
              value={query}
              placeholder={t('group.pluginCatalog.search')}
              onChange={(event) => {
                setQuery(event.target.value)
              }}
            />
            <button className="dshmcp_btn" type="button" disabled={disabled} onClick={() => onBulkMode('recommended')}>{t('group.pluginCatalog.enableRecommended')}</button>
            <button className="dshmcp_btn" type="button" disabled={disabled} onClick={() => onBulkMode('allow')}>{t('group.pluginCatalog.enableAll')}</button>
            <button className="dshmcp_btn" type="button" disabled={disabled} onClick={() => onBulkMode('deny')}>{t('group.pluginCatalog.disableAll')}</button>
          </div>
        )}
        {visible.length > 0 && filtered.length === 0 && <p className="dshmcp_note">{t('group.pluginCatalog.empty')}</p>}
        {filtered.length > 0 && (
          <div className="dshmcp_rows dshmcp_catalogList">
            {filtered.map((tool) => {
              const plugin = tool.source === 'plugin'
              const recommended = !plugin && DEFAULT_AGENT_TOOLS.allow.includes(tool.name)
              const allowed = plugin ? pluginAllow : builtinAllow
              const denied = plugin ? pluginDeny : builtinDeny
              const defaultPolicy = !plugin && (blacklist || (defaultAllowList && DEFAULT_AGENT_TOOLS.allow.includes(tool.name))) ? 'allow' : 'deny'
              const isBaselineAllowed = !plugin && !blacklist && defaultAllowList && DEFAULT_AGENT_TOOLS.allow.includes(tool.name)
              const mode = denied.includes(tool.name)
                ? 'deny'
                : allowed.includes(tool.name) && (plugin || !isBaselineAllowed && defaultPolicy !== 'allow')
                  ? 'allow'
                  : 'default'
              const defaultLabel = plugin
                ? 'policy.agentTools.inherit'
                : defaultPolicy === 'allow' ? 'policy.allow' : 'policy.deny'
              return (
                <label className="dshmcp_row" key={`${tool.source}:${tool.name}`}>
                  <span className="dshmcp_rowMain">
                    <span className="dshmcp_label">
                      {tool.name}
                      <span className="dshmcp_tag">{t(plugin ? 'tool.source.plugin' : 'tool.source.builtin')}</span>
                      {recommended && <span className="dshmcp_tag">{t('group.pluginCatalog.recommended')}</span>}
                    </span>
                    <span className="dshmcp_hint">{tool.description}</span>
                  </span>
                  <span className="dshmcp_control">
                    <select className="dshmcp_input" value={mode} disabled={disabled} onChange={(event) => onModeChange(tool.name, tool.source, event.target.value as 'default' | 'allow' | 'deny')}>
                      <option value="default">{t('policy.default')} ({t(defaultLabel)})</option>
                      <option value="allow">{t('policy.allow')}</option>
                      <option value="deny">{t('policy.block')}</option>
                    </select>
                  </span>
                </label>
              )
            })}
          </div>
        )}
        <details className="dshmcp_fold" open={agentsScanned === 0}>
          <summary className="dshmcp_foldSummary">
            <span className="dshmcp_foldTitle">{t('group.pluginCatalog.manual')}</span>
          </summary>
          <div className="dshmcp_foldBody">
            <div className="dshmcp_rows">
              <label className="dshmcp_row dshmcp_rowStack">
                <span className="dshmcp_rowMain">
                  <span className="dshmcp_label">{t('field.agentTools.allow')}</span>
                  <span className="dshmcp_hint">{t('field.agentTools.allow.hint')}</span>
                </span>
                <span className="dshmcp_control">
                  <DraftInput
                    type="text"
                    value={defaultAllowList ? '' : formatList(builtinAllow)}
                    disabled={disabled}
                    placeholder="read, write, bash"
                    onCommit={(text) => {
                      onManualWrite('allow', parseList(text))
                    }}
                  />
                </span>
              </label>
              <label className="dshmcp_row dshmcp_rowStack">
                <span className="dshmcp_rowMain">
                  <span className="dshmcp_label">{t('field.agentTools.deny')}</span>
                  <span className="dshmcp_hint">{t('field.agentTools.deny.hint')}</span>
                </span>
                <span className="dshmcp_control">
                  <DraftInput
                    type="text"
                    value={formatList(builtinDeny)}
                    disabled={disabled}
                    placeholder="bash, pwsh"
                    onCommit={(text) => {
                      onManualWrite('deny', parseList(text))
                    }}
                  />
                </span>
              </label>
            </div>
          </div>
        </details>
      </div>
    </details>
  )
}

/** Collapsible Skill blacklist: checked entries are always blocked. */
function SkillBlacklistCatalog({
  t, skills, complete, error, blocked, disabled, onToggle,
}: {
  t(key: string): string
  skills: readonly { name: string; description: string; provider?: string; source?: string }[]
  complete: boolean
  error?: string
  blocked: readonly string[]
  disabled: boolean
  onToggle(name: string, blocked: boolean): void
}) {
  const [query, setQuery] = useState('')
  const safeSkills = Array.isArray(skills) ? skills : []
  const q = query.trim().toLowerCase()
  const filtered = q === ''
    ? safeSkills
    : safeSkills.filter((skill) => (skill.name ?? '').toLowerCase().includes(q) || (skill.description ?? '').toLowerCase().includes(q))

  return (
    <details className="dshmcp_fold">
      <summary className="dshmcp_foldSummary">
        <span className="dshmcp_foldTitle">{t('group.skillCatalog.summary')}</span>
        <span className="dshmcp_badge">{t('group.skillCatalog.blockedCount')} {blocked.length}</span>
      </summary>
      <div className="dshmcp_foldBody">
        {error !== undefined && <p className="dshmcp_note">{t('group.skillCatalog.error')}: {error}</p>}
        {!complete && error === undefined && <p className="dshmcp_note">{t('group.skillCatalog.incomplete')}</p>}
        {complete && safeSkills.length === 0 && <p className="dshmcp_note">{t('group.skillCatalog.empty')}</p>}
        {safeSkills.length > 0 && (
          <div className="dshmcp_toolbar">
            <input
              className="dshmcp_search"
              type="text"
              value={query}
              placeholder={t('group.skillCatalog.search')}
              onChange={(event) => {
                setQuery(event.target.value)
              }}
            />
          </div>
        )}
        {safeSkills.length > 0 && filtered.length === 0 && <p className="dshmcp_note">{t('group.skillCatalog.noMatch')}</p>}
        {filtered.length > 0 && (
          <div className="dshmcp_rows dshmcp_catalogList">
            {filtered.map((skill) => (
              <label className="dshmcp_row" key={skill.name}>
                <span className="dshmcp_rowMain">
                  <span className="dshmcp_label">{skill.name}</span>
                  <span className="dshmcp_hint">
                    {skill.description}
                    {skill.provider === undefined ? '' : ` · ${skill.provider}`}
                    {skill.source === undefined ? '' : ` · ${skill.source}`}
                  </span>
                </span>
                <span className="dshmcp_control">
                  <span className="dshmcp_hint">{t('group.skillCatalog.block')}</span>
                  <input
                    className="dshmcp_check"
                    type="checkbox"
                    checked={blocked.includes(skill.name)}
                    disabled={disabled}
                    aria-label={t('group.skillCatalog.block') + ': ' + skill.name}
                    onChange={(event) => onToggle(skill.name, event.target.checked)}
                  />
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
    </details>
  )
}

export function McpSection({ t, store, tokenFile, heading }: SectionProps) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [writeError, setWriteError] = useState(false)
  const [status, setStatus] = useState<EndpointStatus>()
  const [statusRead, setStatusRead] = useState(false)
  const live = useRef(true)

  const value = snapshot.value
  const writable = snapshot.writable && snapshot.status === 'ready' && value !== undefined

  // The status route is polled rather than subscribed: it reports state that
  // changes outside the settings document (a port taken by someone else, a bind
  // that failed), and a slow poll is enough to answer "is it up right now?".
  // A write also refreshes it directly, so the snippet and the token badge
  // reflect a value the user just typed instead of the previous poll's answer.
  const refreshStatus = useCallback(
    () =>
      store.readStatus().then((next) => {
        if (!live.current) return
        // `readStatus` answers `undefined` when the host mounts no status route
        // (or the fetch failed). That is "unknown", not "not listening": the badge
        // must stay hidden rather than assert a state nobody observed.
        setStatusRead(next !== undefined)
        setStatus(next)
      }),
    [store],
  )

  useEffect(() => {
    live.current = true
    void refreshStatus()
    const timer = setInterval(() => {
      void refreshStatus()
    }, 5_000)
    return () => {
      live.current = false
      clearInterval(timer)
    }
  }, [refreshStatus])

  const write = useCallback(
    (path: readonly string[], next: unknown) => {
      setWriteError(false)
      return store.mutate([{ op: 'set', path: [...path], value: next }], snapshot.revision).catch(() => {
        setWriteError(true)
      })
    },
    [store, snapshot.revision],
  )

  const clear = useCallback(
    (path: readonly string[]) => {
      setWriteError(false)
      return store.mutate([{ op: 'unset', path: [...path] }], snapshot.revision).catch(() => {
        setWriteError(true)
      })
    },
    [store, snapshot.revision],
  )

  // Whether a token is pinned, as the host itself sees it. The settings mirror
  // can only answer "is the field defined?", which is a proxy that a schema
  // default or an explicitly stored empty string distorts; the status route
  // reports whether the effective credential is a pinned one or the file/generated
  // fallback, which is the actual question. The mirror remains the fallback for a
  // profile whose status route is absent.
  const pinnedFromStatus = status === undefined
    ? undefined
    : status.tokenSource === 'settings' || status.tokenSource === 'config'
  const tokenIsSet = pinnedFromStatus ?? store.secretIsSet()

  const pathText = readPath(value, ['http', 'path'])
  // Prefer what the host says it actually bound, then the web-server origin this page
  // knows when the endpoint is mounted-only, then the configuration mirror.
  const url = dialableEndpoint({
    statusUrl: status?.url,
    listening: status?.listening,
    mounted: readPath(value, ['http', 'mountOnWebServer']) === true,
    pageOrigin: typeof window === 'undefined' ? undefined : window.location.origin,
    path: typeof pathText === 'string' ? pathText : undefined,
    configUrl: endpointUrl(
      readPath(value, ['http', 'host']),
      readPath(value, ['http', 'port']),
      pathText,
    ),
  })

  return (
    <div className="dshmcp">
      {heading === true && <h2 className="dshmcp_heading">{t('page.title')}</h2>}
      <p className="dshmcp_intro">{t('intro')}</p>

      {snapshot.status === 'loading' && <p className="dshmcp_note">{t('state.loading')}</p>}
      {snapshot.status === 'unavailable' && <p className="dshmcp_error">{t('state.unavailable')}</p>}
      {snapshot.status === 'ready' && !snapshot.writable && <p className="dshmcp_note">{t('state.readonly')}</p>}
      {writeError && <p className="dshmcp_error">{t('state.writeFailed')}</p>}
      {/* The status route answers `undefined` on a host that mounts none. Saying so is
          better than an unexplained missing badge: the panel is honest about what it
          could not observe. */}
      {!statusRead && <p className="dshmcp_note">{t('state.statusUnknown')}</p>}

      {url !== undefined && (
        <ClientConfig
          t={t}
          url={url}
          mounted={readPath(value, ['http', 'mountOnWebServer']) === true}
          token={status?.token}
          tokenSource={status?.tokenSource}
          tokenFile={status?.tokenFile ?? tokenFile}
          status={status}
          statusRead={statusRead}
        />
      )}

      {url !== undefined && <StdioChannelConfig t={t} url={url} token={status?.token} />}

      {GROUPS.map((group) => (
        <div className="dshmcp_group" key={group.id}>
          <Group
            t={t}
            group={group}
            value={value}
            disabled={!writable}
            onWrite={(field, next) => {
              void write(field.path, next)
            }}
          />
          {group.id === 'endpoint' && (
            <section className="dshmcp_group">
              <h3 className="dshmcp_groupTitle">{t('group.auth.title')}</h3>
              <p className="dshmcp_groupDesc">{t('group.auth.description')}</p>
              <div className="dshmcp_rows">
                <TokenRow
                  t={t}
                  isSet={tokenIsSet}
                  disabled={!writable}
                  onWrite={(next) => {
                    void write(['auth', 'token'], next).then(() => refreshStatus())
                  }}
                  onClear={() => {
                    void clear(['auth', 'token']).then(() => refreshStatus())
                  }}
                />
              </div>
            </section>
          )}
          {group.id === 'agentTools' && (
            <AgentToolCatalog
              t={t}
              tools={status?.agentToolCatalog?.tools ?? []}
              agentsScanned={status?.agentToolCatalog?.agentsScanned ?? 0}
              includePluginTools={readPath(value, ['agentTools', 'includePluginTools']) === true}
              blacklist={readPath(value, ['agentTools', 'policy', 'blacklist']) === true}
              builtinAllow={Array.isArray(readPath(value, ['agentTools', 'allow'])) ? readPath(value, ['agentTools', 'allow']) as string[] : [...DEFAULT_AGENT_TOOLS.allow]}
              builtinDeny={Array.isArray(readPath(value, ['agentTools', 'deny'])) ? readPath(value, ['agentTools', 'deny']) as string[] : []}
              pluginAllow={Array.isArray(readPath(value, ['agentTools', 'pluginAllow'])) ? readPath(value, ['agentTools', 'pluginAllow']) as string[] : []}
              pluginDeny={Array.isArray(readPath(value, ['agentTools', 'pluginDeny'])) ? readPath(value, ['agentTools', 'pluginDeny']) as string[] : []}
              disabled={!writable}
              onManualWrite={(field, next) => {
                setWriteError(false)
                void store.mutate(
                  [{ op: 'set', path: field === 'allow' ? ['agentTools', 'allow'] : ['agentTools', 'deny'], value: next }],
                  snapshot.revision,
                ).catch(() => setWriteError(true))
              }}
              onBulkMode={(mode) => {
                const visibleTools = (status?.agentToolCatalog?.tools ?? [])
                  .filter((tool) => tool.source === 'builtin' || readPath(value, ['agentTools', 'includePluginTools']) === true)
                const builtinNames = new Set(visibleTools.filter((tool) => tool.source === 'builtin').map((tool) => tool.name))
                const pluginNames = new Set(visibleTools.filter((tool) => tool.source === 'plugin').map((tool) => tool.name))
                const currentBuiltinAllow = readPath(value, ['agentTools', 'allow'])
                const currentBuiltinDeny = readPath(value, ['agentTools', 'deny'])
                const currentPluginAllow = readPath(value, ['agentTools', 'pluginAllow'])
                const currentPluginDeny = readPath(value, ['agentTools', 'pluginDeny'])
                const builtinAllowed = Array.isArray(currentBuiltinAllow) ? currentBuiltinAllow as string[] : [...DEFAULT_AGENT_TOOLS.allow]
                const builtinDenied = Array.isArray(currentBuiltinDeny) ? currentBuiltinDeny as string[] : []
                const pluginAllowed = Array.isArray(currentPluginAllow) ? currentPluginAllow as string[] : []
                const pluginDenied = Array.isArray(currentPluginDeny) ? currentPluginDeny as string[] : []
                const nextBuiltinAllow = mode === 'recommended'
                  ? [...DEFAULT_AGENT_TOOLS.allow]
                  : mode === 'deny'
                    ? builtinAllowed.filter((name) => !builtinNames.has(name))
                    : [...new Set([...builtinAllowed, ...builtinNames])]
                const nextBuiltinDeny = mode === 'recommended'
                  ? []
                  : mode === 'deny'
                    ? [...new Set([...builtinDenied, ...builtinNames])]
                    : builtinDenied.filter((name) => !builtinNames.has(name))
                const nextPluginAllow = mode === 'recommended'
                  ? pluginAllowed
                  : mode === 'deny'
                    ? pluginAllowed.filter((name) => !pluginNames.has(name))
                    : [...new Set([...pluginAllowed, ...pluginNames])]
                const nextPluginDeny = mode === 'recommended'
                  ? pluginDenied
                  : mode === 'deny'
                    ? [...new Set([...pluginDenied, ...pluginNames])]
                    : pluginDenied.filter((name) => !pluginNames.has(name))
                setWriteError(false)
                void store.mutate([
                  { op: 'set', path: ['agentTools', 'allow'], value: nextBuiltinAllow },
                  { op: 'set', path: ['agentTools', 'deny'], value: nextBuiltinDeny },
                  { op: 'set', path: ['agentTools', 'pluginAllow'], value: nextPluginAllow },
                  { op: 'set', path: ['agentTools', 'pluginDeny'], value: nextPluginDeny },
                ], snapshot.revision).catch(() => setWriteError(true))
              }}
              onModeChange={(name, source, mode) => {
                const plugin = source === 'plugin'
                const allowPath = plugin ? ['agentTools', 'pluginAllow'] : ['agentTools', 'allow']
                const denyPath = plugin ? ['agentTools', 'pluginDeny'] : ['agentTools', 'deny']
                const currentAllow = readPath(value, allowPath)
                const currentDeny = readPath(value, denyPath)
                const allowed = Array.isArray(currentAllow) ? [...currentAllow as string[]] : (plugin ? [] : [...DEFAULT_AGENT_TOOLS.allow])
                const denied = Array.isArray(currentDeny) ? [...currentDeny as string[]] : []
                const nextAllowed = allowed.filter((entry) => entry !== name)
                const nextDenied = denied.filter((entry) => entry !== name)
                if (mode === 'allow') nextAllowed.push(name)
                if (mode === 'deny') nextDenied.push(name)
                if (mode === 'default' && !plugin && readPath(value, ['agentTools', 'policy', 'blacklist']) !== true && DEFAULT_AGENT_TOOLS.allow.includes(name)) nextAllowed.push(name)
                setWriteError(false)
                void store.mutate([
                  { op: 'set', path: allowPath, value: nextAllowed },
                  { op: 'set', path: denyPath, value: nextDenied },
                ], snapshot.revision).catch(() => setWriteError(true))
              }}
            />
          )}
          {group.id === 'skills' && (
            <SkillBlacklistCatalog
              t={t}
              skills={status?.skillCatalog?.skills ?? []}
              complete={status?.skillCatalog?.complete ?? false}
              error={status?.skillCatalog?.error}
              blocked={Array.isArray(readPath(value, ['skills', 'deny'])) ? readPath(value, ['skills', 'deny']) as string[] : []}
              disabled={!writable}
              onToggle={(name, blocked) => {
                const current = readPath(value, ['skills', 'deny'])
                const denied = Array.isArray(current) ? [...current as string[]] : []
                const next = denied.filter((entry) => entry !== name)
                if (blocked) next.push(name)
                setWriteError(false)
                void store.mutate([{ op: 'set', path: ['skills', 'deny'], value: next }], snapshot.revision).catch(() => setWriteError(true))
              }}
            />
          )}
        </div>
      ))}
    </div>
  )
}
