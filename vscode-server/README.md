# One LSP Server

This optional extension (`polymorphicat.one-lsp-server`) installs the local One LSP executable for the current user.
It contributes no language providers. Install [One LSP Client](https://github.com/polymorphicat/one-code/tree/dev/vscode-client) separately for VS Code navigation.

Use this extension for offline installs. Otherwise the Client alone can download a verified server. The client requests provisioning when a trusted workspace needs it. The default target is `~/.local/share/one-lsp/one-lsp` on Unix and `%LOCALAPPDATA%\one-lsp\one-lsp.exe` on Windows. Automatic installation skips existing files and respects a custom `one-lsp.serverPath`. To replace it deliberately, run **One LSP Server: Install or Update**
and confirm. This restarts a running service and disconnects active sessions.

If a package manager or another application manages your server, leave this
extension uninstalled. Removing this extension preserves the shared server and
cache for other local clients. The service starts on demand and exits 30 seconds
after the last workspace or snapshot disconnects.

## 中文

这是可选的服务端安装扩展。可用于离线安装。客户端在受信任的工作区按需调用，仅补装缺失的服务端。联网时，单独安装 Client 即可按需下载。
若已有外部安装的 One LSP，只需安装客户端。要手动替换服务端，请在命令面板执行
**One LSP Server: 安装或更新** 并确认。卸载此扩展会保留其他程序共用的服务端和缓存。
