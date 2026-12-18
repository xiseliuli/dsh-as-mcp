# DSH Desktop 安装、部署要求与兼容性

[← 返回 README](../../README.zh.md) · [English](desktop-install.md) | 中文

## 装进 DSH Desktop（需要重启）

在当前的 harness（0.2.1-rc.5）上，普通终端里 `dsh plugin --profile desktop add <tarball>` 是可用的：
被拒绝的只是应用独占的*管理类*操作（例如对 `desktop` profile 执行 `--dump-config`）。下面的 tarball
安装是最简路径；手写 patch 层则是该子命令被拒绝时的兜底。无论哪种方式，装完**必须重启 DSH Desktop**。

### 为什么必须重启

profile manifest 里的 `patchReload: live` 只对 **CLI 启动器**生效。免重启重组由
`watchUserPatches()` 实现，它位于 CLI 的 `runProfile()`（`apps/cli/src/profile-boot.ts`）里。
DSH Desktop 走另一条路：它调用 `@deepseek-ai/dsh-app-boot` 的 `boot()`，patch 列表在启动时
算好一次——应用源码里根本没有这个 watcher：

```bash
grep -rn watchUserPatches <dsh-desktop>/dsh-plugin-desktop/src/    # 无匹配
```

实测也一致：改完 profile 的 `cordis.patch.yml` 之后，应用日志一行都没新增，端口也没起来。

所以：**CLI 启动的 profile（`dsh --profile xxx`）改 patch 文件即时生效；DSH Desktop 必须重启。**
无论哪条路径，watcher 都只重组配置、不替换已加载的模块——改完 `lib/` 之后一样要重启。

### 万一重启后起不来

`~/.dsh/profiles/desktop/cordis.patch.yml` 清回 `[]` 即可，插件不会再参与启动；确认无误后
再逐项排查。彻底移除：`cd ~/.dsh/profiles/desktop && pnpm remove dsh-as-mcp`。

### 1. 打包并装进 desktop profile

```bash
cd /path/to/dsh-as-mcp && pnpm pack --pack-destination /tmp

# raw pnpm，绕过 CLI 对保留 profile 名的限制
cd ~/.dsh/profiles/desktop && pnpm add /tmp/dsh-as-mcp-0.1.0.tgz
```

> **覆盖安装时，务必换一个 tarball 路径。**
> `pnpm` 把 `file:` 依赖按**路径**记录；从同一路径重装会报 `added 0`，却仍然链接着上一份内容——
> 一个能启动、能运行、但静默过期的构建。让每次构建的文件名唯一，spec 字符串才会跟着变：
>
> ```bash
> TARBALL=/tmp/dsh-as-mcp-$(date +%s).tgz
> cd /path/to/dsh-as-mcp && pnpm pack --pack-destination "$(dirname $TARBALL)"
> mv /tmp/dsh-as-mcp-0.1.0.tgz "$TARBALL"
> cd ~/.dsh/profiles/desktop && pnpm remove dsh-as-mcp && pnpm add "$TARBALL"
> ```
>
> 然后核对字节数是否真的相同，否则你测的是旧构建：
>
> ```bash
> wc -c ~/.dsh/profiles/desktop/node_modules/dsh-as-mcp/lib/index.js \
>       /path/to/dsh-as-mcp/lib/index.js
> ```

### 2. 把插件行写进 profile 自己的 patch 层

编辑 `~/.dsh/profiles/desktop/cordis.patch.yml`（把其中的 `[]` 替换为）：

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

保存后**重启 DSH Desktop**，插件才会挂载。

