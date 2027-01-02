# One Code

[English](README.md) · [MIT](LICENSE) · [上游项目和授权](THIRD_PARTY.md)

**开发预览版 · 扩展 0.29.0 · 服务端 0.29.0** 的命令、设置、状态栏和进度提示跟随每个 VS Code 窗口的显示语言。通过 **配置显示语言** 切换中文、英语、西班牙语、葡萄牙语、日语或德语。未支持的语言回退到英语。

One Code 提供 Web 代码视图和 [One Code 扩展](vscode-client)。VS Code 只需安装一个跨平台轻量 VSIX，默认启用 27 种语言的导航，并为每种语言提供代码片段。服务端优先复用本机安装，缺少时再下载。Windows、macOS 与 Linux 上，同一用户的受信任窗口和只读快照客户端共用主进程，各自保留独立会话。最后一个工作区或只读快照断开 30 秒后，服务自动退出，下次使用时按需启动。

**Ruby、R、Swift、SQL、PowerShell、Perl、Elixir、Haskell、Julia 和 Clojure** 默认启用，需要 One LSP 0.29.0 或更高版本。扩展按平台下载 0.29.0，并校验包内固定的 SHA-256。如果状态栏仍显示旧版，请运行 **One Code: 更新服务端** 更新默认安装，或用 **One Code: 关联已安装的服务端** 选择其他安装。

**智能体** · [通过 ACP 接入 Codex 或 Claude Code](acp/README.zh-CN.md)。在同一个扩展里手动启动适配器，发送问题或选区，逐次确认工具请求。

[One Code 服务端模块](server/README.md) 独立构建，供 Node 24 宿主注入存储接口，读取本机 Git、持续更新 Diff 并按固定版本读取历史材料。Web 与 VS Code 扩展无需安装该模块。

