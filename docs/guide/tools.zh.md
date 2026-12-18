# 工具参考、工作树与服务端推送

[← 返回 README](../../README.zh.md) · [English](tools.md) | 中文

## 工具

返回数据的工具（`dsh_info`、`session_list`、`session_usage`、`session_messages`、`file_list`、
`workspace_list`）同时声明 output schema 并在文本块之外返回 `structuredContent`，支持结构化输出的客户端
可以直接读对象，不必从文本里解析 JSON。

| 工具 | 作用 |
| --- | --- |
| `dsh_info` | 端点、版本与运行时长、token 来源、已启用的工具组、可用的 harness 服务、用量/费用是否可用、可接受的 provider/agent preset/sandbox 模式 `catalog`、`toolAvailability`（通过全部规则的 `availableTools`，可与 `tools/list` 对照；以及本部署无法服务的工具及原因），以及 `notes` 里的推送 feed URI；`probeSearch` 可验证搜索是否真的可用。 |
| `workspace_create` | 把一个目录注册成 DSH 工作区（目录不存在时先创建；传 `createDirectory: false` 则要求它已存在）。 |
| `workspace_list` | 列出所有工作区：id、路径、标题、目录是否还在，以及**挂在该注册下**的会话 `sessionIds`（按分组成员的手动顺序；用 `workspaceId` 创建的，或之后用 `session_move` 挂上的；仅在该目录里跑过的不算）——这不是"cwd 恰好是该目录"的会话数，后者由 `session_list { cwd }` 回答。 |
| `workspace_delete` | 注销一个工作区（文件与会话历史不受影响）；幂等。 |
| `workspace_rename` | 重命名一个工作区注册项——DSH 侧边栏显示的那个标签，与界面里的重命名动作写的是同一处。目录、会话与分组关系都不变，因此这是让调用方创建的工作区在人类眼里可辨识的安全方式。空 `title` 会被拒绝，与界面一致。 |
| `session_move` | 把已有会话挂到某个工作区分组，或再摘除——即侧边栏里跨分组拖拽的动作。会话的日志与工作目录都不变，只有分组关系改变，`workspace_list`/`session_list` 会反映新的分组。`action` 默认 `attach`；`detach` 让会话回到不属于任何分组的状态（`cwd`-only 会话本来就在那里）。 |
| `session_reorder` | 把会话移动到其工作区手动顺序中的某个位置——即侧边栏的拖拽排序动作，也是 DSH 界面在「手动」视图下保存的顺序。`beforeSessionId` 是会话应排在其前面的那一行；省略则移到分组末尾。会话必须已在该工作区的手动序列中。 |
| `session_create` | 新建一个绑定到工作区（或裸目录）的 DSH agent 会话，可同时给它一个独立的 Git 检出。不指定模型时沿用本 DSH 实例的默认路由（`provider` 与 `model` 必须成对出现——只给一半会在会话创建之前被拒绝；给了不可路由的一对仍会创建会话，但会在 `modelSelectionError` 里说明）。传 `worktree: true`（或 `{ name, from }`）会在会话建成后从工作区创建 Git 分支与检出，并把它设为该会话的实时工作目录：带 `workspaceId` 创建的会话保持所在工作区分组（持久目录仍是工作区），只用 cwd 创建的会话则不在任何分组里。回复带 `worktree` 记录和新的 `workingDirectory`；worktree 创建失败不会回滚会话——它仍能在工作区使用，回复用 `worktreeError` 说明原因（可再用 `worktree_create` 重试）；profile 没有 worktrees 服务时，整个调用在创建会话之前就被拒绝。 |
| `worktree_create` | 从会话当前的检出创建 Git 分支与检出，并把它设为该会话的工作目录——即 DSH 界面「New worktree」选项对新会话做的事，但用于已存在的会话（会话有正在跑的 turn 时拒绝；同一会话上的并发 worktree 调用会被串行化）。`name` 是新分支名，也是源检出 `.agents/worktrees/` 下的目录名；`from` 是本地 commit、分支或 tag（默认取检出的 `HEAD`）；未提交的文件留在源检出里，分支或检出名已存在则失败。回复带 `path`、`branch`、`baseCommit`、`repositoryRoot` 与 `from`——保存它，`worktree_restore` 要用。需要 worktrees 服务。 |
| `worktree_restore` | 当 worktree 目录被会话之外的操作删除后，按记录在 `path` 的位置重新检出：`branch` 还在就检出该分支，否则在 `baseCommit` 上重建，仓库根用记录的 `repositoryRoot`。会话当前的工作目录不变；随目录一起丢掉的未提交修改无法恢复。传入 `worktree_create`（或 `session_status.worktree`）返回的那条记录。需要 worktrees 服务。 |
| `session_fork` | 把一个会话（存活的，或从磁盘恢复的）分叉成继承其事件前缀的子会话（可用 `atSeq` 指定事件位置，或用 `atTurn` 指定轮次边界；不指定时 harness 取最近一个完整轮次）。从该点继续只需一轮，不用重放历史；`session_usage` 会单独报出继承前缀的用量。 |
| `session_set_model` | 切换后续轮次使用的 provider 路由与模型：先用便宜模型、难任务时升级、或某路由不可用时回退；`reasoningEffort` 可为同一路由提高思考预算。回复里的按模型用量会显示每条路由各花了多少。 |
| `session_rename` | 给会话设置显式的用户标题，让外部 harness 为任务起的名字在 DSH 界面里保持不变（同时停止自动生成标题）。若该会话正被另一个 DSH 进程持有写句柄，harness 会拒绝并在错误里说明。 |
| `session_search` | 对会话**消息内容**做搜索（FTS 词/短语），每条命中返回 `sessionId`、一段 snippet，以及（会话列表可读时）该匹配的 `cwd`/`updatedAt`/`running`，subagent 会话还带 `parentSessionId`/`origin`；harness 单次上限 20 条并给 `hasMore`。匹配的是词/短语（不是任意子串），多个词须同时命中。**需要开启**：随包组合把 `session-query` 配成 `openAt: "never"`，此时该工具会说明如何启用索引，而不是假装搜索过。 |
| `session_list` | 存活会话摘要，按最近更新排序；`includeTitle` 附加每个会话的最新标题（每会话一次日志读取），`includeWorktree` 附加每行的实时 `workingDirectory` 与 forge 面板的 `worktree` 记录（每会话一次 projection 读取——同一工作区的多个会话各在自己的检出里工作时，靠它区分）；`cwd`/`running` 会在 limit 生效前过滤。每行还带 `archived` 与 `pinned`，读自 DSH 侧边栏归档/置顶动作写入的同一组 registry 集合。subagent 会话会带 `parentSessionId` 与 `origin: "subagent"`；`origin`（`root`/`subagent`）在 limit 之前过滤，因此扁平列表可当树视图用。回复带 `total`（截断前匹配数）以及 limit 有隐藏时的 `truncated`。 |
| `session_status` | 单个会话的实时状态，供 `session_prompt { wait: false }` 这类"先启动、后观察"的用法：`running`、当前 `turn`/`step`、最新事件（`lastEventSeq`/`lastEventAt`）、`idleMs`（日志安静了多久）、`stalled`（在运行但已静默一分钟——是症状，不是结论）、最后一场轮次的结束方式（`lastTurn.reason`），以及异常结束时的 `failure`。profile 能读 session projection 时还会报 `workingDirectory`（会话当前实际工作的目录——进入 worktree 后就是那个检出）和 `worktree`（forge 面板为它创建的 worktree 记录）；两者任一变化都算 `waitMs` 眼中的一次变化，因此挂着等的调用会在会话进入 worktree 时立即返回，而不是睡到上限。`waitMs` 会把调用挂起到"状态发生变化"或超时（上限 60 秒），上游因此可以每次变化报一次，而不必猜轮询间隔。只读。 |
| `session_prompt` | 给 DSH 会话下发一个任务；默认等待本轮结束，返回回复、agent 调过的工具调用，以及本轮的 token 用量和该会话的累计量。`toolCalls` 控制每次调用的回显量：`summary`（默认）只给名称/id/参数字节数，`full` 附带参数（受 `maxArgumentChars` 限制），`none` 只留计数。可用 `images` 附带截图（png/jpeg/webp/gif，最多 4 张；harness 会真正解码，因此只有文件头、能被 `file_read_image` 嗅探识别的文件会被判为 malformed）。带 `idempotencyKey` 时可安全重试：重复调用会返回已有轮次，而不是把任务再发一遍；若重试带 `wait: true`，它会**等待**那一轮结束——这正是"先用 `wait: false` 排队、之后再来等它的结果"的做法。客户端带 `progressToken` 时，等待期间最多每秒一次 `notifications/progress`。`maxReplyChars` 可选地限制 agent 最终回复长度（被截断时带 `replyTruncated` 和原始 `replyChars`），`turn.models` 列出实际作答的 `provider/model`。客户端对该调用发出 `notifications/cancelled` 时，会中止对应轮次，等待以 `turn.aborted: true` 收尾——这条通知由端点自己路由，因为所用 SDK 版本只确认、不处理它。用量快照只有在轮次仍在运行时才带 `partial: true`；取消后已结算的轮次给出的是最终数字。 **同一连接**在轮次运行中再次 prompt 会排在其后（本端点对每个会话一次只跑一个轮次），而不是进入 harness 收件箱；要让消息真正排在运行中的轮次后面，需要第二个 MCP 客户端，或用 `mode: "steer"` 把它并入当前轮次。 |
| `session_messages` | 读取会话的用户/助手对话记录；`sinceSeq`/`role` 让它成为增量轮询，`maxCharsPerMessage` 限制每条消息长度（被截断的消息带 `truncated` 与原始 `chars`），每条消息还带队列操作要用的 `id`（用户消息另带 `requestId`，即 `idempotencyKey` 派生出的准入 id），`includeToolCalls` 会把每条助手消息里的工具调用（名称、call id、参数 JSON 长度，以及工具答完后结果的长度与是否出错）折叠进记录，`includeToolResults` 则把每个工具结果作为独立的 `role: "tool"` 行（callId、文本、error）加入，让一次读取覆盖完整时间线（传 `"errors"` 只保留失败的结果）；助手行与工具行还带 `turn`/`step`，用 `turn: N` 或 `fromTurn`/`toTurn` 可把读取收窄到某一轮或某个阶段，`beforeSeq` 可向前翻页：传入你手上最老的 seq，返回更早窗口的尾部，因此长于窗口的完整记录也能读完。回复带 `total`（过滤器匹配到的消息数）以及在 limit 窗口隐藏了更早消息时的 `truncated`。 |
| `session_queue` | 只传 `sessionId` 时列出**待执行队列**（排队消息还没有对话事件，所以 `session_messages` 看不到它）；带 `messageId` + `action` 时修改其中一条：`remove`（不再执行）、`edit`（替换文本，消息 id 保持不变，无需重新列队）、`steer`（插入正在运行的轮次——它会作为用户消息出现在对话记录里，该轮次会据此行动）。`session_cancel` 停的是当前轮次，这个工具改的是它后面排队的活。 |
| `session_tool_result` | 读取某次工具调用的结果，可用 `callId`（来自 `session_messages { includeToolCalls: true }`）或 `toolName`（该工具最近一次已完成的调用）定位：返回文本、原始长度、harness 是否标记为错误；`maxChars` 截断，`from: "end"` 保留尾部（堆栈与错误通常在末尾）。调试失败的工具而不必重读整段记录。 |
| `session_cancel` | 让 agent 停下当前这一轮。 |
| `session_archive` | 归档一个会话——与 DSH 侧边栏的归档动作写入同一个 registry 全局归档集。归档后会话从界面分组中消失、后续轮次被拒绝，但日志仍保留，可用 `session_unarchive` 恢复。会话还有正在运行的工作时，除非传 `stopActivity: true` 否则拒绝归档；那个开关同时也要求停掉这些工作，因此必须由调用方显式请求。不删除任何东西。 |
| `session_unarchive` | 把归档的会话放回它在 DSH 界面里记录的位置。幂等：对未归档的 id 不算错误；日志从未被动过，因此会话重新可见、可继续 prompt。 |
| `session_pin` | 把会话置顶到 DSH 界面的会话列表（与侧边栏置顶写入同一个 pin 集合）。会话必须存在且未归档；置顶幂等。 |
| `session_unpin` | 把会话从 DSH 界面的 pin 集合里移除。幂等：对未置顶的 id 不算错误。 |
| `session_command_list` | 列出该会话 agent 能运行的斜杠命令——每条带一句描述、可选的 `input` 提示与 `permitted` 标记——因此调用方能看到某个命令存在、而本端点故意不运行它（放行集是 `/compact`、`/plan`、`/goal`、`/export`；`/permission` 与 `/feedback` 刻意拒绝）。命令**不消耗模型轮次**（直接调用 handler），所以这是压缩长会话、导出日志、进入 plan 模式或设置目标最便宜的办法——与人在 DSH 输入框里敲命令完全一致。只读；用 `session_command` 运行其中一条。 |
| `session_command` | 对会话的 agent 执行一条斜杠命令，不花模型轮次，就像人真的在 DSH 输入框里敲了它：`command` 可带可不带前导斜杠，参数写在同一字符串里（`"compact"`、`"/export"`、`"/goal <objective>"`、`"/plan off"`）。执行走 harness 自己的命令注册表，因此与真人敲同一行的执行完全一致，会话日志也会记录；回复带 harness 的 `commandId`、`ok`（handler 自己报告错误结果时为 `false`）、handler 的 `text`，以及它报告时记录的 `sourceEventSeq`。只放行用户面命令（`/compact`、`/plan`、`/goal`、`/export`）；`/permission`（会改变会话的 permission preset）与 `/feedback`（会写入你自己的评审记录）在任何 handler 运行之前就被拒绝，因此被拒调用**不会向会话日志写入任何东西**；本 profile 未注册的命令名会被拒绝并列出放行集。注册表没有接收的名字或参数返回错误并说明什么都没写进日志。先调 `session_command_list` 看该 agent 接受的确切名字与输入提示。 |
| `session_goal` | 读取或修改会话的持久目标（durable goal）——即 harness 的轮次驱动会在多轮之间持续推进的长期目标，调用方因此可以委派多小时的任务，而不必一直挂着一轮。`action` 取 `get`（返回 `goal` 或 `null`），或 `create`（需要 `objective`）、`edit`（需要 `objective` 和/或 `maxGoalRounds`）、`pause`、`resume`、`complete`、`clear` 之一；除 `create` 外的动作都作用于当前存在的目标，其 ref 来自一次读取而不是调用方。传 `expectedRevision`（来自之前的读取）可拒绝"目标已在脚下被改过"的修改——相当于 DSH 界面的冲突处理。目标报出 `id`、`revision`、`objective`、`phase`（`active`/`paused`/`blocked`/`complete`）、`activation`（`armed`/`disarmed`）、`maxGoalRounds`、`roundsStarted`、被阻塞时的 `blockedReason` 与 `createdAt`/`updatedAt`；`clear` 返回 `goal: null`（并带 `cleared: true`），`complete` 返回已完成的目标。 |
| `agent_list` | 本 DSH 实例当前持有的所有 live agent——每个在内存里有 agent 的会话一行——含 `sessionId`、它报告的 `status`（`idle`/`running`）以及是否为 `root`（不是由别的 agent 派生）。这回答的是 `session_list` 回答不了的「DSH 现在在干什么」：后者看磁盘上的所有会话，前者只看活着的 agent。`session.scope` 为 `"owned"` 时只报本端点创建或 fork 的会话。只读。 |
| `subagent_tree` | 某个会话派生的会话，即 DSH Subagent 面板渲染的树：每个子项的 `id`、`createdAt`、`mode`（one-shot/external/continuable/unknown）以及有的话 `label`。带 `includeDescendants` 时还会返回整棵子树，每行带 `parentId` 与 `depth`；读不出来的子项带 `reason`（`corrupt`/`unsupported`/`unavailable`）出现而不是被丢掉。只读；`session.scope` 作用于父会话。 |
| `skill_list` | DSH agent 可加载的指令库（harness 报告的形态）：每个技能的 `name`、`description`、`whenToUse`、`provider`、`source`（project/user/runtime/bundled）、模型/用户可调用性，以及它是文件时的 `path`。`cwd` 选择 project 作用域的 provider，因此同一实例可在不同 checkout 提供不同技能；`sessionId` 通过该会话的 agent preset 读取（shipped preset 自带的 bundled 技能就在这里，只读 host 目录会少看到）；`complete: false` 表示还有 provider 在加载、列表不完整。只读。`session.scope` 为 `"owned"` 时拒绝，因为该目录属于实例而不属于某个会话。 |
| `skill_read` | 读取单个技能的完整定义（含指令正文）——与 DSH agent 加载的是同一份文本，调用方因此可以遵循用户自己的项目约定而不是另起一套。给出 `skill_list` 里的精确 `name`；`sessionId` 通过该会话的 preset 读取，`cwd` 选择 project 作用域。正文由 `maxChars` 限制（默认 32 KiB，最大 128 KiB），被截断时标 `textTruncated`。只读。`session.scope` 为 `"owned"` 时拒绝。 |
| `approval_list` | 当前阻塞着某一轮的审批请求，最旧在前——要回答的 `approvalId`、发起它的 `sessionId`/`toolName`、harness 的 `reason`（有本地化 `displayReason` 时一并给出）、`createdAt`，以及到点将被答为 `rejected` 的 `expiresAt`。仅当 `approval.policy` 为 `"human"` 时有内容；正是该设置把本端点创建的会话的审批路由给已连接客户端而不是自行决定。`includeSettled` 还会返回最近的决定及作答方（`tool`、`elicitation`、`timeout`、`cancelled`），便于审计。同一队列也以 `dsh://approvals` 资源发布，客户端可订阅以便在需要作答时收到通知。只读。 |
| `approval_decide` | 像人点「允许/拒绝」一样回答一个待决审批：`decision: "allow"` 放行本次，`"reject"` 拒绝，可选 `reason` 随结算一并记录。已不在待决状态的 id（超时、轮次取消、或另一个客户端已答）返回 `decided: false` 并说明原因，而不是报错——竞态不算失败。需要 `approval.policy: "human"`。 |
| `schedule_create` | 创建一个 **Host 级** 定时任务：harness 会在每次触发时把指令投递到某个会话，无论本端点或任何客户端是否在线。时必须且只能给出一种形式——`rrule`（一行 `DTSTART` 加一行 `RRULE`，即 DSH「自动化」页面写出的 RFC 5545 子集，例如 `"DTSTART;TZID=Asia/Singapore:20260901T080000\nRRULE:FREQ=DAILY;COUNT=3"`）、`afterSeconds`（从现在起 N 秒后执行一次）、或 `everySeconds`（固定间隔）。`target` 决定投递落点：`"session"` 更新一个已有会话（需要 `sessionId`）、`"new_once"` 首次投递时新建一个会话并复用、`"new"` 每次投递都新建会话；后两种可带 `cwd` 与 `agentPreset`。给了 `sessionId` 时默认 `"session"`，否则默认 `"new"`。返回存下的任务，含生成的 id、`scheduledAt`、`status` 与具体时间形态字段。任务属于 Host 记录而不是会话记录，因此当 `session.scope` 为 `"owned"` 时整个 schedule 面会被拒绝。 |
| `schedule_list` | Host 定时任务的一页，活动任务按下次触发时间在前，暂停/已结束的在后。`active: true` 只留活动任务，`false` 只留暂停与已结束的；不传则返回全部。`limit` 为 1–200（默认 20），`offset` 用于跳过。每行含任务 `id`、`title`、`prompt`、时间形态字段、`scheduledAt`、`status`、`target`，以及触发过之后的最近一次投递。列出的是任何会话创建的任务；`session.scope` 为 `"owned"` 时拒绝。 |
| `schedule_view` | 按 `scheduleId` 读一个 Host 定时任务，字段与 `schedule_list` 相同并附投递目标细节。已不存在的 id 返回 `{ "found": false, "id": ... }` 而不是报错，清理循环因此保持幂等。`session.scope` 为 `"owned"` 时拒绝。 |
| `schedule_edit` | 修改或删除一个 Host 定时任务。`action: "update"` 至少需要一项改动：`title`、`prompt`、某种时间形态（`rrule`、`afterSeconds` 或 `everySeconds`）、`target`（`"session"` 需 `sessionId`，`"new"`/`"new_once"` 可带 `cwd`/`agentPreset`），或 `active`——`false` 暂停，`true` 恢复，旧规则已耗尽时恢复可能需要新的时间形态。`action: "delete"` 删除任务及其保存的投递记录，且不接受任何改动字段。`expectedUpdatedAt` 是丢失更新的守卫：若任务在该次读取后变过，调用返回 `conflict: true` 且不做任何修改。结果是数据而不是错误：`{ updated: true, task }`、`{ deleted: true }`、`{ found: false }` 或 `{ conflict: true }`。`session.scope` 为 `"owned"` 时拒绝。 |
| `forge_changes` | 某会话绑定的变更请求（pull request），即 DSH forge 面板看到的内容：每个绑定的 `url` 与 `origin`、forge 解析成功时的仓库与 `number`，以及缓存的快照——`title`、`state`、`draft`、`author`、`headBranch`/`baseBranch`、`additions`/`deletions`、`mergeability`、`mergeReady`、`mergeMethods`、`reviewDecision`、`checksRollup` 与 `checks` 明细、`unresolvedThreads`、`updatedAt`。快照读不出来的绑定仍会列出，并带 `failure`（例如 `unauthenticated`），因为面板也是这么显示的。`includeChecks` 会向 forge 刷新每个请求的 checks（每个请求一次调用，需要 forge 登录；刷新失败则保留缓存快照并标 `checksStale`），`includeDiff` 增加变更文件列表（由 `maxFiles` 限制）。只读——不提交、不标 ready、不合并。需要 forge bundle 且 harness 当前持有该会话的 live 句柄。 |
| `forge_local_diff` | 某会话的本地 Git diff（forge 面板所显示的那份），让调用方看到 agent 实际改了什么。`scope` 选择面板视图：`uncommitted`（默认，所有未提交改动）、`branch`（会话分支相对基线）、`staged` 或 `unstaged`。不传 `path` 时返回文件清单——`path`、`previousPath`、`status`、增删行数、`hunks` 数量以及 `binary`/`oversized`/`untracked` 标记——由 `maxFiles` 限制并用 `omitted` 说明省略了多少；传 `path` 时返回该文件的 unified patch 文本，由 `maxChars` 限制（默认 16 KiB，最大 64 KiB），被截断时标 `textTruncated`。只读；需要 forge bundle 与 live 会话。 |
| `forge_branches` | 某会话 checkout 里的分支列表与当前分支 `current`——即 forge 面板分支选择器提供的那份列表，也是 `worktree_create` 的 `from` 可接受的基础版本。只读；需要 forge bundle 与 live 会话。 |
| `session_usage` | 按会话统计 token 用量（默认含其 subagent）：精确的四桶计数、按模型拆分、可选的按轮拆分，装了价格插件时还有钱。传 `sessionIds` 可一次结算多个已知会话，传 `cwd` 可汇总某个工作目录里跑过的所有会话。 |
| `file_read` | 经 DSH 文件系统服务读 UTF-8 文件。受字节上限约束；`offset`/`nextOffset` 可翻页读取更大的文件（两者都是**字节**偏移，因此 EOF 处或之后的偏移是空的完整读取），`maxBytes` 用更小的窗口降低单次开销；`sha256: true` 返回整个文件的哈希，作为后续写入/编辑的比较并交换值。 |
| `file_read_image` | 读取图片（png/jpeg/gif/webp/bmp，按字节嗅探）并以 MCP image block 返回，让你直接看截图或图表而不是靠猜。上限 8 MiB。 |
| `file_write` | 经 DSH 文件系统服务创建或覆盖文件。默认会创建缺失的父目录（`createDirectories: false` 则要求父目录已存在）；`expectedSha256` 让写入变成比较并交换：文件在读到哈希后变过就会被拒绝。 |
| `file_edit` | 在一个文件里替换字面文本（`oldText` → `newText`）：精确匹配，除非 `replaceAll` 否则要求唯一，歧义匹配不写入，`expectedSha256` 在文件读后变过时拒绝编辑。不再需要"整读 + 整写"。 |
| `file_list` | 经 DSH 文件系统服务列目录；`recursive` 递归遍历子目录（受 `maxDepth` 与条目上限约束并带 `truncated`），每个条目给相对 `path`；`sha256: true` 为每个文件算哈希以便批量变更检测。 |
| `file_delete` | 经文件系统 seam 删除单个文件，`file_read`/`file_write` 的路径规则与沙箱同样生效。仅限文件：目录会被拒绝，因为递归删除是另一种操作，应放进 `shell_run` 里让确切命令出现在会话日志中。`expectedSha256` 使其成为比较并交换（值来自 `file_read { sha256: true }`），并要求文件可读且不超过 `limits.maxReadBytes`——文件过大无法校验时错误会说明。路径不存在是错误而不是无操作。 |
| `file_move` | 在文件系统 seam 内移动或重命名单个文件：`source` 与 `destination` 各自可以是绝对路径或相对 `cwd`。seam 先写目标再删源，回复分别报告两个阶段：`operation`（`create`/`update`）与 `sourceDeleted`——删除失败时 `sourceFailure` 给出原因，而不是假装移动是原子的。目标已存在时默认拒绝，`overwrite: true` 则以目标当前版本作为守卫。仅限文件；目录树请用 `shell_run` 执行确切的 `mv`。 |
| `shell_run` | 经 DSH shell 服务执行一条命令并等待它结束。 |
| `shell_start` | 后台启动一条命令（构建、测试、开发服务器）并返回 job id；可选看门狗。最多保留 16 个任务：满了会先淘汰已结束的旧任务，但第 17 个**正在运行**的任务会被拒绝，而不会悄悄停掉别人的进程。 |
| `shell_output` | 增量读取后台任务的输出（不重复返回已读部分）；`truncated` 表示有字节未送达，`lossy` 表示 shell 服务自身丢弃了字节（此时 spill 路径指向完整流）。 |
| `shell_kill` | 结束一个后台任务（`jobId`），最多等待 `waitMs` 让它收尾；幂等。 |
| `shell_list` | 列出后台任务；`running` 只筛存活或已结束的。 |
| `dsh_tool_list` | 本端点允许调用的 agent 工具，附 DSH 自己 agent 所见的结构。 |
| `dsh_tool_call` | 直接运行其中之一，走与 agent 完全相同的管线。`maxResultChars` 限制返回量，避免大结果淹没调用方。 |

