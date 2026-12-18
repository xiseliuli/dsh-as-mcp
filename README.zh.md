<p align="center">
  <!-- 故意用绝对 URL：npm 从 tarball 渲染 README，不解析相对图片路径，
       写成相对路径在 npm 页面上会是裂图。两个版本是因为 wordmark 是深海军蓝，
       在 GitHub 暗色主题下会看不见。 -->
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/xiseliuli/dsh-as-mcp/main/assets/logo-dark.png">
    <img src="https://raw.githubusercontent.com/xiseliuli/dsh-as-mcp/main/assets/logo-light.png" width="380" alt="dsh-as-mcp">
  </picture>
</p>

<p align="center"><a href="README.md">English</a> | 中文</p>

<p align="center">
  <a href="https://github.com/xiseliuli/dsh-as-mcp/actions/workflows/ci.yml"><img src="https://github.com/xiseliuli/dsh-as-mcp/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/xiseliuli/dsh-as-mcp/releases"><img src="https://img.shields.io/github/v/release/xiseliuli/dsh-as-mcp?label=release&color=2f81f7" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/xiseliuli/dsh-as-mcp?color=3fb950" alt="License: MIT"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%5E22.19.0%20%7C%7C%20%3E%3D24-339933?logo=nodedotjs&logoColor=white" alt="Node"></a>
  <a href="https://modelcontextprotocol.io/"><img src="https://img.shields.io/badge/MCP-server-8B5CF6" alt="MCP 服务"></a>
  <a href="https://github.com/topics/dsh-plugin"><img src="https://img.shields.io/badge/DSH-plugin-4B8BBE" alt="DSH 插件"></a>
</p>

把一个正在运行的 **DeepSeek Harness** 暴露成 **MCP 服务**，让别的 agent —— Claude Code、
Codex、另一个 DSH、CI 任务、你自己写的脚本 —— 都能驱动它：创建工作区、新建会话、把编码
任务交给 DSH 的 agent、读写文件、执行命令。

端点跑在 DSH 宿主进程**内部**，所以通过 MCP 建出来的会话就是真正的 DSH 会话：它实时出现
在 DSH 界面里，跑在 DSH 沙箱中，受和你手敲一样的那套权限策略约束。agent 本身没有任何东西
是被重新实现的。

## 工作原理

```mermaid
flowchart LR
  subgraph clients["任意 MCP 客户端"]
    direction TB
    c1["Claude Code"]
    c2["Codex"]
    c3["另一个 DSH"]
    c4["CI 任务"]
    c5["你自己的脚本"]
  end

  subgraph host["DSH 宿主进程"]
    direction TB
    plugin["dsh-as-mcp<br/>（本插件）"]
    tools["workspace_* · session_*<br/>file_* · shell_* · dsh_tool_*"]
    services["harness 自己的服务<br/>workspace · session · fs · shell"]
    plugin --> tools --> services
  end

  clients -- "Streamable HTTP 或 stdio<br/>bearer token" --> plugin
```

---

## 安装

**从 npm 安装（推荐，已预构建，无需审批构建脚本）：**

```bash
dsh plugin --profile <name> add dsh-as-mcp
```

**从 GitHub Release tarball 安装（同样已预构建）：**

```bash
dsh plugin --profile <name> add \
  https://github.com/xiseliuli/dsh-as-mcp/releases/download/v<version>/dsh-as-mcp-<version>.tgz
```

**从 GitHub 源码安装：**

```bash
dsh plugin --profile <name> add github:xiseliuli/dsh-as-mcp
```

Git 安装会运行 `prepare` 构建 `lib/`，pnpm 默认的供应链保护会让首次执行报
`ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`。在 `~/.dsh/profiles/<name>/pnpm-workspace.yaml`
中批准一次构建即可（适用于 pnpm ≥ 11.19.0，DSH 0.2.1-rc.5+ 已内置）：

```yaml
allowBuilds:
  'dsh-as-mcp@git+https://github.com/xiseliuli/dsh-as-mcp.git': true
  esbuild: true
```

**安装后请重启 DSH**（bundle patch 在启动时读取）。DSH Desktop 分步安装、tarball 缓存注意事项与版本兼容矩阵，见
[DSH Desktop 安装、部署要求与兼容性](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/desktop-install.zh.md)。

---

## 让客户端接进来