> ⚠️ **不要同时把 `dsh-as-mcp` 加进 `dsh.profile.bundles`。** bundle 会贡献它自己的行，于是最终
> 组合里会出现**两行同 id**（`dsh --profile <name> --dump-config` 会直接显示出 2 行）。用 patch
> 层就只走 patch 层。反过来说，想让它跨重启常驻时，才改用 `dsh plugin add` 走 bundle 路线。
>
> 后果比"多一行"严重得多：**设置面板的每一次写入都会被拒绝**，错误是
> `Configuration for "dsh-as-mcp" is overridden by a home patch or command-line overlay`。DSH 的
> config editor 拿**第一行**组合结果校验编辑，而 Loader 生效的是**最后一行**，两行同 id 时永远
> 对不上，于是什么也存不下去。面板只会显示"写入失败，已重新读取。请重试。"，看起来像偶发故障，
> 而不是组合写错了。走 bundle 路线就删掉手写的 `- insert:` 那一行；走 patch 路线就把
> `dsh-as-mcp` 从 `dsh.profile.bundles` 里去掉。

### 3. 冒烟验证

```bash
node ~/.dsh/profiles/desktop/node_modules/dsh-as-mcp/scripts/smoke.mjs
```

它会读 `<DSH_HOME>/dsh-as-mcp/token`、握手、列出工具、调 `dsh_info` 报出该 profile 实际挂载了
哪些 harness 服务，再调 `workspace_list`。通过时最后一行是 `OK`，失败则退出码非 0。

要跑一次真实链路（建临时工作区 → 建会话 → 交给 DSH agent 干活 → 打印回复、工具调用和本轮花掉的
token，再经 `session_usage` 把同一个总量读回来核对）：

```bash
node ~/.dsh/profiles/desktop/node_modules/dsh-as-mcp/scripts/smoke.mjs \
  --prompt "在当前工作区创建 hello.txt，内容为 hi，然后读回来确认"
```

### 4. 卸载

把 `~/.dsh/profiles/desktop/cordis.patch.yml` 清回 `[]` 并重启，插件就不再挂载。
要彻底移除：`cd ~/.dsh/profiles/desktop && pnpm remove dsh-as-mcp`。

## 部署要求

每个工具在服务缺失时都会给出可操作的错误，而 `dsh_info.toolAvailability` 会在运行时按调用方自己的
profile 推导同一份映射；不过配置 profile 的人应当能在一处读到全部要求。"必需"表示
没有它该工具完全不可用；"可配置关闭"表示常规 profile 自带该服务，但部署可以把它关掉。

| 工具组 | 需要 | 说明 |
| --- | --- | --- |
| `dsh_info`、按 id 的 `session_usage` | 只需可读的会话日志 | 只要有能读整份日志的来源（`sessionQuery`，或 ≤0.1.7 上控制器的 `inspect` 回退）就能按 id 读用量；0.2.2 移除了 `inspect`，而用量刻意不退回有界 `events` 分页，因为那会少算 |
| `session_create` / `session_list` / `session_prompt` / `session_messages` / `session_cancel` / `session_fork` / `session_rename` / `session_set_model` | `sessionController` | 只有必须等待的地方才等待（`session_create`/`prompt`）；其余工具会明确报缺失服务 |
| `session_search` | `sessionController.search` **且** 会话查询索引已打开 | `session-query-sqlite` 默认 `openAt: "never"`；改为 `startup` 或 `first-search` 才启用搜索 |
| `worktree_create` / `worktree_restore` / `session_create { worktree }` | `worktrees` **且** `sessionController.resolveAgent` | 服务由 DSH Desktop/Web 的 forge bundle（`@deepseek-ai/dsh-experimental-forge-bundle`）提供；裸 profile 没有它，`dsh_info.toolAvailability` 会把这些工具报成不可用，`session_create { worktree }` 在创建会话之前就被拒绝。会话的执行环境里还需要 Git 与 Node |
| `session_status.workingDirectory` / `session_status.worktree` / `session_list { includeWorktree }` | 可读的 session projection（`sessionController.projections` 或 `sessionQuery.observeSession`） | 可选：没有它时两个回复都省略这两个字段，其余内容不变 |
| `session_archive` / `session_unarchive` / `session_pin` / `session_unpin` | `workspaceRegistry.archiveSession` / `pinSession` | 与 DSH 侧边栏动作写入同一组 registry 集合；方法缺失时这些工具被报成不可用 |
| `session_command_list` / `session_command` / `session_goal` | `sessionController.resolveAgent` **且** `commands` / `goals` | 两个服务都是 agent 作用域的，会话的实时 agent 就是桥；profile 没有它们时 `dsh_info.toolAvailability` 会把这三个工具报成不可用，每次调用也会点名缺少的服务与提供它的 bundle |
| `workspace_*` | `workspaceRegistry` | 常规 profile 由 base bundle 提供 |
| `file_*` | `fs` | 部署的沙箱策略照样生效；`file_read_image` 还需要受支持的图片格式 |
| `shell_*` | `shell` | `shell_run` 有 `run()` 用 `run()`、否则 `execute()`；后台任务需要 `start()` 或 `execute()` |
| `dsh_tool_list` / `dsh_tool_call` | `tools` **且** `sessionController.resolveAgent` | `dsh_tool_call` 会自动识别宿主的工具执行契约（≤0.1.7 的单调用、0.2.2+ 的批量）；allow-list 叠加在会话自身策略之上 |
| 用量里的金额 | `costMeter` | 第三方价格插件（`dsh-cost-meter`）；默认没有，回复会说明 |
| `approval.policy: "allow"` | `approval` **且** 能解析出 agent | 缺失时 create/fork 回复带 `approvalPolicyError` |
| `http.mountOnWebServer` | `webServer` | 插件等待它出现再挂载；等待期间 `dsh_info.mountNote` 会说明 |

