# 配置、设置面板、安全与可选扩展

[← 返回 README](../../README.zh.md) · [English](configuration.md) | 中文

## 配置

默认值随 `cordis.patch.yml` 一起提供。profile 自己的 `cordis.patch.yml` 按 `id` 覆盖该行，
而且覆盖是**整体替换该行的 `config` 对象**、不是深合并——你仍然想要每个键都得重新写一遍。
未知键会在启动时报错并指名是哪个键，因为一个被静默忽略的拼写错误意味着你的覆盖根本没生效。

```yaml
- id: dsh-as-mcp
  name: dsh-as-mcp
  config:
    http:
      enabled: true          # 插件自有的监听
      host: 127.0.0.1
      port: 8790             # 0 表示让系统分配空闲端口
      path: /mcp
      mountOnWebServer: false # 同时挂在 http://<dsh 主机>:<dsh web 端口>/mcp
    auth:
      # 整个 `token` 都不写：用 $DSH_HOME/dsh-as-mcp/token（首次运行自动生成）。
      # 不要写成 `token: ''`：只要这个键存在（哪怕是空串），设置面板就会认为
      # 已经固定了密钥。
      # token: '<一个够长的随机密钥>'
    tools:
      workspace: true
      session: true
      sessionPrompt: true    # 核心模型触发入口（session_prompt），可单独紧急关闭
      files: true
      shell: true
      agentTools: true       # dsh_tool_list / dsh_tool_call：直接调用 Agent 工具，不消耗模型轮次
      trace: false           # 可选扩展：记录外部工具调用轨迹并注册 dsh_print_message
      usage: true            # session_usage + session_prompt 回复里的用量块
    agentTools:
      allow: []              # 内置白名单基线
      deny: []               # 显式禁止优先级最高
      includePluginTools: false # 可选扩展：是否纳入其他插件注册的 local@* 工具
      pluginAllow: []        # 单独启用的插件工具
      pluginDeny: []         # 单独禁止的插件工具
      policy:
        blacklist: false     # false = 白名单模式；true = 黑名单模式
    skills:
      default: allow         # allow | deny，与 Agent 工具策略分开
      deny: []               # 设置面板里的 Skill 黑名单
    session:
      agentPreset: ''        # 空：用 harness 默认
      provider: ''           # 必须和 model 成对出现
      model: ''
      promptTimeoutMs: 900000
      scope: all             # all：本 DSH 的所有会话；owned：仅本端点创建或 fork 的会话
    limits:
      maxReadBytes: 1048576
      shellTimeoutMs: 120000
      agentToolTimeoutMs: 120000
    approval:
      policy: inherit        # inherit | allow
      guardMutations: false  # 本插件的写操作/shell_run 先让 MCP 客户端确认
      humanTimeoutMs: 120000 # guardMutations 的等待上限，超时按拒绝处理
```

`session.scope` 是把 token 交给"不应接触你自己对话"的一方时用的收窄选项：设为 `owned` 后，所有涉及
会话内容的工具（prompt、cancel、list、messages、fork、rename、model、queue、search）都只作用于本端点
创建或 fork 的会话**及其 subagent 会话**，越界会明确报出该设置。纳入 subagent 是因为它们是 harness
自己派生出的、属于该会话的后代：把它们排除掉，会让本端点创建的会话在账单与列表里悄悄漏掉它引发的
工作。默认 `all` 保持历史上的实例级触达。它位于 token 边界之内，
不能替代 token：文件、shell、agent 工具仍由各自的工具开关与部署的沙箱策略约束。

归属是**持久化**的：创建与 fork 出的会话 id 记录在 `$DSH_HOME/dsh-as-mcp/owned.json`（0600，
保留最新 1000 个），所以插件重新加载或 DSH 重启后 `owned` 仍然覆盖它们。记录缺失或损坏时按"什么都没
拥有"处理——它只会隐藏会话，不会暴露会话；该文件是提示性的，不是安全边界：能改它的人本来就能改会话
存储。

`session_search` 是对 harness 返回的至多 20 条结果**先取后过滤**，所以一页可能全是别人的——此时回复
带 `hidden`，并用 `hasMore` 表明还有更多。