每个请求都必须携带 bearer token，按顺序从 `auth.token` → `$DSH_HOME/dsh-as-mcp/token`
（首次运行自动生成，权限 `0600`）读取。默认端点为 `http://127.0.0.1:8790/mcp`。

> **提示：** 在 DSH 中打开 **设置 → MCP 服务**（或插件详情页），顶部可直接一键复制已自动填入真实令牌的客户端配置。

**Streamable HTTP 客户端**（Claude Code、Codex 等）：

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

**仅支持 stdio 的客户端**（使用内置桥）：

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

**Claude Code channel 推送（research preview）** —— 加上 `--channel`，DSH 会话每轮结束时主动推送并唤醒 Claude Code：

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

然后用 `claude --dangerously-load-development-channels server:dsh` 启动 Claude Code（本机回环地址默认直接读取 `$DSH_HOME/dsh-as-mcp/token`，可用 `--channel-scope=owned|all` 控制推送范围）。

接入后先调一次 **`dsh_info`**：它会返回当前启用的工具组、宿主能力探针、可用提供方/预设/模型目录（`includeModels: true`）以及推送频道。

---

## 核心能力一览

`dsh-as-mcp` 提供 **56 个工具**，按组开关——完整参数与说明见
[工具参考、工作树与服务端推送](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/tools.zh.md)。

| 能力分组 | 核心内容 |
| --- | --- |
| **诊断与目录** | `dsh_info` —— 端点状态、宿主能力探针、provider / preset / 模型列表 |
| **工作区** | 工作区增删改查、会话移动与排序 |
| **会话与编排** | 创建、对话（`session_prompt` 支持附带图片、进度推送、取消、steer）、fork、队列、记录查询、Git worktree、斜杠命令、持久目标、定时任务、Forge 差异/变更、subagent、Skill、人工审批 |
| **文件** | `file_read`、`file_read_image`、`file_write`、`file_edit`、`file_list`、`file_delete`、`file_move` |
| **命令** | 前台 `shell_run` 与后台任务管理（`shell_start`、`shell_output`、`shell_kill`、`shell_list`） |
| **Agent 工具直调** | `dsh_tool_list` 与 `dsh_tool_call` —— 直接执行白名单内的 DSH 工具，不消耗模型轮次 |
| **用量与费用** | `session_usage` 以及 `session_prompt` 返回的逐轮/累计 Token 与费用账单（[用量统计](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/usage-accounting.zh.md)） |
| **实时推送** | 通过 MCP 推送传输实时订阅会话事件、助手流式输出、轮次完成与后台任务状态 |

---

## 配置与设置面板

在 DSH Desktop 和 `dsh web` 中打开 **设置 → MCP 服务**（或插件详情页），即可修改端点、令牌、工具开关、会话默认值、上限、审批以及 Agent 工具与 Skill 权限，**所有改动即时生效，无需重启**。

可选扩展能力 —— **纯工具执行模式**（`tools.sessionPrompt: false`）、**第三方插件工具**（`agentTools.includePluginTools`，默认关闭）与**外部调用轨迹回写**（`tools.trace`，默认关闭）—— 均为按需开启，不影响默认用法。

完整 YAML 配置、安全模型与扩展说明见
[配置、设置面板、安全与可选扩展](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/configuration.zh.md)。

---

## 详细文档

| 文档 | 内容 |
| --- | --- |
| [工具参考、工作树与服务端推送](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/tools.zh.md) | 56 个工具完整参数表、Git worktree 隔离、MCP 服务端推送协议 |
| [配置、设置面板、安全与可选扩展](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/configuration.zh.md) | 完整 `cordis.patch.yml` 配置示例、设置面板说明、安全边界与可选扩展 |
| [用量统计](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/usage-accounting.zh.md) | Token 与费用账单格式、计价来源与 subagent 汇总规则 |
| [DSH Desktop 安装、部署要求与兼容性](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/desktop-install.zh.md) | DSH Desktop 分步安装、部署服务依赖与版本兼容矩阵 |
| [设计说明、开发与发布](https://github.com/xiseliuli/dsh-as-mcp/blob/main/docs/guide/development.zh.md) | 设计取舍、本地开发/测试/冒烟脚本、维护者发版与 npm OIDC 发布 |

---

## 许可证

MIT，见 [LICENSE](https://github.com/xiseliuli/dsh-as-mcp/blob/main/LICENSE)。
