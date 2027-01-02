# One Code

[Installation](https://github.com/polymorphicat/one-code/tree/dev) · [Language coverage](https://github.com/polymorphicat/one-lsp/blob/dev/docs/language-features.md) · [Credits](https://github.com/polymorphicat/one-lsp/blob/dev/THIRD_PARTY.md)

Install the same lightweight VSIX on Windows, macOS or Linux. **One Code** (`polymorphicat.one-code`) enables navigation for 27 languages by default and manages the shared One LSP server for x64 and arm64.

**Migrating from One LSP?** Remove older language packs, the separate One LSP Server extension and the old `polymorphicat.one-lsp` client before installing One Code. You can keep the server executable and the `one-lsp.*` settings.

**Ruby, R, Swift, SQL, PowerShell, Perl, Elixir, Haskell, Julia and Clojure** are enabled by default with One LSP 0.29.0 or later. The VSIX checks downloads against the six pinned 0.29.0 archives. If the status bar still shows an older server, run **One Code: Update Server** for the default installation or **One Code: Select Installed Server** for a separate installation.

For [optional ACP sessions](https://github.com/polymorphicat/one-code/blob/dev/acp/README.md), install a trusted adapter and set its absolute executable in `one-lsp.acpAgents` in user settings. Run **One Code: Ask ACP Agent** or right-click selected code. Agents can execute commands and share data with a provider under your account. No agent starts on file open.

- **First use.** Open a supported file in a trusted workspace or run **One Code: Install Server**. If a server is missing, the extension asks before downloading the matching GitHub release. It verifies the archive, checks the version and runs a self-test. An existing server works offline.
- **Local installations.** The absolute user setting `one-lsp.serverPath` takes priority. Invalid overrides stop discovery. Without an override, the extension checks the per-user directory and common system locations. It never searches the project or its PATH.
- **Shared location.** The default executable is `%LOCALAPPDATA%\one-lsp\one-lsp.exe` on Windows or `~/.local/share/one-lsp/one-lsp` on macOS and Linux. Updating the extension preserves existing installations. Use **One Code: Update Server** to confirm replacement of the default program. Manage custom paths through their original channel.
- **Network access.** The user setting `one-lsp.serverDownload` defaults to `ask`. Use `automatic` to skip the prompt or `never` to block server downloads. The extension checks the archive from [GitHub Releases](https://github.com/polymorphicat/one-lsp/releases) against the SHA-256 pinned for that release and architecture. This request includes no project metadata or source files. For offline use, select an installed executable or extract a verified server ZIP with its notices.
- **Language selection.** Adjust `one-lsp.bundledLanguages` in user settings and reload the window.

Open a supported file in a trusted workspace. Click **One Code** in the status bar to inspect the current document, index activity, server version, PID and memory. If you installed a server after opening a file, run **One Code: Show Status** to retry. Reload the window after changing a path or language setting.

On Windows, macOS and Linux, trusted windows share one local service. Unsaved edits stay in their session. The service exits 30 seconds after the last workspace or snapshot disconnects. Turn off `one-lsp.shareWorkspaceIndex` for a private process. The interface follows the VS Code display language and supports English, 简体中文, Español, Português (Brasil), 日本語 and Deutsch.

## Language coverage

The standard VSIX enables navigation and includes snippets for all 27 languages. It supports `go java kotlin typescript javascript python c cpp rust csharp php shellscript scala zig lua dart groovy` and the ten languages below. These ten support navigation by file extension even in plain text. Use the corresponding editor language mode for snippets. See [support by language](https://github.com/polymorphicat/one-lsp/blob/main/docs/language-preview.md) for static navigation, syntax diagnostics and rename restrictions.

One Code uses built-in VS Code grammars and editing configurations for Ruby, R, Swift, SQL, PowerShell, Perl, Julia and Clojure. It supplies basic Elixir and Haskell highlighting and editing configurations using the standard language IDs. The packaged grammars load installed `source.elixir` and `source.haskell` rules first.

To limit navigation, set `one-lsp.bundledLanguages` in **user settings** and reload. An explicit list replaces the defaults and survives upgrades. Use `[]` to disable navigation or reset the setting to inherit all 27 languages. Standalone clients running directly from source use `one-lsp.navigationLanguages`.

If an older shared service is still running after you select a newer server, let the old process exit after the last client disconnects. You can also set `one-lsp.shareWorkspaceIndex` to `false` and reload to start a dedicated process for this window.

| Language ID / 语言 ID | File extensions / 文件扩展名 | Snippets / 代码片段 |
| --- | --- | --- |
| `ruby` | `.rb` | `rbclass`, `rbdef` |
| `r` | `.R`, `.r` | `rfn`, `rsource` |
| `swift` | `.swift` | `swfn`, `swstruct` |
| `sql` | `.sql` | `sqlselect`, `sqltable` |
| `powershell` | `.ps1`, `.psm1` | `psfn`, `psparam` |
| `perl` | `.pl`, `.pm`, `.t` in `t/` and `xt/` | `plsub`, `pluse` |
| `elixir` | `.ex`, `.exs` | `exdef`, `exmodule` |
| `haskell` | `.hs` | `hsfn`, `hsmodule` |
| `julia` | `.jl` | `jlfn`, `jlmodule` |
| `clojure` | `.clj`, `.cljc` | `cljdefn`, `cljns` |

## Manage the shared server

In a trusted window, open the Command Palette and search for **One Code**.

| One Code command | Effect |
| --- | --- |
| Install Server | Download to the default location or reuse that installation. |
| Update Server | Confirm replacement of the default program with the version specified by this extension. |
| Install and Register Server on Demand | Install, then register with the current user's service manager. |
| Register Installed Server on Demand | Register the default executable without downloading. |
| Select Installed Server | Validate a selected executable, save the user setting `one-lsp.serverPath` and reconnect. |
| Unregister Server | Remove the registration and keep the executable. |
| Uninstall Server | Disconnect this window, unregister and remove the default installation. Keep caches and external executables. |

Registration is optional. macOS uses a LaunchAgent, Linux a static systemd user unit and Windows a scheduled task without a trigger. Signing in does not start One LSP. In shared mode a client requests startup for a supported file when the service is absent. Other clients can call `one-lsp service ensure` before connecting. The last disconnect starts a 30-second idle timeout.

Uninstall stops if another session is active or registration cleanup fails. The client only manages per-user entries for this executable. For a matching custom LaunchAgent or systemd unit named for One LSP it disables the job and preserves the file. Uninstalling a VS Code extension alone leaves the shared server installed. After **Uninstall Server**, this profile skips automatic downloads until you explicitly install or select a server.

## 中文

所有平台使用同一个轻量 One Code 扩展（`polymorphicat.one-code`），默认启用 27 种语言的导航。首次在受信任的工作区打开支持的文件时，扩展会检查用户设置 `one-lsp.serverPath`、当前用户及系统的常见安装位置。路径配置失效时会停止，请修正或清除该设置。没有本机程序时，扩展默认询问是否从 GitHub Releases 下载对应架构的 ZIP，然后对照内置的 SHA-256 校验文件，检查版本并执行自测。

Windows 默认使用 `%LOCALAPPDATA%\one-lsp\one-lsp.exe`，macOS 和 Linux 默认使用 `~/.local/share/one-lsp/one-lsp`。用户设置 `one-lsp.serverDownload` 可选 `ask`、`automatic` 或 `never`。本机已有程序可以离线使用。

请先卸载独立语言扩展、One LSP Server 扩展和旧客户端（包括 `polymorphicat.one-lsp`）。新扩展的 ID 为 `polymorphicat.one-code`。更新扩展不会自动覆盖本机的服务端。用 `one-lsp.bundledLanguages` 选择语言。重载窗口后打开受信任项目中的源文件。点击底栏的 **One Code** 查看文件解析状态、索引进度、版本、PID 和内存占用。如果之前没有找到服务，安装后执行 **One Code: 显示状态** 重试。

来自不同窗口的未保存编辑相互隔离。关闭最后一个工作区和只读快照连接 30 秒后，服务会退出。修改服务路径或语言选择后，请重载窗口。

## 默认语言

[上表](#language-coverage)中的十种语言需要 One LSP 0.29.0 或更高版本，按文件扩展名识别，以纯文本打开也可导航。全部 27 种语言都提供代码片段，切换到相应的语言模式即可使用。上表中 Elixir 和 Haskell 随附基础高亮和编辑配置，沿用标准语言 ID，并优先加载已安装的语法规则。其余八种语言沿用 VS Code 内置语法和配置。

[十种新增语言的能力范围](https://github.com/polymorphicat/one-lsp/blob/main/docs/language-preview.md)包含语法诊断、按语言区分的跳转和部分可唯一确定的导出符号重命名。

在**用户设置**中修改 `one-lsp.bundledLanguages` 后重载窗口即可自选语言。升级时会保留已设置的列表。空列表 `[]` 关闭导航，重置该设置即可恢复全部 27 种语言。直接从源码运行独立客户端时，请改用 `one-lsp.navigationLanguages`。

若状态栏显示旧版本，请执行 **One Code: 更新服务端** 或 **One Code: 关联已安装的服务端**。若选用新版本后旧的共享服务仍在运行，可等所有客户端断开并让旧服务退出。也可将 `one-lsp.shareWorkspaceIndex` 设为 `false`，重载后该窗口会使用独立服务进程。

## 管理共享服务端

在受信任的窗口打开命令面板，搜索 **One Code**。

| 命令 | 作用 |
| --- | --- |
| 安装服务端 | 下载到默认位置，已有安装就复用。 |
| 更新服务端 | 确认后用扩展指定的版本替换默认位置的程序。 |
| 安装服务端并注册按需启动 | 安装完成后向当前用户的系统服务管理器注册。 |
| 为已安装的服务端注册按需启动 | 直接注册默认路径中的程序，无需下载。 |
| 关联已安装的服务端 | 选择并校验本机程序，更新用户设置 `one-lsp.serverPath`，然后重新连接。 |
| 解除服务端注册 | 移除注册并保留程序。 |
| 卸载服务端 | 断开当前窗口，解除注册并删除默认安装。保留缓存和外部程序。 |

普通安装无需注册。可选的按需注册在 macOS 使用 launchd 用户代理，在 Linux 使用 systemd 用户单元，在 Windows 使用没有自动触发器的计划任务。登录时不会启动。共享模式下，打开支持的文件时客户端先检查进程，缺少时才请求启动。其他客户端可以在连接前执行 `one-lsp service ensure`。最后一个连接断开 30 秒后退出。

有其他会话在线或解除注册失败时，会中止卸载。只处理当前用户下指向默认程序的注册项。对于能识别的自建 One LSP 用户代理或 systemd 单元，会停用任务并保留配置文件。单独卸载 VS Code 插件会保留共享服务端。执行“卸载服务端”后，当前 VS Code 配置会暂停自动下载，直到再次执行安装或关联命令。

## 编辑与导航

0.23 在全部 13 种语言上接入 F2。打开受信任工作区，从声明或引用处按 F2 输入新名字，用 Shift+Enter 预览工作区修改。重命名会检查当前会话打开的版本和磁盘索引。普通函数的声明和调用可以跨文件修改，复杂重载、生成代码、别名自身和需要移动文件的类型可能无法重命名。反射或动态调用可能漏掉。只读快照与外部依赖不提供修改。详见[逐语言验证范围](https://github.com/polymorphicat/one-lsp/blob/dev/docs/language-features.md)。

状态栏将 Cargo.toml、Cargo.lock、tsconfig.json 和 jsconfig.json 显示为“配置已同步”，表示当前版本已送达服务器，供项目分析使用。

0.22 新增 TypeScript、JavaScript、Java、Kotlin 类型诊断，Java 和 Kotlin 只覆盖部分基础类型。C 和 C++ 能识别部分不兼容的字面量实参。Rust 可以在本机编译时启用 [rustc 借用检查](https://github.com/polymorphicat/one-lsp/blob/dev/docs/diagnostics.md#借用检查)。点击状态栏可查看最近一次借用检查是否运行，以及输入是否受限。各功能在 One LSP 进程内运行。

0.25 扩充了 13 种语言的上下文补全与格式化，见[真实项目性能对照](https://github.com/polymorphicat/one-lsp/blob/dev/docs/editing-performance.md)。

0.21 支持当前文件高亮、折叠、选区扩展、源码函数签名和 Go 格式化。带内置 Rust 库的服务端支持类型诊断、悬停、补全、参数提示和类型定义。开启 `rust` 后，点击状态栏可查看当前 Rust 分析范围和进程内 Rust 堆占用。首次编译建议安装 rust-src 并在 One LSP 仓库运行 `ONE_LSP_RUST=1 ./install.sh --server-only`。不需要单独启动 rust-analyzer 服务。缺少依赖时会标注分析不完整。

Core 和服务端 0.20 起，在“问题”面板按来源 `one-lsp` 查看语法警告与 Go 错误。Go 支持预览重命名、整理导入及未导入标准库的补全。可在当前窗口的设置 JSON 中指定 `"one-lsp.goBuild": {"tags":["pro"],"mod":"mod","goWork":"off"}`，改为 `{}` 恢复默认。保存设置后自动重新筛选已加载的文件，未保存的编辑仍然保留。

在混合项目中启用调用方和被调用方的语言，即可使用跨语言导航。默认缓存已保存的源码和 JAR 索引。可在用户设置中关闭 `one-lsp.indexCache` 并重载。详情见 [服务端说明](https://github.com/polymorphicat/one-lsp/tree/dev)。

在 Kotlin、KTS 或 Java 的 `import` 路径上按 F12 或 ⌘ 单击。可信项目中会优先用本地源码，必要时按版本下载允许的公开依赖，完成后直接跳转。普通悬停保持离线，按住修饰键预览定义也可能触发下载。没有匹配源码时可查看只读 JAR 签名。

在 `build.gradle.kts` 的 `tasks.test { useJUnitPlatform() }` 中，对 `useJUnitPlatform` 按 F12 可以打开本地 Gradle 源码或签名。底栏显示 **Gradle 离线声明** 时，当前内容仅供参考，未匹配到具体的 Gradle 版本。

在 VS Code 用户设置中用 `one-lsp.sourceDownloadGroups` 指定允许发送到 Maven Central 或 Google Maven 的完整 group ID，或将 `one-lsp.autoDownloadSources` 设为 `false` 关闭自动下载。修改后重载窗口。私有库请用自己的构建工具准备依赖和源码，再执行 **One Code: Reload Classpath**。显式执行 **One Code: Sync Dependencies with Sources from Maven Central and Google Maven** 会尝试同步整个工程，可能将所有依赖坐标发送至公共仓库。

## 加载策略

默认 `one-lsp.indexMode` 为 `onDemand`。启动时先发现文件，打开和导航时加载相关源码，查引用会继续加载调用方。`preload` 在启动时处理全部已启用的源码。修改后重新加载窗口。状态栏的「已解析」表示当前文档已处理，「按需加载 3/40」表示当前输入中的 40 个候选文件已处理 3 个。点击状态栏查看详细覆盖情况。

## 从源码安装和测试

在 [One Code](https://github.com/polymorphicat/one-code/tree/dev) 仓库运行 `./install.sh` 安装跨平台轻量扩展。若希望初始仅启用 Kotlin 和 Java，运行 `./install.sh kotlin java`。

运行 `npm ci --ignore-scripts` 和 `npm test` 测试编辑器接入。运行 `./scripts/verify-package.sh` 在临时目录测试单个 VSIX 和共享服务，无需打开编辑器。