## 兼容性

- **Harness** ≥ `0.1.5-rc.1`，声明为 `peerDependencies["@deepseek-ai/dsh"]: ">=0.1.5-rc.1"`，
  不封顶。DSH 的插件加载器会直接从 manifest 里读出这个范围，在插件被 import **之前**就拿它和
  唯一那个运行时版本做 semver 比对（预发布版也参与比对）；不兼容的安装会被拒载，除非宿主显式
  给出精确版本豁免（`dsh plugin allow-version`）。
- **Node** `^22.19.0 || >=24.0.0`。
- **两种 MCP 协议时代。** 同一个 URL 同时服务现代 2026-07-28 的逐请求协议（`server/discover`、请求自包含）
  与 2025 时代的 Streamable HTTP 流程（`initialize` → `Mcp-Session-Id`，之后是有状态的
  `POST`/`GET`/`DELETE`）。从不接收会话 id 的 2025 客户端保持此前的 stateless 服务不变，其中
  `GET`/`DELETE` 回答 `405`；只有有状态会话的 `GET` 才是推送通道。有状态会话上限 8 个、静默 30 分钟后
  关闭（被淘汰的客户端会在 `404` 上重新 initialize），并且服务端不实现可恢复性：刻意不做
  `Last-Event-ID` 重放，因为每条通知都不携带负载，重连的客户端重新读一次资源即可。随包的
  `bin/mcp-stdio.mjs` 走同一套有状态流程，并把流上的帧转发到 stdout。
- `@deepseek-ai/dsh` 这个 peer 声明为**可选**，纯粹是为了不让 `dsh plugin add` 为了满足它就把
  一整个 harness 装进每个 profile。可选只影响安装行为——DSH 的兼容性检查不看
  `peerDependenciesMeta`，只读 `peerDependencies`，所以上面那条版本校验照样生效，一条都不少。
- **设置模型。** 已针对 `dsh 0.2.0-rc.2` 验证：它的 settings 服务换掉了本插件最初面向的 0.1.x
  API——`settings.installSection` 已不存在，命名空间改由 entry 自己的 `Config` 按 Loader 行 id
  投影，且只有 `meta.volatile` 字段可编辑；volatile 写入直接提交进运行中的引用，不重挂载。因此
  宿主半边不再做任何注册，每次读取都通过 `plainConfig()` 解出实时值，唯一保留的 settings 调用是
  `configure({ auto: false }, ctx.fiber)`（本插件自带页面）。**面板需要 0.2 的设置模型**；在
  0.1.x 运行时上端点仍按配置文件正常运行，但没有面板——那种运行时只会为「插件通过已移除的那个
  调用注册过的命名空间」投影表单。