典型的编码流程：

```
workspace_create { path: "/Users/me/project" }
  -> session_create { workspaceId: "..." }
  -> session_prompt { sessionId: "...", prompt: "给 CLI 加一个 --verbose 开关，并补一个测试。" }
```

`session_prompt` 是让 DSH **替你干活**的入口：DSH agent 自己规划、改文件、调它自己的工具，
还能派生子 agent。`file_*` 和 `shell_run` 用在你想自己动手、不想经过 agent 的场合。

`dsh_tool_call` 是第三种选择：直接运行 DSH **自己**的某个工具，不必先花一轮模型去决定要调用它。
先调 `dsh_tool_list`——它报告的正是被允许的集合，没报告的名字一律拒绝。两者都**必须**传
`sessionId`：该会话的 agent **就是**策略本身，是它让 harness 施加沙箱、跑 guard、并把调用归档到
某份会话记录里。

这里刻意没有"不带会话"的形式。DSH 把工具注册进**注册它的那个 context 的作用域**，而每个工具包都
装在 agent preset 内，所以全局层本来就是空的——不带作用域的列举确实返回零个工具，不带作用域的调用
会答 `unknown tool`。因此不带会话的 `dsh_tool_list` 会**直接报错**，而不是返回一个空工具箱（那会被
读成"什么都不允许"）。要走不涉及 agent 的路径，请用 `file_read`／`file_write`／`file_edit`／`file_list`／
`shell_run`，它们直接解析部署策略，不需要会话。

