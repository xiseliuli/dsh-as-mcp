# Usage Accounting

[← Back to README](../../README.md) · English | [中文](usage-accounting.zh.md)

## Usage accounting

DSH has no "session ended" event, so there is no hook to subscribe to and no final callback to
wait for. Spend is reported where a caller can ask for it: on every `session_prompt` reply, and
on demand with `session_usage`.

**Every prompt reply carries it.** `turn.usage` is what that prompt consumed — every step of the
turn, one model call each, including tool round trips — and `session` is that session's running
total, with a per-model breakdown and, when a price plugin is installed, money:

```json
{
  "accepted": true,
  "turn": {
    "reply": "…", "toolCalls": [], "turn": 1, "turnEndReason": {"kind": "completed"},
    "timedOut": false, "aborted": false,
    "usage": {
      "turn": 1, "steps": 157,
      "uncachedInputTokens": 1032706, "cacheReadTokens": 21192320,
      "cacheWriteTokens": 0, "outputTokens": 86148, "totalTokens": 22311174
    }
  },
  "session": {
    "sessionId": "session-…",
    "usage": {
      "totals": {"uncachedInputTokens": 1032706, "cacheReadTokens": 21192320,
                 "cacheWriteTokens": 0, "outputTokens": 86148, "totalTokens": 22311174},
      "byModel": [{"provider": "opencode-go-xise", "model": "deepseek-v4.1-flash",
                   "samples": 157, "uncachedInputTokens": 1032706,
                   "cacheReadTokens": 21192320, "cacheWriteTokens": 0,
                   "outputTokens": 86148, "totalTokens": 22311174}],
      "turns": 1, "steps": 157, "samples": 157,
      "verifiedAgainstProjection": true
    },
    "cost": {
      "available": true, "source": "dsh-cost-meter", "estimate": true,
      "costUsd": 0.5384, "costEstimateUsd": 0.5384, "costCny": 3.5818, "costEur": 0.4819,
      "calls": 157
    }
  }
}
```

With `mode: "steer"` the turn was already running, so `turn.usage` covers the whole turn including
steps that ran before your message.

`turn.usage` is absent when the turn billed nothing (a cancelled turn with no step, a provider that
reported no usage). It is also absent when the usage read itself failed — that case is never silent:
the reply carries `usageUnavailable: true` and a `reason`, so a caller that bills against these
numbers can tell "the log was unreadable" from "nothing was spent", and can retry with
`session_usage`. With `wait: false` there is no turn to describe, but `session` is still returned
(and a failed read says so the same way). A wait that timed out — or one whose own snapshot was taken
while the turn was still open — flags the totals `partial: true`: that turn had not settled, so they can
still grow. It is why a queued message also reports `partial`: its turn has not run yet. A turn that was
cancelled and then *settled* reports final numbers, because nothing more will be billed for it.

**Or ask for it.** `session_usage` is the receipt to call after the last prompt. It reads the
durable session log rather than a live session, so it answers for a session that has gone idle,
left the live store, or was created by an earlier DSH run — as long as you know its id:

```json
{
  "generatedAt": "2026-11-02T08:00:00.000Z",
  "scope": "session",
  "sessions": [
    {
      "sessionId": "session-…",
      "cwd": "/Users/me/project",
      "origin": "self",
      "usage": {
        "totals": {"uncachedInputTokens": 1032706, "cacheReadTokens": 21192320,
                   "cacheWriteTokens": 0, "outputTokens": 86148,
                   "totalTokens": 22311174},
        "byModel": [{"provider": "opencode-go-xise", "model": "deepseek-v4.1-flash",
                     "samples": 157, "uncachedInputTokens": 1032706,
                     "cacheReadTokens": 21192320, "cacheWriteTokens": 0,
                     "outputTokens": 86148, "totalTokens": 22311174}],
        "turns": 1, "steps": 157, "samples": 157,
        "verifiedAgainstProjection": true
      },
      "cost": {"available": true, "source": "dsh-cost-meter", "estimate": true,
               "costUsd": 0.5384, "calls": 157}
    }
  ],
  "totals": {"uncachedInputTokens": 1032706, "cacheReadTokens": 21192320,
             "cacheWriteTokens": 0, "outputTokens": 86148, "totalTokens": 22311174,
             "turns": 1, "steps": 157, "samples": 157},
  "byModel": [{"provider": "opencode-go-xise", "model": "deepseek-v4.1-flash",
               "samples": 157, "uncachedInputTokens": 1032706,
               "cacheReadTokens": 21192320, "cacheWriteTokens": 0,
               "outputTokens": 86148, "totalTokens": 22311174}],
  "subagentsIncluded": false,
  "cost": {"available": true, "source": "dsh-cost-meter", "estimate": true,
           "costUsd": 0.5384},
  "notes": ["…"]
}
```

