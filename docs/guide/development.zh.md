# 设计说明、开发与发布

[← 返回 README](../../README.zh.md) · [English](development.md) | 中文

## 设计说明

- **能力探测，而非 `inject`。** 插件能在一个既没有 web server、也没有会话服务、也没有文件系统
  接缝的裸 CLI profile 里加载，然后由每个工具明确报出缺少哪个服务、该由哪个 bundle 提供。
  如果声明 `inject`，loader 会直接拒绝挂载插件——对一个能力桥来说这是更差的答案。
- **如何等一轮结束。** harness 没有提供「等待这一条消息对应那一轮」的 API——
  `sessionController.prompt()` 在消息入队后就立即返回。所以 `session_prompt` 会轮询持久会话
  日志，找 `source.rpcId` 等于它传给 `prompt()` 的 `requestId` 的那条 `user/message`——这正是
  session controller 自己做幂等检查时用的关联方式——然后等**那一轮**关闭。这个归属判断才是
  正确性的来源，而不是「看起来合理」：排队中的 prompt 在日志里是落在**正在跑的那一轮**的区间
  内部的，所以出现在我们消息之后的 `turn/end` 通常属于别人，不属于我们。同一会话上的轮次另外
  还做了串行化，因此两个并发调用方不会把 prompt 交错在一起、然后对「哪条回复属于谁」产生分歧。
  代价要说清楚：串行化覆盖的是**整个等待**，不只是消息提交——前一个等待还没结束时，第二个
  `session_prompt` 的消息连提交都不会提交（直到前者落定或超时）；此时发来的 `steer` 也会被
  推迟到前者结束，从而退化为一条排队消息。针对进行中调用的 `notifications/cancelled` 会按请求 id
  匹配并中止对应轮次（内部即 `session_cancel`），所以被取消的等待以 aborted 收尾而不是跑完。只想排队
  的调用方应当改用轮询 `session_messages`，
  而不是长时间握着一个等待不放。**不同会话之间不互相串行**：两个会话可以同时跑轮次（实测：两个
  各自阻塞在 4 秒工具步骤上的 prompt 总共 6.3 秒完成），取消其中一个会话也不影响另一个。
- **文件系统。** 只有 `workspace_create` 为创建工作区根目录本身用到 `node:fs` 的 `mkdir`
  （这个目录是新的沙箱根，按定义在既有根之外，所以无法走接缝，也因此受 read-only 策略约束）；
  harness 的文件系统服务有意不暴露 `mkdir`。其余读写一律走 `ctx.fs`，所以 DSH agent 所处的
  路径规则与沙箱同样约束调用方。
- **没有删除会话。** harness 只有 `archiveSession`/`unarchiveSession`，没有 delete，本插件
  同样不提供。`session_archive`/`session_unarchive` 与 `session_pin`/`session_unpin` 写入的正是
  DSH 侧边栏动作写入的那组 registry 集合，`session_list` 会报出每行的 `archived`/`pinned` 标志；
  归档保留日志且可逆，这里没有任何操作会删掉对话记录。
- **推送只是变更信号，不是负载。** 每个 feed 都是一个合成资源：通知只点名一个 URI，`resources/read`
  返回 JSON——这既是 2026-07-28 订阅能收到的唯一一种带负载事件，也正是 2025 会话 GET 流可以原样承载的
  形状。同一套发布面同时喂两种传输——现代 handler 的订阅总线与每个存活的 stateful 2025 会话——所以两个
  时代不可能对「哪个资源变了」给出不同答案。发布按 URI 以 150 ms 合并（轮次结算立即发出），assistant
  缓冲有界且只在有订阅者时采集，任务 feed 读的是不消费的保留尾部；断开的流读一次即可恢复，因为通知本身
  没有可丢失的内容。`session.scope: "owned"` 同样作用于发布而不只是读取，因此推送通道无法被用来试探
  工具会拒绝的会话 id。

## 开发

```bash
pnpm install
pnpm build       # tsdown -> lib/
pnpm typecheck   # tsc --noEmit
pnpm test        # vitest
```