允许集是**白名单**，而且刻意很窄。不在名单里的一律**拒绝且不出现在 `dsh_tool_list` 中**。要紧的几项遗漏：

- **`run_code`** 是 DSH 的程序化工具调用入口：一次调用即可运行一个能按名字调用**任意其他工具**的程序。
  放它进来等于让整份名单失效。
- **`cordis_run`、`cordis_define` 等**会执行任意插件代码。现成的 bundle 都没挂它们，所以一份照今天
  profile 写的黑名单，恰恰会在挂上它们的那个 profile 里失明——这正是这里用白名单的原因。
- **`ask_user_question` 与 `present`** 会直接触达键盘前的人。
- **`workflow`、`ralph`、`send_message`、`spawn_teammate`、`schedule_create`** 会启动比本次调用活得更久的
  工作；**`create_goal`、`update_goal`** 会维持无人值守的持续执行。
- **`create_worktree`**（DSH 0.2.2+）会改变调用方会话的工作目录。同一个操作以一等工具 `worktree_create`
  暴露：它把操作限定在本端点有权寻址的会话上，并报出保留的分支与检出；把面向模型的这个工具放进白名单，
  会让 agent 移动它碰巧所在的任意会话，而且把记录藏起来。

运维方可以通过 `agentTools.allow` 有意放宽，或用 `agentTools.deny` 从默认集合里减去。