`mountOnWebServer` 可以单独使用：配合 `enabled: false`，端点只挂在 DSH 的 web server 上
（`<dsh 主机>:<dsh web 端口><path>`），不再占第二个端口。插件会等待该服务挂载，然后注册精确路由——
`dsh_info` 里看 `mountedOnDshWebServer`，等待期间还有 `mountNote`。服务暂时不存在不算错误：插件照常
加载，web server 一出现就挂上去。挂载路由与独立监听行为一致：进度通知按秒实时流出（实测不是结束后
一次性补齐），取消通知也会中止轮次。

## 设置面板

宿主挂载了 settings 服务时（DSH Desktop 与 `dsh web` 都有），插件会在设置面板里贡献一个
**MCP 服务** 分组。它编辑的就是上面那段配置所在的 `dsh-as-mcp` 命名空间——面板和文件是同一个
值的两种视图，不是两份副本。

同一份面板也会出现在**插件页**：本 bundle 自己的详情页里，通过宿主的 `plugins.bundle.config`
插槽（按包名作为 key）渲染。因此想改设置不必每次都打开 DSH 设置面板。两个入口渲染的是同一个
组件、同一个共享配置表单和同一份快照，是同一个值的两扇门——在任一边写入，另一边无需刷新就能看到。
插件页的单元格与设置页一样，只在宿主确实提供这一项的配置表单时才注册；宿主插件页没有这个插槽时
什么都不显示，设置入口不受影响。

面板顶部直接提供**可复制的客户端配置**与实时监听状态，下方以可折叠抽屉提供 Claude Code
**stdio · channel** 配置（`npx -y dsh-as-mcp@<版本> --channel` 与启动命令
`claude --dangerously-load-development-channels server:dsh`，详见上文 Claude Code channel 一节）。

Agent 工具权限与 Skill 权限的逐项目录（**逐项权限清单**与**Skill 屏蔽名单**）默认收起，展开后支持关键词搜索、一键恢复推荐/全开/全关，并在尚未打开会话时保留手动逗号编辑兜底。

所有改动**即时生效**：

| 改动 | 效果 |
| --- | --- |
| 工具开关 | 该组在下一次 `tools/list` 中消失或出现；被关闭的工具是真正不存在，调用它会报“未知工具”，而不是执行后被拒绝。`usage: false` 还会让 `session_prompt` 回复不再带用量块 |
| 上限、会话默认值 | 下一次调用开始时读取 |
| 令牌 | 下一次请求就要求新值，旧令牌立即失效 |
| `enabled`、`host`、`port`、`path`、`mountOnWebServer` | 监听器会被搬走 |

最值得说清的是改端口：插件会先停掉旧监听再起新的，所以端点是真的搬了。如果新端口被占用，
绑定错误会显示在面板和 `dsh_info` 里，而不是被吞掉。

令牌在表单里是**只写**的：明文不会进入设置表单，所以输入框只负责写入，另有一个清除按钮用来撤销
面板自己写的那一层（如果令牌来自组合配置，清除它不影响该令牌，它仍然生效）。“是否已固定令牌”由
宿主回答，而不是页面自己猜——`auth.token` 特意不设 schema 默认值，因为设置服务判断“这个 secret
是否已设置”用的是 `value !== undefined`，一旦有默认值，插件一加载面板就会声称令牌已固定。

面板里**可复制的客户端配置**是唯一一处有意交出明文的地方。**复制**按钮写入的片段里是当前真实
生效的令牌，粘贴即可用；屏幕上显示的那份则打了掩码（另有一个“显示令牌”按钮），这样截图或共享
屏幕都不会泄露它。两者都来自同一条只读状态路由，位于 DSH connection 层——在该层的 Host/Origin
与浏览器 cookie 围栏**之内**，因此自动继承 DSH 自己的鉴权，绝不会暴露在一个裸端口上。`dsh_info`
仍然只报告令牌来源：已经用这个令牌通过鉴权的调用方，没必要让它再被回显进对话记录里。

两个入口——`settings.section` 设置页，以及宿主声明了该插槽时的插件页 `plugins.bundle.config`
单元格——都由浏览器半边通过 `ctx.configForms.whileServed` 注册，因此只有宿主确实在提供这一项的
配置表单时才会出现。这需要 `@deepseek-ai/schemastery`：DSH 0.2.0-rc.2 只给
`Config` 上带 `toJSON()` 的 entry 投影表单，而且只保留标了 `meta.volatile` 的字段。DSH 里没有
免 schemastery 的面板路径，所以它作为 peer 直接 import——拿不到它插件根本无法被 import，这正是
下面那条兼容范围要挡住的情况。