测试套件会打真实的 HTTP 到真实监听的端点、真的 spawn `bin/mcp-stdio.mjs`、并把插件加载进真实的
`@deepseek-ai/cordis` context（配置校验由 `resolveConfig` 执行），因此线协议、桥接脚本和
loader 契约都是被真正跑过的，不是 mock 出来的。

另有两个脚本针对**运行中的端点**，这是另一回事。两者解析端点的方式完全一致——`--url`／
`--token` 参数优先，其次是 `DSH_AS_MCP_URL`／`DSH_AS_MCP_TOKEN`，最后才是回环默认值——而且
两者都会在发出第一个请求之前把解析到的端点及其来源（`arg`／`env`／`default`）打到 stderr，
这样一次误跑就不会悄悄打到默认端口上恰好在监听的某个 DSH 实例：

```bash
node scripts/smoke.mjs       # 握手、tools/list、dsh_info —— 线通不通？
node scripts/exercise.mjs    # 约 60 项断言：建工作区、开会话、让 DSH agent 写代码、
                             # 从磁盘读回来、运行它、检查对话记录、核对回复里的 token
                             # 用量与 `session_usage` 回执是否一致，并确认失败路径可读
```

由于 `tools/live-checks.mjs` 会先读取实际公布的工具面，它也能验证**收窄**部署，而不只是全开部署。
以下形态都用当前构建实测过：

| 启用的工具组 | 公布工具数 | 最近结果 |
| --- | --- | --- |
| 全部六组 | 38 | `--with-model --with-subagent` 下 live-checks 195/195；验收 166/166，同一轮启动、搜索索引开启 |
| 仅 `session`、`usage` | 23 | `--with-model` 下 live-checks 95/95（文件/shell/工作区段落跳过） |
| `workspace`、`session`、`agentTools`、`usage` | 28 | live-checks 64/64（被关闭的组会在原因里点名 `tools.<group>` 开关） |
| 仅 `files`、`shell` | 11 | live-checks 68/68（会话/用量/队列/搜索段落跳过） |

"公布工具数"一列是当前工具面（0.55.0：session 组 21 个、总计 38 个）；"最近结果"一列记录的是
针对 0.52.86（尚无 0.53.0 新增工具）的实测，此后未重测。

第五个形态 `mountonly` 以 `http.enabled: false` + `mountOnWebServer: true` 启动，经 DSH 自己的
web 服务器验证端点：109/109，全部廉价，其中包含 `dsh_info` 必须报 `listening: false`、
`mountedOnDshWebServer: true`，且端点串只描述"它在哪里"而不冒充 URL。

第六个形态 `hybrid` **同时开启两个入口**（插件监听 + web 服务器挂载）：先经监听跑完整套件，
再经第二个 URL 做三条跨入口检查——两个入口公布相同工具、报告相同构建与监听状态、看到相同
的已注册工作区；还包括状态：经监听创建的会话在 web 入口也能列出，经 web 入口改的标题在监听侧
也如实反映；两个入口的准入一致（无 token 或错误 token 都是 `401` + `WWW-Authenticate: Bearer`）。
116/116。

带 `--with-model` 的两行是含真实轮次的计数；`tools/release.sh --shapes` 不加该参数时只跑廉价子集，
同样四个组形态报 110/47/64/68。

`node tools/shapes.mjs [--with-model]` 用一条命令复现上面的表：为每个形态建临时 profile、装入打包产物、
等 harness 服务真正挂载（socket 会比服务先应答）、跑 `tools/live-checks.mjs`、打印计数，并清理所有
profile 与进程。改表时用它，而不是手工测。

`docs/LIVE-VERIFICATION.md` 还记录了从这些轮次里总结的**抖动纪律**（检查必须自己制造它所依赖的前提，否则测到的是机器）；它同时记录哪些行为真正在真实 harness 上验证过、各自从哪个版本开始提供、如何复现，
以及一份"**未在此验证**"的清单与原因。

