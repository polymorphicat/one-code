# One Code

[中文指南](README.zh-CN.md) · [One LSP server](https://github.com/polymorphicat/one-lsp/tree/dev) · [Language comparisons](https://github.com/polymorphicat/one-lsp/blob/dev/docs/language-features.md) · [Report a problem](https://github.com/polymorphicat/one-code/issues/new/choose)

Install just the VS Code languages you use. Thirteen small language packs share [One LSP Core](https://github.com/polymorphicat/one-lsp/tree/dev/vscode), one local service and one status bar. Trusted windows can share saved-file indexes while keeping unsaved edits separate. The service exits 30 seconds after the last workspace or read-only snapshot disconnects and starts again on demand.

**Developer preview · 0.27.2 · macOS and Linux**

For completion quality, formatting, response times and memory by language, see [real-project benchmarks](https://github.com/polymorphicat/one-lsp/blob/dev/docs/editing-026.md).

## Verify the preview without installing it

On Apple Silicon with macOS 13+ or Linux x86-64, run `./scripts/verify-package.sh` from an unmodified checkout on `dev`. Use a native shell, Git, Go 1.26+, a C compiler, Node.js 22+, npm, unzip, Cargo and Rust 1.98+ for the embedded Rust engine. The first build can take several minutes. On macOS use Xcode Command Line Tools and arm64 toolchains.

The script synchronizes a clean submodule to the pinned commit, packages the Core and 13 language extensions, and checks the installed server in a temporary home. It exercises a running upgrade, reconnects, separate editor and review sessions, workspace release, and live JS and TS edits over LSP. It leaves your normal service and editor profile alone. A successful run ends with `PASS`, the platform, version and both commit IDs. Build caches may persist.

## Install from source

Use Git, VS Code 1.82+ with the `code` command, Go 1.26+, a C compiler, Node.js 22+, npm and unzip. Xcode Command Line Tools provide the compiler on macOS. The first build downloads dependencies. Clone the repository so the installer can fetch the pinned server submodule.

```sh
git clone --branch dev https://github.com/polymorphicat/one-code.git
cd one-code
./install.sh
```

| Command | What it installs |
| --- | --- |
| `./install.sh` | Core, the shared server, Go, Java and Kotlin including KTS |
| `./install.sh --all` | Core, server and all 13 language packs |
| `./install.sh typescript javascript python rust` | Core, server and only the named packs |
| `./install.sh --server-only` | The shared server, without replacing extensions |

Available IDs are `go java kotlin typescript javascript python c cpp rust csharp php shellscript scala`. Kotlin includes Gradle KTS, TypeScript includes TSX, JavaScript includes JSX and Scala includes sbt. A partial install keeps other installed packs. For embedded Rust analysis, install Cargo, rustc 1.98+ and rust-src before building.

## Make a first jump

1. Reload existing VS Code windows. Open the example with `code vendor/one-lsp/examples/rpc`. Review the files before trusting the folder.
2. Open `checkout/client.go` and click **One LSP** in the status bar. Confirm the file has been parsed and inspect index progress and memory.
3. Press **F12 on the RPC comment** above `http.Get`. You should reach `Catalog.item` in `catalog/Catalog.kt`. From the RPC comment above `pricing.quote`, jump to `Quote` in `pricing/server.go`. No application server is required.

Use **Shift+F12** for references and **F2** for rename. Preview edits before applying them. Some checks cover only selected constructs. Other enabled extensions such as Go or the built-in TypeScript service can also provide navigation. Syntax coloring alone does not identify the active language server.

## Choose the interface language

Use **Configure Display Language** in VS Code, then reload the window. Core follows the window language. It supports English, 简体中文, Español, Português (Brasil), 日本語 and Deutsch. Unsupported languages fall back to English. Raw compiler output and build logs may use their original languages.

## Update, verify or remove

```sh
git pull --ff-only
./install.sh --all
"$HOME/.local/share/one-lsp/one-lsp" --version
"$HOME/.local/share/one-lsp/one-lsp" service status
```

Use the same language selection as your original install when updating just those packages. The installer follows the [pinned server commit](vendor/one-lsp). It stops if synchronizing would discard local work. Reload each window after extension changes. A compatible shared client reconnects after a server upgrade. [How sessions and versions work](https://github.com/polymorphicat/one-lsp/blob/dev/docs/sessions.md).

To remove the integration, uninstall the One Code packs and One LSP Core in VS Code. Close clients that may reconnect, then run `"$HOME/.local/share/one-lsp/one-lsp" service stop`. Inspect the installation and [cache directories](https://github.com/polymorphicat/one-lsp/blob/dev/docs/index-cache.md) before deleting anything. Other clients may still depend on them.

## Libraries and development

- The [Web library](README.zh-CN.md#web) provides Kotlin tokenization and revision-scoped navigation. The [optional Node review module](server/README.md) handles local Git material and merge previews. Neither is required to install the editor extensions.
- [Contributing](CONTRIBUTING.md) · [Trust and downloads](SECURITY.md) · [Preview checklist](https://github.com/polymorphicat/one-lsp/blob/dev/docs/public-preview.md)
- [MIT](LICENSE) covers One Code's own work. See [credits and third-party notices](THIRD_PARTY.md) for upstream libraries, interfaces and tools.