### 会话编排

有些活不是一次 prompt 能装下的。压缩长会话、导出日志、进入 plan 模式、设置目标，都是人在 DSH 输入框里
敲一条斜杠命令就能完成的用户面动作；持久目标还会把"一次请求"变成 harness 的轮次驱动会跨轮持续推进的
目标。这两条路本身都不消耗模型轮次。预期流程：

```
session_command_list { sessionId }                                    # 该 agent 接受什么；permitted 标出放行集
  -> session_command { sessionId, command: "/compact" }               # 运行一条；不花模型轮次
  -> session_goal { sessionId, action: "create", objective: "完成迁移", maxGoalRounds: 20 }
  -> session_goal { sessionId, action: "get" }                        # 轮询 phase/revision……
     或订阅 dsh://session/<id>/projections                               # ……或等它在变化时通知你
  -> session_goal { sessionId, action: "pause", expectedRevision: 3 } # 之后 resume / complete / clear
```

`session_command_list` 报出每条命令的 `permitted` 标记而不是把被拒命令藏起来，调用方因此能看到该 profile
上确实有 `/permission` 与 `/feedback`、而本端点故意不运行它们：`/permission` 会改变会话的权限 preset，
`/feedback` 会写入用户自己的评审记录；两者都到不了 handler，也不会向会话日志写入任何东西。
`session_status` 报的是会话的轮次与日志状态，不含目标本身；目标的 phase 与 revision 来自
`session_goal { action: "get" }`，而 `dsh://session/<id>/projections` feed（其中含 `goal`）会在目标变化时
发布，因此跟进一个目标是轮询或订阅，而不是每轮都发 prompt。不带 `expectedRevision` 的修改作用于当时存在
的目标；若可能有两个监督者竞争，请传回读取时拿到的 revision。

