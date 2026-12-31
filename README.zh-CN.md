# One Code

[English](README.md) · [MIT](LICENSE) · [上游项目和授权](THIRD_PARTY.md)

**0.27.2 开发预览版** 的命令、设置、状态栏和进度提示跟随每个 VS Code 窗口的显示语言。通过 **配置显示语言** 切换中文、英语、西班牙语、葡萄牙语、日语或德语。未支持的语言回退到英语。

One Code 提供 Web 代码视图和 13 个可独立安装的 VS Code 语言扩展。[One LSP Core](https://github.com/polymorphicat/one-lsp/tree/dev/vscode) 负责语言客户端、服务端、命令、状态栏和缓存。macOS 与 Linux 上，同一用户的受信任窗口和只读快照客户端共用主进程，各自保留独立会话。最后一个工作区或只读快照断开 30 秒后，服务自动退出，下次使用时按需启动。

[One Code 服务端模块](server/README.md) 独立构建，供 Node 24 宿主注入 存储接口，读取本机 Git、持续更新 Diff 并按固定版本读取历史材料。Web 与 VS Code 扩展无需安装该模块。

查看 [13 个真实工程的补全、格式化、耗时和内存对照](https://github.com/polymorphicat/one-lsp/blob/dev/docs/editing-026.md)。打开对应语言的文件后，在 VS Code 的“使用…格式化文档”中选择 One LSP，即可单次验证格式化效果。

## 在 Apple Silicon 上验收

在 macOS 13 以上的原生 arm64 终端运行。需要 Git、Xcode 命令行工具、Go 1.26+、Node.js 22+、npm、unzip，以及构建内置 Rust 引擎所需的 Cargo 和 Rust 1.98+。首次编译会下载依赖，可能耗时数分钟。

```bash
git switch dev
git pull --ff-only
./scripts/verify-package.sh
```

请在干净的 One Code 工作区运行。脚本自动同步没有本地修改的子模块，构建核心和 13 个语言包，核对架构及版本，在临时目录验证安装、运行中的服务升级、重新连接、共享工程回收与 JS/TS 未保存编辑。全程通过协议测试，不打开编辑器。退出后保留构建缓存，原有插件和服务不受影响。成功时最后一行显示 `PASS darwin-arm64`、版本和两个提交号。Linux x86-64 也能运行同一套检查。

## 安装 VS Code 扩展

```bash
git clone -b dev https://github.com/polymorphicat/one-code.git
cd one-code
./install.sh
```

已在 `dev` 分支时，更新只需 `git pull --ff-only && ./install.sh`。脚本自动初始化或同步 `vendor/one-lsp` 到当前 One Code 固定的提交。发现本地修改、未跟踪的文件或没有分支等引用保护的本地提交时，脚本会暂停并提示如何保留改动。可以用 `git -C vendor/one-lsp status --short` 检查。

源码安装需要 macOS 或 Linux、VS Code 1.82+、两个仓库的读取权限、Git、Go 1.26+、C 编译器、Node.js 22+、npm 和 unzip。Mac 可使用 Xcode Command Line Tools。使用 macOS 13+ 内测包时，解压后直接在含有 `install.sh` 的目录执行相同命令，无需编译。

| 操作 | 安装内容 |
| --- | --- |
| `./install.sh` | 核心和 Go、Java、Kotlin 三个语言扩展 |
| `./install.sh --all` | 核心和全部 13 个独立语言扩展 |
| `./install.sh typescript javascript python rust` | 核心和指定的四种语言 |
| `./install.sh --server-only` | 只更新共享服务，保留现有扩展 |
| `./install.sh go` | 核心和 Go |
| `./install.sh java kotlin` | 核心和 Java、Kotlin（含 KTS） |
| `./install.sh kotlin` | 核心和 Kotlin（含 KTS） |

指定语言只安装或更新所选包，不卸载或停用其他扩展。首次安装或从旧版迁移到 Core 0.16 后，请在各窗口运行一次 **Developer: Reload Window**。

Core 0.27 可通过语言扩展直接启用全部 13 种语言。已有用户设置 `one-lsp.typescriptNavigation` 和 `one-lsp.navigationLanguages` 仍然生效。若希望彻底停用某种语言，请同时检查用户设置和对应的扩展，再重载窗口。各语言的检查范围见 [One LSP 诊断说明](https://github.com/polymorphicat/one-lsp/blob/dev/docs/diagnostics.md)。

本机源码安装时，有 Cargo 和 rustc 1.98+ 会默认内置 rust-analyzer。需要额外启用编译器借用检查时，用下面的命令安装或更新，保留对应工具链。这个选项在 Linux x64 验证过，macOS 待验证。

```sh
rustup toolchain install 1.100.1 --profile minimal --component rust-src --component rustc-dev
RUSTUP_TOOLCHAIN=1.100.1 ONE_LSP_RUSTC=1 ./install.sh
```

**后续只更新服务端**时，源码用户在 One Code 的 `dev` 分支执行以下命令。Mac 包用户只需在新版解压目录运行第二行。

```sh
git pull --ff-only
./install.sh --server-only
"$HOME/.local/share/one-lsp/one-lsp" service status
```

脚本先自检再替换服务。正在使用的服务重启后，各 VS Code 窗口会自动重连，恢复未保存内容和文件监听。服务未启动时会在首次使用时拉起。`service status` 显示 PID、服务版本、工作区与快照连接数。PID 可与底栏核对。只读客户端使用独立的快照会话，不共享编辑器缓冲区、索引和 SQLite。详见[全局服务与更新](https://github.com/polymorphicat/one-lsp/tree/dev#全局服务与更新)。

**从 0.12 升级**时请安装核心与需要的语言包。原 ID `rivetcat.one-lsp` 升级为共享核心。旧独立语法版 `rivetcat.one-code-kotlin` 原位升级到 Kotlin 语言包。如果以前为避免重复片段停用过它，在扩展面板重新启用即可。离线手动安装时，先通过 **Extensions: Install from VSIX...** 安装本机平台的 `one-lsp-<平台>-<架构>.vsix`，再安装需要的 `one-code-<语言>.vsix`。

| 语言扩展 | 文件和功能 |
| --- | --- |
| [`rivetcat.one-code-go`](extensions/go) | `.go`，内置 Go 高亮，`gofunc`、`goerr`，接口实现和调用层次 |
| [`rivetcat.one-code-java`](extensions/java) | `.java`，内置 Java 高亮，`jmain`、`jmethod`，Spring 和 JAR 导航 |
| [`rivetcat.one-code-kotlin`](extensions/kotlin) | `.kt`、`.kts`、`.gradle.kts`，Kotlin 高亮、片段、Gradle 版本目录补全和跳转 |
| [`rivetcat.one-code-typescript`](extensions/typescript) | TypeScript、TSX、MTS 和 CTS |
| [`rivetcat.one-code-javascript`](extensions/javascript) | JavaScript、JSX、MJS 和 CJS |
| [`rivetcat.one-code-python`](extensions/python) | Python 源码和类型存根 |
| [`rivetcat.one-code-c`](extensions/c) | C 和共享头文件 |
| [`rivetcat.one-code-cpp`](extensions/cpp) | C++ 源码和头文件，包括 .h |
| [`rivetcat.one-code-csharp`](extensions/csharp) | C# |
| [`rivetcat.one-code-rust`](extensions/rust) | Rust，Cargo.toml 和 Cargo.lock 作为项目输入同步 |
| [`rivetcat.one-code-php`](extensions/php) | PHP |
| [`rivetcat.one-code-shellscript`](extensions/shellscript) | Shell，.sh 和 .bash |
| [`rivetcat.one-code-scala`](extensions/scala) | Scala 和 sbt，含基础高亮 |

在受信任的工作区对函数声明或引用按 **F2**，输入新名称，用 **Shift+Enter** 预览修改。同步编辑由 VS Code 应用。打开多个语言包仍然只连接一个服务。生成代码、动态调用和复杂重载的覆盖有限，见[逐语言实测与限制](https://github.com/polymorphicat/one-lsp/blob/dev/docs/language-features.md)。

Core 0.16 默认按需加载。底栏的「按需加载 3/40」表示当前工作区的 40 份候选源码中有 3 份已处理。查找引用或全局符号时会继续补齐。要在启动时预加载全部源码，在 VS Code 中把 `one-lsp.indexMode` 设为 `preload` 并重新加载窗口。升级状态栏和加载配置需要完整安装。详情见 [One LSP 按需加载](https://github.com/polymorphicat/one-lsp/blob/dev/docs/on-demand-loading.md)。

打开已启用语言的文件，点击底栏 **One LSP** 查看文件解析状态、索引进度、各语言索引占用估算和服务端 RSS。同一版本的已保存源码可跨窗口复用。底栏详情显示共享文件数和本窗口的复用次数。窗口退出会释放其独占索引。未保存的修改仅在各自窗口可见。可在设置中关闭 `one-lsp.shareWorkspaceIndex` 使用独立进程。切换启用状态后重载窗口。只启用 Go 时，核心跳过 JVM 源码与 JAR 索引。普通 KTS 计入 Kotlin，Gradle KTS 另列。受限模式只有静态功能。要单独验证 One LSP 的跳转，可在当前工作区停用其他语言服务，保留内置的 **Go Language Basics** 和 **Java Language Basics**。

跨语言导航需要同时启用调用方和被调用方的语言包。源码示例在 `vendor/one-lsp/examples/`，Mac 内测包里位于解压目录。单独打开 `kotlin`，从 `Main.kt` 的 `greet` 跳到 Java，再从 `getName` 跳回 Kotlin 属性。打开 `rpc-external`，从 `checkout/client.go` 跳到 Kotlin Spring 接口，再跟随 gRPC 链接跳回 Go。

在可信工作区直接 ⌘ 单击 Kotlin、KTS 或 Java 的 `import` 路径，或按 F12。以 `kotlin/src/test/kotlin/demo/GreeterTest.kt` 的 `import kotlin.test.Test` 为例，Core 0.13.2 会在需要时自动下载对应版本的源码并打开 `Annotations.kt`。底栏会区分 **JAR 源码** 和 **JAR 签名**。按住修饰键预览定义也可能触发下载。

默认只向 Maven Central 或 Google Maven 发送允许的公开依赖坐标。在用户设置中用 `one-lsp.sourceDownloadGroups` 配置完整 group ID 列表，或设 `one-lsp.autoDownloadSources` 为 `false` 关闭自动下载。修改后重载窗口。私有库请使用自己的构建工具，再执行 **One LSP: Reload Classpath**。

## Local development

Use the `dev` branch and Node 24. Build, test and package locally. One Code is available under the [MIT License](LICENSE).

```sh
npm ci --ignore-scripts
npm test
npm run vsix:languages           # language packs only, no Go build
npm run vsix:languages -- java   # a single portable language VSIX
npm run vsix                     # current platform core plus Go, Java and Kotlin
npm run vsix -- --all            # core plus all 13 language packs
npm run test:host                # isolated VS Code 1.108 integration tests
```

The core is a Git submodule pinned at [vendor/one-lsp](vendor/one-lsp). The build checks its revision and calls its own packaging script. Update the gitlink only after reviewing a new server commit. To develop the core, follow [its instructions](https://github.com/polymorphicat/one-lsp/tree/dev/vscode). No core executable or language client library is bundled inside the language packs.

To check third-party Kotlin imports too, run `one-lsp sync-sources vendor/one-lsp/examples` once with the pinned server and then `ONE_LSP_TEST_SOURCES=1 npm run test:host`. The first command downloads public dependencies and source JARs. The tests use the local cache.

Run `ONE_LSP_TEST_DOWNLOADS=1 npm run test:host` to test automatic source downloads without a prior sync. This starts with empty temporary caches and contacts Maven Central for the example imports.

The host tests use the local `code` CLI (override with `CODE_CLI`) and VS Code executable (`CODE`). They install the default four VSIXs in disposable profiles, check each language in isolation and exercise mixed projects with both RPC configurations. The static Kotlin assets under [vscode/](vscode) are shared with the Web library and copied into the Kotlin VSIX at packaging time. For standalone highlighting without Core use `npm run vsix:syntax`. That legacy syntax-only VSIX uses the same Kotlin ID and cannot coexist with the new Kotlin language extension.

## Web

Run `npm pack` to create the local package. Use `isKotlin(path)` and `tokenizeKotlin(text)` from `@rivetcat/one-code`. Each line contains ordered tokens with a TextMate scope and zero-based UTF-16 offsets [start, end). Extract the original text with slice and render it as text. No HTML is produced. Tokenize each revision separately before applying a diff. Use a worker for large inputs.

The grammar lives in [vscode/syntaxes](vscode/syntaxes). Local tests compare JS and VS Code Oniguruma output on the same samples. Build only locally. No automated publishing or remote workflows.

## Review events

```ts
const origin = { documentKey: opaqueKey, contentVersion: revision, side: 'base' } as const;
const nav = navigation((query, signal) => host.resolve(query, signal));
const hits = await nav.request(symbolQuery(origin, 1, 19, 'greet', 'definition'));
// range [1:19,1:24) in UTF-16. undefined means superseded or cancelled.
```

The host binds each opaque key to a revision, path and access scope. Use one navigation instance per view. Call nav.cancel() on permission change, file change or disposal and clear the host's selection and results. No persistence or network access occurs inside One Code. The browser can skip syntax work using withinSyntaxBudget. The shared runtime dependencies are @shikijs/engine-javascript and @shikijs/vscode-textmate. VS Code Oniguruma and vsce are development dependencies only.