## 安全

这个端点等于远程操控一个拥有 shell 权限的编码 agent。请把 token 当 SSH 私钥对待——插件自己也是
这么做的：没有任何工具会返回它的值。`dsh_info` 只报 token 的来源（文件路径或配置），不报明文，
所以调用方 agent 的上下文里不会攒下这个凭证。启动时，短于 16 个字符的自定义 token 会触发告警；
自动生成的 token 是 43 个字符的 CSPRNG 输出。

- 被拒绝的请求返回 `401` 并带 `WWW-Authenticate: Bearer realm="dsh-as-mcp"`，标准 MCP 客户端因此
  知道"带上配置好的 token 重试"才是解法，而不是把它当成端点不可用。realm 是固定标签，token 不会回显。
- 声明超过 64 MiB 的请求体在读取前即返回 `413`；chunked 请求没有声明长度，但它的字节在流式
  读取时被计数，超过上限同样返回 `413`（实测：70 MB chunked 在 71 ms 内得到 `413`，而合法的
  chunked 请求仍然可用）。这是纵深防御：每个可能携带大负载的工具本身还有自己的上限。
- 监听绑定在 `127.0.0.1`，所有请求都做 bearer 校验——包括挂在 DSH 自身 web server 上的那条
  路由。但在那条路由上，**这个校验是唯一的关卡**：插件注册的精确路由会先于 DSH 的鉴权围栏被
  匹配，没匹配上的请求才会作为 fallback 交给围栏（`webserver/src/index.ts:222-227`）。所以
  `http.mountOnWebServer: true` 并**不**继承你浏览器会话的保护，它自带准入。DSH Desktop 上
  有一个例外：关闭普通浏览器访问时，web server 还会拒绝不带渲染进程头的请求，此时挂载路径对
  普通 MCP 客户端不可达——请使用插件自有的监听端口。把 `http.host` 改成 `0.0.0.0` 等于把同样
  的权力开放到你的网络；插件会在绑定时告警，且只应在你自己的网关后面这么做。
- **token 就是全部的安全边界，而这个边界等于你的用户账号。** 这里没有任何路径沙箱。调用方一旦
  持有 token，`file_read`／`file_write`／`file_edit`／`file_list` 就能触及 DSH 进程能触及的一切，`shell_run`
  就是以你的身份执行任意命令——因为 harness 自己的 `fs` 与 `shell` 服务替 DSH agent 做事时正是
  如此。两条都在实机上验证过：`file_read` 读出了 `/etc/passwd`、`~/.dsh/settings.yaml` 以及本
  插件自己的 token 文件；`file_write` 在**所有**已注册工作区之外创建了文件。工作区决定的是
  *会话的 agent 从哪里开始*，它并不围住这些工具。
- **这座桥是实例级的，不按调用方隔离。** `session_list` 会枚举本实例中的**每一个**会话，
  `session_messages` 能读取其中任何一个的记录——已实测读到了一个并非本插件创建的会话。那些
  正是你和 DSH 对话的会话，所以令牌持有者能看到你的对话历史，而调用方 agent 的上下文也会把
  它攒下来。这不是越权（同样的字节就在 `$DSH_HOME/sessions`，用 `shell_run` 一样能读到），
  但它是一个在你分发令牌之前值得知道的隐私后果。而且这种触达不只是"读"：
  `session_prompt`／`session_queue`／`session_cancel`／`session_rename`／`session_set_model`／
  `session_fork` 都能作用在本进程持有的任意会话上——令牌持有者可以撤回你排队的消息、取消一轮、
  改名、换模型，或把会话内容 fork 到自己拥有的会话里。部署开启搜索索引时，`session_search`
  还会把同一份历史变成可按消息内容查询的搜索（有界 snippet）——它默认关闭正是这个原因。这些
  都不超出"token 就是你"，但你不愿交给它 `shell_run` 的 token，同样不该交给这些工具。
- 因此 `tools` 开关**收窄的是客户端能发现和调用的范围，而不是隔离**。`tools.shell: false`
  会移除 shell 工具，但 `file_write` 照样能写你的 shell 启动文件、`file_read` 照样能读你的
  凭证——所以关掉 shell 工具的 profile，**不等于**可以交给一个你不愿给登录权限的调用方。
  要真正的隔离，请把整个 DSH 实例跑在操作系统级沙箱里、或用独立的非特权账号运行，并把 token
  当作那个账号的密码。