### 定时自动化

定时任务是本插件里唯一比进程活得更久的面：harness 负责存储并在每次触发时投递 prompt，因此即使没有
任何 MCP 客户端在线也照常工作。任务是 **Host** 记录而不是会话记录——`schedule_list` 列出任何会话创建的
任务，`target` 决定投递是更新同一个会话、首次投递时新建一个会话再复用、还是每次新建一个会话：

```
schedule_create { title: "每日依赖检查", prompt: "跑一遍依赖审计并汇报",
                  rrule: "DTSTART;TZID=Asia/Singapore:20260901T080000\nRRULE:FREQ=DAILY",
                  target: "new_once", cwd: "/repo" }
schedule_create { title: "十分钟后看构建", prompt: "看看构建是否变绿",
                  afterSeconds: 600, target: "session", sessionId }
  -> schedule_list { active: true }                       # id、下次触发、状态
  -> schedule_edit { scheduleId, action: "update", active: false }   # 暂停
  -> schedule_edit { scheduleId, action: "update", title: "..." , everySeconds: 3600 }
  -> schedule_edit { scheduleId, action: "delete" }       # 连任务与投递记录一起删除
```

因为 Host 记录没有所属会话，`session.scope` 为 `"owned"` 时整个面色会被**拒绝**：这种记录上无法表达
归属过滤，而任务的投递目标可以指向实例上的任意会话。拒绝信息会说明原因并指向 `scope: "all"`。
`expectedUpdatedAt` 携带 harness 自己的 revision，因此过期编辑返回 `conflict: true` 且不做修改，而不是
覆盖用户刚在「自动化」页面里改过的东西。