逐版本的更新记录在 [CHANGELOG.md](./CHANGELOG.md)；每个版本的中文摘要见
[CHANGELOG.zh.md](./CHANGELOG.zh.md)（版本标题与英文版一一对应，由 `tools/check-docs.mjs` 强制检查）。

`tools/check-docs.mjs` 会校验：两个 README 的工具表与代码注册的工具集合一致；两个 README 的配置示例
与 `normalizeConfig` 接受的键一致；设置面板字段路径与这些键一致（配置里有、面板里没有的项会静默消失；
面板里有、配置不接受的项写了也没用）；`package.json` 版本与 CHANGELOG 最新标题一致；发布 `files` 列表
与实际文件一致（且不含维护者专用目录）；README 引用的 `docs/*.md` 与脚本路径都存在；`docs/LIVE-VERIFICATION.md` 里引用的每个版本号都在 CHANGELOG
中有对应条目（引用一个从未发布的版本同样是漂移）；设置面板用到的本地化键在**中英两份字典里都存在且键集相同**，
并列出未被引用的死键；README 中散文写出的上限（图片大小、请求体、prompt 图片数、后台任务数、记住的 owned id 数）与代码里强制它们的常量一致；**两份 README** 的 yaml 配置示例里的每个标量都与 `src/defaults.ts` 一致（复制示例不应悄悄改变行为）；`docs/CAPABILITY-GAPS.md` 开头声明的工具数量与代码一致、其能力探针数量与 `describeCapabilities()` 一致；以及**每个 inputSchema 选项都真的传到了 driver**（只加进 schema、handler 却没转发的参数会被接受却静默失效——这个错误在检查存在前被发布过三次）。它既是 `tools/release.sh` 的一步，也会随测试套件一起跑（`vitest run` 会直接失败，而不
把漂移留到发布时才发现）；也可以单独运行。`tools/live-checks.mjs` 会先读取实际公布的工具面，因此也能用于**收窄的部署**（关闭了部分工具组的 profile）：对应段落会明确跳过而不是失败。

`tools/release.sh` 把发布检查清单变成可执行脚本：两端 typecheck、测试、两个 bundle、打包、断言包里没有
维护者专用目录、可选 live 检查（`--live URL [--with-model] [--with-subagent]`，或 `--full-live` 一次带上两者）、`--shapes`（验证所有已文档化的部署形态，走 `tools/shapes.mjs`）、可选的完整验收（`--acceptance`：自建临时 profile 跑完
再拆除）、以及可选安装进桌面 profile 并生成回滚目录（`--install`）。如果桌面 profile 已是同版本，它会拒绝重装——因为 pnpm 会把同一 tarball 路径当作
"已安装"。

还有一个**不随包发布**的维护者脚本：`tools/live-checks.mjs`。它覆盖前两个脚本覆盖不了的部分——
通用 MCP 客户端依赖的协议契约（解析错误、method-not-found、401 Bearer 挑战、超大 body 拒绝）、
需要真实服务才能成立的列表/分页契约，以及加 `--with-model` 后才跑的、真正花 token 的两项：轮次运行
期间的进度通知是否实时流出、MCP `notifications/cancelled` 是否让等待迅速以 `turn.aborted` 收尾；
加 `--with-subagent` 还会验证真实 subagent 轮次是否作为独立行计入父会话用量、并能通过 owned 会话树读取。
端点与 token 的解析方式与随包脚本一致，失败时以非零码退出。

```bash
node tools/live-checks.mjs --url http://127.0.0.1:8821/mcp                     # 不调用模型
node tools/live-checks.mjs --url http://127.0.0.1:8821/mcp --with-model        # 会消耗真实 token
node tools/live-checks.mjs --url http://127.0.0.1:8821/mcp --with-model         # 还会消耗真实轮次
node tools/live-checks.mjs --url http://127.0.0.1:8821/mcp --with-model --with-subagent
node tools/live-checks.mjs --url http://127.0.0.1:8790/mcp --old-endpoint      # 旧部署：不满足当前契约的项记为跳过
```

