# dsh-gitbash

一个 DeepSeek Harness 插件：在 Windows 上用 **Git Bash** 运行 `bash` 工具，取代 PowerShell。挂载 `tool-pwsh` 的预设（`standard`、`cordis`、`ptc`）切换为 Git Bash，`chat` 保持无 shell，`minimal` 保留自带持久化 `pwsh` 终端。

[English](README.md) | 中文

## 功能

- 通过 Git Bash 执行命令，并复用官方 `bash` 工具；后台任务、超时、沙箱升级和退出码保持不变。
- 替换 `standard`、`cordis`、`ptc` 与无预设组合中的 `tool-pwsh`（并清理其残留提示词），同时保持 `chat` 与 `minimal` 预设隔离；停用插件后完整恢复官方 PowerShell 栈。
- 实现 DSH 0.3.0 的 `ShellExecutor.program` 契约，并在会话切到远程执行主机时自动隐藏本地 Git Bash 提示词。
- 自动探测 Git for Windows，跳过 WSL 的 `WindowsApps` 别名。

## 环境要求

- Windows 10/11，已安装 [Git for Windows](https://gitforwindows.org/)。
- DeepSeek Harness `>= 0.2.2-rc.3`，带 Web GUI。

## 安装

1. **Plugins → Add plugin**，输入 `github:Shingwha/dsh-gitbash` 并确认。
2. 刷新一次页面，让设置表单加载。

也可以 `npm pack` 后把 tarball 的绝对路径传给 **Add plugin**。不要直接选插件目录：pnpm 会装成 link，DSH 内置的 `@deepseek-ai/*` 包无法解析。

验证：在新会话执行 `uname -s`，应输出 `MINGW64_NT-...`，且工具列表里没有 `pwsh`。

## 配置

打开 **Plugins → Git Bash**：修改字段后点「保存」。保存值对新命令生效，提示类修改从下一步生效。启用/停用整个 bundle 用插件页自己的开关。

| 配置 | 默认 | 说明 |
|---|---|---|
| `bashPath` | 空 | `bash.exe` 绝对路径。留空自动探测 `Program Files\Git\bin`、`Program Files (x86)\Git\bin`、`LocalAppData\Programs\Git\bin`，再从 PATH 推导。 |
| `timeoutMs` | `120000` | 默认前台超时；单次调用上限 600000 毫秒。 |
| `maxOutputBytes` | `64000` | 单流内存输出上限（字节）；超出部分溢出写入临时文件。 |
| `promptHint` | `true` | 向系统提示注入 Git Bash 使用说明。 |

## 受限会话

Git Bash（MSYS2/Cygwin）无法在 Windows 的 `read-only` / `workspace-write` 下启动：DSH 的 Low 完整性受限令牌会拒绝 Cygwin 所需的 `\BaseNamedObjects` 目录对象与信号命名管道。工作区文件修改建议直接使用内置文件工具（`read` / `write` / `edit` / `apply_patch`），需要运行 Git Bash 又不想反复弹窗时可启用官方 **Auto** 权限预设（`@deepseek-ai/dsh-experimental-auto-review`）或切到全权会话。这是 Windows 沙箱的限制，不是插件配置项；细节见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)。

## 卸载

在 Plugins 页停用：patch 消失，`pwsh` 恢复，`bash` 消失，不残留其他状态。

## 开发

修改源码后运行 `npm run check`，再 `npm pack` 用 tarball 安装测试；每次安装递增 `version`。

## 许可

MIT —— 见 [LICENSE](LICENSE)。