## 工作树

一个会话可以在一份自己的、来自同一仓库的 Git 检出里工作。这正是 DSH 界面「New worktree」选项做的事：
从某个 revision 新建分支，检出到源检出的 `.agents/worktrees/` 下，并把它设为会话的实时工作目录。
同一工作区组里的多个会话因此可以各自隔离地干活。

保持侧边栏分组的是创建顺序：`session_create { worktree: true }` 会**先**把会话建在调用方指定的工作区
（或裸目录）上，再从那份检出创建 worktree。会话的持久目录始终是工作区，所以带 `workspaceId` 创建的
会话在 DSH 界面里仍属于同一个工作区分组；只用裸 `cwd` 创建的会话本来就不在任何组里，也不会因为进入
worktree 而进组。它的工具、命令和 prompt 则在 worktree 里运行。对已存在的会话，
`worktree_create { sessionId, name?, from? }` 做同样的移动；会话有正在运行的 turn 时拒绝（同一会话上的
并发调用会被串行化）。

典型流程：

```
session_create { workspaceId: "...", worktree: true }
  -> session_prompt { sessionId: "...", prompt: "在这个检出里实现功能；别动 main。" }
  -> session_status { sessionId: "..." }          # workingDirectory 已是新检出
```

`session_create`（以及 `worktree_create`）的回复带着 `worktree_restore` 需要的记录：`path`、`branch`、
`baseCommit`、`repositoryRoot`（外加 `from` revision，来自 `HEAD` 时为 `null`）。保存它：如果检出目录被
会话之外的操作用删掉，`worktree_restore` 会把那个分支重新检出——分支也被删了就在 `baseCommit` 上重建
——并且不改会话当前的工作目录。随目录一起丢掉的未提交修改无法恢复。