- **插件页的入口同样是可选的。** 只有插件页声明了 `plugins.bundle.config` 插槽、并且这一项的配置
  表单正在被提供时，浏览器半边才会注册那个单元格；宿主插件页没有该插槽时不显示配置单元格，设置页
  入口照常工作。这个插槽按 bundle 的包名派发，所以 key 必须是包名——写成别的值不会报错，只是静默
  地什么都不渲染。
- **0.2.2 的工具执行契约会自动识别。** DSH 0.2.2 把 `ctx.tools.execute` 从"单调用输入/输出"换成了
  批量契约（输入是带 JSON 字符串参数的原始调用，输出是一个 `{ results }` 批），这会让
  `dsh_tool_call` 直接以 "Tool batch execution failed" 失败，而 `dsh_tool_list` 一直正常。驱动现在
  靠 `tools.resolve`（与批量执行器同版发布）区分两种形状，按对应信封发送一次调用并解包结果，因此
  同一份构建在 ≤0.1.7 与 0.2.2+ 上都能用；allow-list 与作用域检查在这两条路径之前执行。
- **0.2.2 移除了 `sessionController.inspect`。** 日志读取优先用 `sessionQuery`，≤0.1.7 上仍用
  `inspect`，0.2.2 上回退到控制器的 `events` 消息对齐分页——这对"现在开着什么"和对话记录都够用，
  只是有界分页在很长的日志上覆盖得少一些。用量需要整份日志，并且刻意不用分页读取，因为那会悄悄
  少算：没有 `sessionQuery`（或 ≤0.1.7 的 `inspect`）时，它会报明确的能力错误，而不是 `TypeError`。
  `session_search` 在随包发布的 Desktop profile 上依旧不可用：`session-query` 索引配的是
  `openAt: "never"`，工具会解释这一点而不是假装搜索过。
- **Worktree（Git）。** `worktree_create`、`worktree_restore` 与 `session_create { worktree }` 需要
  `ctx.worktrees`，首次验证于 DSH `0.2.2-rc.1`，由 Desktop/Web 组合的 experimental forge bundle
  （`@deepseek-ai/dsh-experimental-forge-bundle`）提供。更老或更裸的 profile 上，worktree 工具会在
  `dsh_info.toolAvailability` 里被报成不可用，`session_create { worktree }` 在创建会话之前就被拒绝；
  端点其余部分不变。只要有 projection 读取来源，`session_status.workingDirectory` 与
  `session_list { includeWorktree }` 在没有 forge bundle 时也能用；没有读取来源时这两个字段会被
  省略，而不是猜一个值。
- **用量需要会话日志。** token 数字经 `sessionQuery`（优先）或 ≤0.1.7 上的 `sessionController.inspect`
  从持久日志折出；0.2.2 移除了 `inspect`，并且刻意不用它那个有界 `events` 分页来算用量（会少算），
  所以没有 `sessionQuery` 的 0.2.2 profile 会报 `tokenUsage: false`。`dsh_info` 把这一点报成
  `tokenUsage`。两者都没有时，`session_prompt` 的回复会带
  `usageUnavailable` 和原因，而不是假装这一轮没花钱；会话工具照常可用；带 `sessionId` 的
  `session_usage` 会返回一行 `error`（其总量不含它）；不带 `sessionId` 时只报本端点自己创建的
  会话（或给出解释的空报告），而 `all: true` 因为需要枚举会话，仍会报能力缺失错误。钱还需要
  第三方 `dsh-cost-meter`，`dsh_info` 报成 `costMeter`。
- **没有其它硬 `@deepseek-ai/*` 依赖。** 除上面这个版本闸门，本包的其它能力都通过
  `ctx.get(name)` 做结构化解析。唯一的例外是 `@deepseek-ai/schemastery`，作为 peer 直接 import：
  DSH 里没有免 schemastery 的设置表单路径。
