# dsh-gitbash

A DeepSeek Harness plugin that runs the `bash` tool through **Git Bash** on Windows instead of PowerShell. Presets that use `tool-pwsh` (`standard`, `cordis`, `ptc`) switch to Git Bash, while `chat` stays shell-free and `minimal` keeps its persistent `pwsh` terminal.

English | [中文](README.zh.md)

## What it does

- Runs commands through Git Bash and keeps the official `bash` tool, so background jobs, timeouts, sandbox escalation and exit codes keep working.
- Replaces `tool-pwsh` (and its prompt guidance) in `standard`, `cordis`, `ptc`, and non-preset compositions while keeping `chat` and `minimal` isolated; disabling the bundle restores the shipped PowerShell stack.
- Implements DSH 0.3.0 `ShellExecutor.program` reporting and suppresses local Git Bash prompt hints when targeting a remote execution host.
- Auto-detects Git for Windows, skipping WSL `WindowsApps` aliases.

## Requirements

- Windows 10/11 with [Git for Windows](https://gitforwindows.org/).
- DeepSeek Harness `>= 0.2.2-rc.3` with the Web GUI.

## Install

1. **Plugins → Add plugin**, enter `github:Shingwha/dsh-gitbash`, and confirm.
2. Refresh the page once so the settings form loads.

A packed tarball (`npm pack`) works too; pass its absolute path to **Add plugin**. Do not install the directory itself: pnpm links it and the DSH `@deepseek-ai/*` packages will not resolve.

Verify with `uname -s` in a new session: it should report `MINGW64_NT-...`, and `pwsh` should be gone.

## Configuration

Open **Plugins → Git Bash**. Edit the fields, then press **Save**; saved values apply to new commands, and prompt changes apply from the next step. Use the plugin page's own switch to enable or disable the bundle.

| Field | Default | Meaning |
|---|---|---|
| `bashPath` | empty | Absolute path to `bash.exe`. Empty auto-detects `Program Files\Git\bin`, `Program Files (x86)\Git\bin`, `LocalAppData\Programs\Git\bin`, then PATH-derived installs. |
| `timeoutMs` | `120000` | Default foreground timeout. Per-call overrides are capped at 600000 ms. |
| `maxOutputBytes` | `64000` | Per-stream in-memory output cap, in bytes; larger output spills to a temporary file. |
| `promptHint` | `true` | Adds a short Git Bash guidance section to the system prompt. |

## Confined sessions

Git Bash (MSYS2/Cygwin) cannot start under Windows `read-only` / `workspace-write`: DSH's Low-integrity restricted token denies Cygwin's `\BaseNamedObjects` directory object and signal named pipe. For workspace edits without prompts, use the built-in file tools (`read`, `write`, `edit`, `apply_patch`), or enable DSH's official **Auto** permission preset (`@deepseek-ai/dsh-experimental-auto-review`) / switch to Full Access when running Git Bash commands. This is a Windows sandbox limitation, not a plugin setting; see [docs/DETAIL.md](docs/DETAIL.md).

## Uninstall

Disable the bundle on the Plugins page: the patch drops, `pwsh` returns, and `bash` disappears. No other state is touched.

## Development

Edit the sources, run `npm run check`, then `npm pack` and install the tarball to test. Bump `version` for each install.

## License

MIT — see [LICENSE](LICENSE).