有两条限制需要讲清楚。**这些工具需要 worktrees 服务**，它由 DSH Desktop/Web 里的 forge bundle 提供；
`dsh_info.harnessServices.worktrees` 报出它，`toolAvailability` 会点名当前 profile 服务不了的工具。没有该服务时，`session_create { worktree }` 在创建会话之前就被拒绝，端点其余部分不变。**worktree 不是
commit**：它是一个分支加一份检出，未提交的文件留在源检出、不会被复制，分支或检出名已存在时直接失败而
不是复用。

profile 能读 session projection 时，`session_status` 会报 `workingDirectory` 与 forge 面板的 `worktree`
记录，`session_list { includeWorktree: true }` 把同样的两个字段折进每一行。完整的宿主侧契约——服务签名、
分组证明、失败矩阵与推荐操作顺序——见 `docs/WORKTREE-INTEGRATION-CONTRACT.md`；本次发布背后的能力审计是
`docs/NEW-CAPABILITIES-0.2.2.md`。

## 服务端推送与两种传输

MCP 服务无法主动调用客户端，所以「有什么变了」只能以资源通知的形式送出去。本端点把同一套变更 feed 发布到
两种标准的推送通道上，而且每条通知都**不携带负载**：它只点名一个合成资源，客户端再去读那个资源拿 JSON。
这件事没有新增任何工具——工具面是上面表格里的 56 个——推送也没有配置键：它始终开启，且在无人订阅时
零成本。

| 客户端时代 | 握手 | 服务端→客户端通道 | 如何请求推送 |
| --- | --- | --- | --- |
| **2026-07-28（现代）** | `server/discover`；每个请求自带 `_meta` 信封以及 `mcp-protocol-version` / `mcp-method` 头，因此没有会话 | 一条长期打开的 `subscriptions/listen` 流 | 在 `notifications.resourceSubscriptions` 里点名 feed；服务端回 `notifications/subscriptions/acknowledged`，之后推 `notifications/resources/updated` |
| **2025 时代 Streamable HTTP** | `initialize` 的回复带 `Mcp-Session-Id`；之后的 `POST`/`DELETE` 都带它 | 该会话长期打开的 `GET`（`Accept: text/event-stream`） | 端点宣布 `resources.subscribe`，并把 feed 发布给每个存活的 stateful 会话，因此同样的 `notifications/resources/updated` 帧会出现在这条流上；数据仍用 `resources/read` 取 |
| **stdio**（`bin/mcp-stdio.mjs`） | 桥接脚本经 HTTP 发 `initialize`，并保留服务端给出的会话 id | 它在同一会话上自己开一条长期 `GET` | 流上每条通知（以及任何服务端→客户端请求）都作为一行 JSON 写到 stdout；通道断开后按 500 ms→30 s 退避重连 |

遇到 stateless 端点时——`initialize` 没带会话 id，或 `GET` 回答 `404`/`405`——桥接脚本只打印一条
「push disabled」提示，请求/应答行为不变。

一个具体的现代交互（2025 客户端把第 1–2 步换成 stateful 握手与它的 GET 流；负载完全相同）：

```json
// 1. 开一条流并点名 feed。会话类 feed 需要 tools.session，任务类 feed 需要
//    tools.shell；resources/list 与 resources/templates/list 会公布它们。
{ "jsonrpc": "2.0", "id": 1, "method": "subscriptions/listen",
  "params": { "notifications": { "resourceSubscriptions": [
    "dsh://sessions",
    "dsh://session/<sessionId>/events",
    "dsh://session/<sessionId>/assistant",
    "dsh://jobs" ] } } }

// 2. 确认里列出服务端真正接受的子集
{ "jsonrpc": "2.0", "method": "notifications/subscriptions/acknowledged",
  "params": { "notifications": { "resourceSubscriptions": [ … ] } } }

// 3. 每次变化就是一条不带负载的帧……
{ "jsonrpc": "2.0", "method": "notifications/resources/updated",
  "params": { "uri": "dsh://session/<sessionId>/events" } }

// 4. ……再对那个 URI 调 resources/read 拿数据
{ "jsonrpc": "2.0", "id": 2, "method": "resources/read",
  "params": { "uri": "dsh://session/<sessionId>/events" } }
```