| Argument | Meaning |
| --- | --- |
| `sessionId` | Report this session, plus its subagent sessions by default. Omit it to total the sessions this endpoint created. |
| `all` | Without a `sessionId`: scan every session this DSH knows, most recently updated first. Ignored when `sessionId` is given. |
| `includeSubagents` | Fold subagent children in as their own rows. Default `true`. |
| `includeTurns` | Also return each row's per-turn breakdown. Default `false`. |
| `includeCost` | Read money from `dsh-cost-meter`. Default `true`; set `false` on a wide scan, where pricing costs one ledger read per row and a session list usually does not need money. |
| `limit` | Sessions to scan when no `sessionId` is given. Default 20, max 200. |

A read taken while the session's newest turn is still running marks that row `partial: true`; when
any included row is partial the report itself also carries `partial: true` and says so in `notes`,
because the totals are a snapshot that will grow. Do not finalize a bill from a partial report.

No `sessionId` means the sessions **this endpoint created in this DSH process**. Nothing in the
harness records that ownership, so after a restart pass the id; `all: true` instead walks every
session this DSH knows, and says so in `notes` when the limit cut it short.

**After a DSH restart, an id is still enough.** Verified live: a session created before a restart
stays readable, `session_usage { sessionId }` returns the same totals, and `session_prompt` on it
continues the conversation with cumulative usage spanning both processes. Only the
ownership-based defaults reset — unscoped `session_usage` reports nothing it did not create, and
says so in `notes`.

**The buckets are disjoint**, exactly as the provider reports them, and `totalTokens` is their
sum:

| Field | Meaning |
| --- | --- |
| `uncachedInputTokens` | Prompt tokens the provider did not serve from its cache. This is the provider's `inputTokens`, which is uncached by definition rather than a total input. |
| `cacheReadTokens` | Prompt tokens billed as cache reads. |
| `cacheWriteTokens` | Prompt tokens billed as cache writes (cache creation). |
| `outputTokens` | Generated tokens. `reasoningTokens` is a subset of this, never a fifth bucket, so it is not added anywhere. |
| `totalTokens` | The sum of the four — the number to bill against — computed from the buckets rather than trusted from a provider `totalTokens` field. |

**Exactness.** The totals are folded from the durable session log — the same
`assistant/message.data.usage` records, and the usage chunk inside a retried
`assistant/attempt`, that the harness's own `tokenUsage` projection is built from — so they are
provider-reported counts, not estimates. `verifiedAgainstProjection: true` means the harness's own
cumulative figure was present at the same cut and agreed bucket for bucket (it did, exactly, on a
1,146-event session). When it disagrees, `projectionTotals` carries the harness figure: the log
fold stays in `totals`, and the disagreement is reported rather than silently resolved.