查看 [13 个真实工程的补全、格式化、耗时和内存对照](https://github.com/polymorphicat/one-lsp/blob/dev/docs/editing-026.md)。打开对应语言的文件后，在 VS Code 的“使用…格式化文档”中选择 One Code，即可单次验证格式化效果。

## 在 Apple Silicon 上验收

在 macOS 13 以上的原生 arm64 终端运行。需要 Git、Xcode 命令行工具、Go 1.26+、Node.js 22+、npm、unzip、Python 3，以及构建内置 Rust 引擎所需的 Cargo 和 Rust 1.98+。首次编译会下载依赖，可能耗时数分钟。

```bash
git switch dev
git pull --ff-only
./scripts/verify-package.sh
```

请在干净的 One Code 工作区运行。脚本自动同步没有本地修改的子模块，构建一个通用 VSIX 和单独的测试用服务端 ZIP，核对架构及版本，检查下载确认、校验失败、外部安装路径和两个会话共用同一进程时的 Kotlin 跳转，在临时目录验证安装、运行中的服务升级、重新连接、共享工程回收与 JS/TS 未保存编辑。全程通过协议测试，不打开编辑器。退出后保留构建缓存，原有插件和服务不受影响。成功时最后一行显示 `PASS darwin-arm64`、版本和两个提交号。Linux x86-64 也能运行同一套检查。

## 安装 VS Code 扩展

Windows、macOS 和 Linux 使用同一份 VSIX。在扩展面板选择“从 VSIX 安装”，重载窗口。首次在受信任的工作区打开支持的文件时，扩展会优先复用本机程序。未找到时，默认询问是否从 [GitHub Releases](https://github.com/polymorphicat/one-lsp/releases) 下载对应平台的服务端。扩展核对内置的 SHA-256、程序版本和自测结果，再安装到默认位置。也可以手动执行 **One Code: 安装服务端**。

用户设置 `one-lsp.serverDownload` 可选 `ask`（默认）、`automatic` 或 `never`。项目设置无法授权下载。若尚未发布对应版本，可以在本机运行 `./install.sh --server-only` 编译安装，或解压校验过的服务端 ZIP 后关联程序。

从旧版本迁移时，先卸载独立语言扩展、One LSP Server 扩展和旧客户端（包括 `polymorphicat.one-lsp`）。再安装 `polymorphicat.one-code` 并重载。可保留已有的 One LSP 服务端和 `one-lsp.*` 设置。

Windows x64 和 arm64 的默认位置是 `%LOCALAPPDATA%\one-lsp\one-lsp.exe`。macOS 和 Linux 默认安装在 `~/.local/share/one-lsp/one-lsp`。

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

## 在 macOS 和 Linux 上从源码安装

```bash
git clone -b dev https://github.com/polymorphicat/one-code.git
cd one-code
./install.sh
```

| 操作 | 安装内容 |
| --- | --- |
| `./install.sh` | 一个跨平台轻量 VSIX，默认启用 27 种语言 |
| `./install.sh go java kotlin` | 同一个扩展，初始只启用上述三种语言 |
| `./install.sh --server-only` | 直接安装或更新共享程序，无需 VS Code |

执行 **Developer: Reload Window** 使更改生效。在 VS Code 用户设置中用 `one-lsp.bundledLanguages` 调整语言范围。使用外部程序时，通过“关联已安装的服务端”选择绝对路径。若手动配置的 `one-lsp.serverPath` 失效，请先清除或更新该设置，再执行 **One Code: 显示状态**。工作区设置不能指定可执行程序。各语言的检查范围见 [One LSP 诊断说明](https://github.com/polymorphicat/one-lsp/blob/dev/docs/diagnostics.md)。

源码安装客户端需要 macOS 或 Linux、VS Code 1.82+、Git、Node.js 22+、npm 和 unzip。编译服务端另需 Go 1.26+ 和 C 编译器。Mac 可使用 Xcode Command Line Tools。脚本自动同步没有本地修改的 `vendor/one-lsp` 到固定版本。发现未提交内容或未受分支保护的本地提交时会暂停，可用 `git -C vendor/one-lsp status --short` 检查。

本机源码安装时，有 Cargo 和 rustc 1.98+ 会默认内置 rust-analyzer。需要额外启用编译器借用检查时，用下面的命令安装或更新，保留对应工具链。这个选项在 Linux x64 验证过，macOS 待验证。

```sh
rustup toolchain install 1.100.1 --profile minimal --component rust-src --component rustc-dev
RUSTUP_TOOLCHAIN=1.100.1 ONE_LSP_RUSTC=1 ./install.sh --server-only
```

**后续只更新服务端**时，源码用户在 One Code 的 `dev` 分支执行以下命令。使用其他渠道安装服务时，建议继续通过原渠道更新。

```sh
git pull --ff-only
./install.sh --server-only
"$HOME/.local/share/one-lsp/one-lsp" service status
```

脚本先自检再替换服务。正在使用的服务重启后，各 VS Code 窗口会自动重连，恢复未保存内容和文件监听。服务未启动时会在首次使用时拉起。`service status` 显示 PID、服务版本、工作区与快照连接数。PID 可与底栏核对。只读客户端使用独立的快照会话，不共享编辑器缓冲区、索引和 SQLite。详见[全局服务与更新](https://github.com/polymorphicat/one-lsp/tree/dev#全局服务与更新)。

## 默认语言和编辑器资源

标准 VSIX 默认启用下表全部 27 种语言的导航。若只需其中几种，在**用户设置**中修改 `one-lsp.bundledLanguages`，然后重载窗口。升级时会保留已明确设置的列表，包括空列表 `[]`。重置该设置即可恢复默认值。调整导航列表后，编辑器的静态语法和代码片段仍可使用。

| 语言 ID | 文件和功能 |
| --- | --- |
| [`go`](extensions/go) | `.go`，内置 Go 高亮，`gofunc`、`goerr`，接口实现和调用层次 |
| [`java`](extensions/java) | `.java`，内置 Java 高亮，`jmain`、`jmethod`，Spring 和 JAR 导航 |
| [`kotlin`](extensions/kotlin) | `.kt`、`.kts`、`.gradle.kts`，Kotlin 高亮、片段、Gradle 版本目录补全和跳转 |
| [`typescript`](extensions/typescript) | TypeScript、TSX、MTS 和 CTS |
| [`javascript`](extensions/javascript) | JavaScript、JSX、MJS 和 CJS |
| [`python`](extensions/python) | Python 源码和类型存根 |
| [`c`](extensions/c) | C 和共享头文件 |
| [`cpp`](extensions/cpp) | C++ 源码和头文件，包括 .h |
| [`csharp`](extensions/csharp) | C# |
| [`rust`](extensions/rust) | Rust，Cargo.toml 和 Cargo.lock 作为项目输入同步 |
| [`php`](extensions/php) | PHP |
| [`shellscript`](extensions/shellscript) | Shell，.sh 和 .bash |
| [`scala`](extensions/scala) | Scala 和 sbt，含基础高亮 |
| [`zig`](extensions/zig) | `.zig`，含语法高亮和代码片段 |
| [`lua`](extensions/lua) | `.lua`，使用 VS Code 内置语法高亮 |
| [`dart`](extensions/dart) | `.dart`，含语法高亮和代码片段 |
| [`groovy`](extensions/groovy) | `.groovy`、`.gvy`、`.gy`、`.gsh` 和 `Jenkinsfile`，Gradle 的 `.gradle` 文件单独计入构建索引 |
| [`ruby`](extensions/ruby) | Ruby，`.rb`，`rbclass`、`rbdef` |
| [`r`](extensions/r) | R，`.R`、`.r`，`rfn`、`rsource` |
| [`swift`](extensions/swift) | Swift，`.swift`，`swfn`、`swstruct` |
| [`sql`](extensions/sql) | SQL，`.sql`，`sqlselect`、`sqltable` |
| [`powershell`](extensions/powershell) | PowerShell，`.ps1`、`.psm1`，`psfn`、`psparam` |
| [`perl`](extensions/perl) | Perl，`.pl`、`.pm` 以及 `t/` 和 `xt/` 下的 `.t`，`plsub`、`pluse` |
| [`elixir`](extensions/elixir) | Elixir，`.ex`、`.exs`，`exdef`、`exmodule` |
| [`haskell`](extensions/haskell) | Haskell，`.hs`，`hsfn`、`hsmodule` |
| [`julia`](extensions/julia) | Julia，`.jl`，`jlfn`、`jlmodule` |
| [`clojure`](extensions/clojure) | Clojure，`.clj`、`.cljc`，`cljdefn`、`cljns` |

[新增的十种语言](vscode-client/README.md#language-coverage)按文件扩展名识别，以纯文本打开也可导航。Elixir 和 Haskell 随附基础语法高亮和编辑配置，其余八种沿用 VS Code 内置语法和配置。切换到对应的语言模式即可使用代码片段。

在受信任的工作区对函数声明或引用按 **F2**，输入新名称，用 **Shift+Enter** 预览修改。同步编辑由 VS Code 应用。启用多种语言仍然只连接一个服务。生成代码、动态调用和复杂重载的覆盖有限，见[逐语言实测与限制](https://github.com/polymorphicat/one-lsp/blob/dev/docs/language-features.md)。

默认按需加载。底栏的「按需加载 3/40」表示当前工作区的 40 份候选源码中有 3 份已处理。查找引用或全局符号时会继续补齐。要在启动时预加载全部源码，在 VS Code 中把 `one-lsp.indexMode` 设为 `preload` 并重新加载窗口。详情见 [One LSP 按需加载](https://github.com/polymorphicat/one-lsp/blob/dev/docs/on-demand-loading.md)。

打开已启用语言的文件，点击底栏 **One Code** 查看文件解析状态、索引进度、各语言索引占用估算和服务端 RSS。同一版本的已保存源码可跨窗口复用。底栏详情显示共享文件数和本窗口的复用次数。窗口退出会释放其独占索引。未保存的修改仅在各自窗口可见。可在设置中关闭 `one-lsp.shareWorkspaceIndex` 使用独立进程。切换启用状态后重载窗口。只启用 Go 时，核心跳过 JVM 源码与 JAR 索引。普通 KTS 计入 Kotlin，Gradle KTS 另列。受限模式只有静态功能。要单独验证 One LSP 的跳转，可在当前工作区停用其他语言服务，保留内置的 **Go Language Basics** 和 **Java Language Basics**。

跨语言导航需要同时启用调用方和被调用方的语言。源码示例在 `vendor/one-lsp/examples/`。单独打开 `kotlin`，从 `Main.kt` 的 `greet` 跳到 Java，再从 `getName` 跳回 Kotlin 属性。打开 `rpc-external`，从 `checkout/client.go` 跳到 Kotlin Spring 接口，再跟随 gRPC 链接跳回 Go。

在可信工作区直接 ⌘ 单击 Kotlin、KTS 或 Java 的 `import` 路径，或按 F12。以 `kotlin/src/test/kotlin/demo/GreeterTest.kt` 的 `import kotlin.test.Test` 为例，One LSP 会在需要时自动下载对应版本的源码并打开 `Annotations.kt`。底栏会区分 **JAR 源码** 和 **JAR 签名**。按住修饰键预览定义也可能触发下载。

默认只向 Maven Central 或 Google Maven 发送允许的公开依赖坐标。在用户设置中用 `one-lsp.sourceDownloadGroups` 配置完整 group ID 列表，或设 `one-lsp.autoDownloadSources` 为 `false` 关闭自动下载。修改后重载窗口。私有库请使用自己的构建工具，再执行 **One Code: Reload Classpath**。

## Local development

Use the `dev` branch and Node 24. Build, test and package locally. One Code is available under the [MIT License](LICENSE).

```sh
npm ci --ignore-scripts
npm test
npm run vsix                     # one universal VSIX for all supported hosts
./scripts/verify-package.sh      # local protocol and packaging checks
npm run test:host                # isolated VS Code 1.108 integration tests
```

The [extension](vscode-client) and packaging scripts live here. The [One LSP submodule](vendor/one-lsp) provides the native service, standalone installer and protocol fixtures. The build checks its revision. Update the gitlink only after reviewing a new server commit.

To check third-party Kotlin imports too, run `one-lsp sync-sources vendor/one-lsp/examples` once with the pinned server and then `ONE_LSP_TEST_SOURCES=1 npm run test:host`. The first command downloads public dependencies and source JARs. The tests use the local cache.

Run `ONE_LSP_TEST_DOWNLOADS=1 npm run test:host` to test automatic source downloads without a prior sync. This starts with empty temporary caches and contacts Maven Central for the example imports.

The host tests use the local `code` CLI (override with `CODE_CLI`) and VS Code executable (`CODE`). They install one VSIX in disposable profiles, check language selections in isolation and exercise mixed projects with both RPC configurations. The static Kotlin assets under [vscode/](vscode) are shared with the Web library and copied into the extension at packaging time.

## Web

Run `npm pack` to create the local package. Use `isKotlin(path)` and `tokenizeKotlin(text)` from `@polymorphicat/one-code`. Each line contains ordered tokens with a TextMate scope and zero-based UTF-16 offsets [start, end). Extract the original text with slice and render it as text. No HTML is produced. Tokenize each revision separately before applying a diff. Use a worker for large inputs.

The grammar lives in [vscode/syntaxes](vscode/syntaxes). Local tests compare JS and VS Code Oniguruma output on the same samples. Build only locally. No automated publishing or remote workflows.

## Review events

```ts
const origin = { documentKey: opaqueKey, contentVersion: revision, side: 'base' } as const;
const nav = navigation((query, signal) => host.resolve(query, signal));
const hits = await nav.request(symbolQuery(origin, 1, 19, 'greet', 'definition'));
// range [1:19,1:24) in UTF-16. undefined means superseded or cancelled.
```

The host binds each opaque key to a revision, path and access scope. Use one navigation instance per view. Call nav.cancel() on permission change, file change or disposal and clear the host's selection and results. No persistence or network access occurs inside One Code. The browser can skip syntax work using withinSyntaxBudget. The shared runtime dependencies are @shikijs/engine-javascript and @shikijs/vscode-textmate. VS Code Oniguruma and vsce are development dependencies only.