| feed URI | 负载 | 何时发布 |
| --- | --- | --- |
| `dsh://sessions` | 与 `session_list` 一致的会话列表，但不含标题（`sessions`、`total`） | 会话被新增、移除、创建或销毁，开始/停止运行，活动或状态变化，或 subagent 开始/结束 |
| `dsh://session/{id}/events` | 最新的持久事件，投影为 `{seq, type, at, turn, step, summary, error}` 并带 `asOfSeq`（单次读取至多 64 个事件；`summary` 是有界预览，`error` 标记失败的 tool 结果或异常结束的轮次） | 该会话每次持久追加 |
| `dsh://session/{id}/assistant` | 实时的 assistant 帧 `{seq, at, turn, step, kind, text, done}`，带 `asOfSeq` 与 `truncated`；`kind` 为 `start`、`text`、`reasoning`、`tool`、`finish` 或 `end`，`seq` 每会话单调递增 | 模型轮次流式输出期间——开始时一帧、结束时一帧，每个 text、reasoning 或 tool-call 增量各一帧，另有 finish 帧 |
| `dsh://session/{id}/status` | 与 `session_status` 相同的负载 | 该会话出现新的持久事件，或 agent 状态变化 |
| `dsh://session/{id}/projections` | 白名单内的 projection 值：`workingDirectory`、`worktree`、`goal`、`plan`、`todos`、`agentPreset`、`title` | 轮次结束、选定 agent preset、追加用户消息，或 goal 变化 |
| `dsh://jobs` | 本端点启动的每个后台 shell 任务（`jobs`） | 任务开始或结束，或其状态、待读字节数变化 |
| `dsh://jobs/{id}` | 单个任务及其保留的输出尾部（`tail`、`tailTruncated`） | 它的输出尾部增长或状态变化 |
| `dsh://session/{id}/turn` | 与 `session_status` 相同的负载 | 该轮结算——0.52.86 就有的资源，仍然立即发布、不参与合并 |

**背压：别让 token 流变成请求风暴。** 发布按 URI 合并：窗口内第一次立即发出，同一个 URI 的后续发布合并成
150 ms（`PUSH_COALESCE_MS`）后的一次尾随发布，不同 URI 之间互不等待。因此一段 token 流对每个 URI 至多
每 150 ms 产生一条通知，而不是每个 token 一条。轮次结算是例外——那是调用方正在等的离散事件，所以立即发布。
通知不携带负载，所以一串增量只花一次 `resources/read`，而不是每个 token 一份与回复等大的负载。实时 feed 在
进程内是有界的：assistant 缓冲每会话至多保留 256 KiB / 2,000 帧，单次读取至多返回 200 帧、约 32 KiB 文本
（从新到旧；更旧的帧被丢弃或未返回时带 `truncated`），事件读取上限 64 条，任务读取至多返回 16 KiB 保留尾部
里的最后 8,192 个字符。任务 feed 大约每秒轮询一次，而且只在有人订阅时轮询：没有订阅者时采集器提前返回、
不读任何 harness 服务，所以没有监听者的 fire-and-forget prompt 成本和以前完全一样。任务尾部刻意设计成
**不消费**：投递缓冲仍归 `shell_output`，因此盯 `dsh://jobs/{id}` 不会从轮询它的调用方那里偷走字节。

**2025 时代那条腿是有状态的，旧的 stateless 行为照旧保留。** 2025 的 `initialize` 现在会在回复里带
`mcp-session-id` 头；带这个头的请求由每会话的 server 与 transport 服务，所以 `GET`（通知流）与 `DELETE`
（会话拆除）都能用，`notifications/resources/updated` 也终于能到达 2025 客户端。同时最多保留 8 个会话：
开第 9 个时淘汰最久未使用的那个；静默 30 分钟的会话会被关闭，之后它的 id 回答
`404 Session not found`，客户端重新 initialize。从不接收会话 id 的客户端保持此前的 stateless 服务不变——
之后每个 `POST`（不是再次 `initialize` 的那种）都由一个全新实例应答——它的 `GET`/`DELETE` 仍是 `405`：
stateless 的旧式 GET **不是**推送通道，有状态会话的 GET 才是。推送没有重放存储：断开的流重连时没有游标
（不认 `Last-Event-ID`），这之所以安全，正是因为通知不携带负载——客户端重新读一遍它被告知的资源即可。

**安全与作用域。** 每个请求都要过 bearer 校验——包括长期打开的 2025 `GET` 流和会话 `DELETE`，所以不存在
未鉴权的推送路径；被拒绝的请求返回 `401` 并带 `WWW-Authenticate: Bearer realm="dsh-as-mcp"`。
`session.scope: "owned"` 同样约束通知，而不只是读取：只有本端点创建或 fork 的会话（记录在 owned id 集合
里的那些）才会产生帧，因此这条通道无法用来枚举其他会话的 id。于是一个 owned 会话自己的 subagent 会话也不
会产生帧——它父会话的 feed 照常发布，而这些 subagent 的 feed 仍**可读**，因为读取和工具一样沿 owned 树
放行。`dsh://jobs` 系列 feed 不按会话划分作用域：它们显示的是本端点启动的后台任务。

有一条边界没有变，而且仍是有意为之：对 turn feed 来说，流必须在 prompt 被接收**之前**打开；在没有任何
监听者时接收的 prompt 不会安排 watcher，之后再订阅可能错过那一次结算。watcher 就是阻塞式
`session_prompt` 用的同一个等待（同样的 `promptTimeoutMs` 上限、同样的取消行为），每个 request id 一个；
等到超时的 watcher 什么也不推，不会宣称一个它没看见的结束。推送不取代轮询：什么都不订阅的客户端行为
和以前完全一样。