- **花费在同一条边界上可读。** 令牌持有者能读到本端点够得到的任何会话的 token 用量——装了
  `dsh-cost-meter` 时还有估算金额：`session_usage`，以及每条 `session_prompt` 回复里的用量块。
  它并没有扩大**权限**（用量记录就在对话记录同一份持久会话日志里，`shell_run` 本来也能读到那份
  日志），但它的**发现面**比会话工具更大：`session_usage` 加 `all: true` 时，即使 `tools.session`
  是关的，也能列出每个会话的 id、`cwd` 和花费。如果你关掉会话工具是为了不让调用方碰这个实例，请把
  `tools.usage` 一起关掉。
- `approval.policy` 决定 DSH agent 想做一件本该问人的事时怎么办：
  - `inherit`（默认）—— 插件不参与应答。没有浏览器接进来时，需要审批的工具会解析为
    `unavailable`，即 agent 的动作**失败关闭**。
  - `allow` —— 通过 approval 服务把**本插件创建的**每个会话（以及 fork 出的子会话）切到 harness
    的无人值守策略（`never`），harness 会把这次切换告知 agent；非本插件创建的会话保持你的策略，
    你手动操作的会话不受影响。这是让无人值守的 agent 任务能跑通的前提，也确实实质性地扩大了
    agent 可执行的范围。创建/fork 的回复会带 `approvalPolicy: "never"`，切换失败则带
  - `approval.guardMutations`（默认关闭）即人在回路桥：开启后 `file_write`、`file_edit`、`file_delete`、
    `file_move`、`shell_run` 在执行前挂起，发布到 `dsh://approvals`，并向有状态 2025 版客户端发 MCP
    `elicitation/create`；由 `approval_decide`（或回答 elicitation）放行；`approval.humanTimeoutMs` 内无人作答则
    答 **rejected**——沉默绝不等于同意。它守的是本端点自己的变更类工具；harness 的审批 waterfall 转发给浏览器
    peer，插件无法拦截。

- `file_write`、`shell_run` 以及后台的 `shell_start`/`shell_kill` 都是**调用方**的动作，不是
  agent 的。它们走 harness 自己的文件系统与 shell 服务，所以这个 DSH 实例配置的沙箱和策略照样生效。

## 可选扩展：纯工具执行模式、插件工具与调用轨迹

默认情况下，`dsh-as-mcp` 以「将 DSH 作为标准 MCP 服务暴露」为核心，保持保守的安全默认配置。以下扩展能力均为**按需开启**，不影响现有默认用法：

* **纯工具执行模式（`tools.sessionPrompt: false`）**：如果你希望由外部大模型（例如 Web ChatGPT 或 Claude）负责全部规划与决策，只把本机 DSH 当作带沙箱与权限管控的工具执行层，可以单独关闭 `session_prompt`。关闭后不会再触发 DSH 自身的模型轮次与 Token 消耗，工作区、会话管理、文件、Shell 与 `dsh_tool_call` 仍可按权限正常使用。需要时，可以在外部客户端自行附加类似下面的可选提示词（不会覆盖插件内置说明）：

  ```text
  DSH 是本地执行层，由你负责决策。使用前先查询 dsh_tool_list 和 skill_list，直接调用 dsh_tool_call 执行工具，自行规划多步任务并在执行后验证结果。
  ```

* **第三方插件工具与 Skill 策略（`agentTools.includePluginTools`、`agentTools.policy.blacklist`、`skills.*`）**：`agentTools.includePluginTools` **默认关闭**，避免未授权暴露其他 DSH 插件注册的 `local@*` 工具；按需开启后，未单独配置的插件工具沿用目标 DSH Agent 权限，`agentTools.pluginDeny` 优先级最高。内置工具支持在白名单模式（`blacklist: false`，默认）与黑名单模式（`blacklist: true`）间切换，且 `agentTools.deny` 始终优先生效。Skill 权限通过端点级全局策略 `skills.default`（`allow | deny`）与 `skills.deny` 黑名单独立控制。

* **外部调用轨迹回写（`tools.trace: true`）**：**默认关闭**。开启后，外部在空闲 Agent 上直接发起的 `dsh_tool_call` 会记录到对应 DSH 会话中，并注册 `dsh_print_message` 工具供外部客户端写入用户消息与最终回复。若只使用常规 MCP 客户端、不希望向会话注入追踪记录或额外工具，保持关闭即可。