检查项按端点自己的 `tools/list` 门控：旧构建没有的工具会自动记为跳过而不是失败；`--old-endpoint` 还会把
"契约不匹配"（缺 `total`、缺 `WWW-Authenticate` 挑战）记为跳过——这样把脚本指向旧部署，得到的是"该构建
缺少哪些契约"的说明，而不是一次失败。

`smoke.mjs` 回答"这玩意儿会说 MCP 吗"，`exercise.mjs` 回答"外部 agent 真的能通过它驱动一个
DSH 实例吗"——而为了回答这个问题，它会给一个真实的 DSH agent 下发一个真实的 prompt，对它解析到
的那个端点发起真实的 LLM 调用，产生真实花费，所以运行前请先看清它打印的那行端点信息。它是唯一
能抓住某一整类 bug 的检查——**测试桩比它所替代的 harness 服务更宽容**。这类 bug 在本项目里造成
过四次真实故障、三次落在主路径上，所以改动驱动后务必跑一遍。`docs/STUB-FIDELITY-AUDIT.md` 是
穷举这一类问题的审计报告；在给某个 harness 服务写替身之前，值得先读它。

这个项目用代价换来的两条规则：

- **替身必须执行服务的真实前置条件。** 该抛错的地方返回了 `undefined`，或者真实调用拒绝两个
  参数同时出现而桩照单全收——这会把生产故障变成一条绿色的测试。当某个服务无法被如实建模时，
  **缺少替身本身就是问题**：文件系统与 shell 两条接缝一个替身都没有，而最严重的 bug 就住在那儿。
- **测试本身可能把 bug 锁死。** 有一条断言认为"`turn/start` 出现在我们消息之前"就意味着那个
  回合不属于我们；真实会话日志显示这恰恰是**最常见的形状**，而这条断言让每次等待
  `session_prompt` 都在已经完成的回合上超时。

## 发布（维护者）

**一次性设置**，在 GitHub 仓库建好之后：

1. 把仓库里所有 `xiseliuli/dsh-as-mcp` 占位符（package.json 的 `repository`、`homepage`、`bugs`，以及
   两份 README）替换成真实的 `xiseliuli/dsh-as-mcp`——一次全局替换就够，因为每处拼法都一样。
2. 打上插件发现要靠的 topic：`gh repo edit xiseliuli/dsh-as-mcp --add-topic dsh-plugin`。
3. Trusted Publishing 没法完成包的**第一次**发布——npm 要求先有这个包存在于 registry 上，
   才能给它挂 Trusted Publisher（[`npm trust` 文档](https://docs.npmjs.com/cli/v11/commands/npm-trust/)
   把这条前提写得很直白："Package must exist: The package you're configuring must already exist
   on the npm registry."）。所以第一版必须手动发：在 checkout 里跑
   `npm publish --access public`（或者不想碰长期凭证的话，先 `npm login --auth-type=web` 再
   发布）。这次发布成功之后，这个包才会有 Settings 页可配。
4. 在 npmjs.com 上打开这个包 → **Settings** → **Trusted Publisher**，填入这个仓库的 owner、
   仓库名，以及精确的 workflow 文件名 `release.yml`。从这之后的每次发布都走
   `.github/workflows/release.yml` 的 OIDC 流程，不再涉及 `NPM_TOKEN`。

**每次发布：**

```bash
npm version patch   # 或 minor / major
git push --follow-tags
```

推上去的 tag 会触发 `release.yml`：校验 tag 与 `package.json` 的版本一致、build、test，然后
发布——如果是预发布版本就发到 `next` 这个 dist-tag，而不是 `latest`。

**发布之后，验证它真的能装上：**

```bash
dsh plugin --profile <名称> add dsh-as-mcp
dsh --profile <名称> --dump-config | grep -A 30 '# == dsh-as-mcp'
```

这就是上面「安装」一节里同一套安装/验证组合，只是这次针对的是刚发出去的版本。