Every provider attempt that was billed is counted, including a failed attempt that was later
retried — those tokens were charged. A corrected or repeated report for a call already counted
*replaces* its buckets instead of double counting it, and an identical re-report is a no-op.
`samples` is therefore the number of provider **calls** folded, not distinct steps: a retried call
adds one, a correction does not, and it can differ from `steps`. `byModel` lists only routes that
actually charged tokens, so a call that reported zero tokens appears in `samples` but in no route
row. `turns` and `steps` count how many turns and steps reported usage. `ignoredSamples` appears when a record could not be read (missing or
non-integer counts), because the totals then under-report what the provider charged and hiding that
would be worse; an aggregate report adds up the ignored counts across its rows and notes it.

**What is left out, and why.**

- **Compaction** is its own LLM call, and the harness records its usage on
  `compaction/summary.data.usage`. It is reported in an optional `compaction` block
  (`{totals, summaries, ignoredSummaries}`) and deliberately kept out of `usage.totals`,
  because the harness's own projection excludes it — folding it in would make these numbers
  disagree with the DSH UI's figure for the same session. Add it in yourself if you want the
  whole token bill.
- **The session title** is generated by an LLM call that leaves no usage record in the log at all
  (only `session/title-llm-request`, which names the route). No token fold can see it.
- **A forked session** inherits its parent's event prefix. That prefix was billed to the parent,
  so it is reported separately as `inherited`, and `totals` covers only the child's own turns.
- **Subagents** are billed to the same account, so `session_usage` folds children in as their own
  rows by default (`includeSubagents: false` excludes them), up to 50 per target, with
  `truncatedSubagents` when that cap stopped the walk. Children are identified by the harness's own
  `origin: "subagent"` mark: an ordinary **fork** of a session also records a parent link, and it is
  a full session of its own, so it is never folded in as a child. A prompt reply's `session` block
  does not include subagents: it is that session's own turns only, which is why the tool exists.
  One report is bounded at 100 rows (`truncatedRows`, and the money total is marked `partial` when
  it applies), and if the session listing itself is unavailable the report says subagents could not
  be enumerated rather than claiming there were none. A spawned subagent runs on the **parent
  session's route at spawn time** (verified live: a parent first answering on
  `deepseek-official/deepseek-flash`, switched to `deepseek-account/deepseek-flash` before spawning,
  produced a child billed on the switched route), so switching the parent's model before spawning
  steers what its agents spend.
- **An unreadable session** (pruned, corrupt) becomes a row with `error` instead of `usage`, is
  excluded from the totals, and is called out in `notes`, so one bad session does not fail the
  whole report.

**Money is separate, and optional.** `cost` exists only when the third-party
**`dsh-cost-meter`** plugin is installed: the harness has no price or currency service at all. It
is an **estimate** from that plugin's price catalog — which applies peak/off-peak windows and
matches an unrecognised route by model name — not an invoice, and it comes as two different USD
figures because they answer different questions:

- **`costUsd`** is the real money charged: cost-meter's `apiCost`. This is the field to sum across
  sessions, and it is `0` for a call a subscription or coding plan covered, because no per-token
  money left the account.
- **`costEstimateUsd`** is the list-price estimate: cost-meter's `cost`, computed from the catalog
  regardless of how the call was billed. It is what the same call would have cost at API rates, and
  it is the only figure that moves for a plan-covered session.

`costCny`/`costEur` are cost-meter's frozen FX copies of the estimate (its ledger is
USD-canonical), and `calls` is the number of LLM calls it booked (turns, compaction, and titling;
its per-session figure does not merge subagents, which is why each row is priced on its own).
Without the plugin the block is `available: false` with a readable `reason` ("no price source in
this DSH profile: …"), and the tokens are unaffected. Money covers every in-session LLM call while
the token totals exclude compaction and cannot see titling, so **tokens and money do not reconcile
exactly**: use `costUsd` for spend, `costEstimateUsd` for list-price value, and `totalTokens` for
volume — and do not derive one from another.

Both paths are gated by `tools.usage` (default `true`); see the configuration below. The toggle is
independent of `tools.session`, so with sessions off you can still ask for the usage of a session
id you already hold. Nothing is recorded differently either way: usage is folded from the session
log the endpoint already reads, so the toggle changes what is returned, never what exists.
