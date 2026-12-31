# One Code

[中文指南](README.zh-CN.md) · [One LSP server](https://github.com/polymorphicat/one-lsp/tree/dev) · [Language comparisons](https://github.com/polymorphicat/one-lsp/blob/dev/docs/language-features.md) · [Report a problem](https://github.com/polymorphicat/one-code/issues/new/choose)

Use [One LSP Client](vscode-client) for 13 languages in VS Code. The client reuses an installed server. When missing, it offers a verified download from GitHub Releases. The optional [Server extension](vscode-server) supports offline installation. Trusted windows can share saved-file indexes while keeping unsaved edits separate. The service exits 30 seconds after the last workspace or read-only snapshot disconnects and starts again on demand.

**Developer preview · Client 0.27.4 · Server 0.27.3 · Windows, macOS and Linux**

For completion quality, formatting, response times and memory by language, see [real-project benchmarks](https://github.com/polymorphicat/one-lsp/blob/dev/docs/editing-026.md).

## Use the portable client

Install the Client VSIX with **Extensions → Install from VSIX**. Open a supported file in a trusted local workspace, or run **One LSP: Install Server**. The download is for the platform of the extension host. No Go toolchain or Marketplace Server extension is required. See [installation and privacy](vscode-client/README.md).

| Platform | Default executable |
| --- | --- |
| Windows x64 / arm64 | `%LOCALAPPDATA%\one-lsp\one-lsp.exe` |
| macOS and Linux x64 / arm64 | `~/.local/share/one-lsp/one-lsp` |

Use **One LSP: Select Installed Server** for an external executable or **One LSP: Install and Register Server on Demand** to let launchd, systemd or Windows Task Scheduler handle startup. Registration is optional. Nothing starts at login. [See all six server commands](vscode-client/README.md#manage-the-shared-server), including how to uninstall and unregister.

## Verify the preview without installing it

On Apple Silicon with macOS 13+ or Linux x86-64, run `./scripts/verify-package.sh` from an unmodified checkout on `dev`. Use a native shell, Git, Go 1.26+, a C compiler, Node.js 22+, npm, unzip, Cargo and Rust 1.98+ for the embedded Rust engine. The first build can take several minutes. On macOS use Xcode Command Line Tools and arm64 toolchains.

The script synchronizes a clean submodule to the pinned commit, builds both extensions and the optional independent language packs, and checks the installed server in a temporary home. It tests external and default paths, the installation prompt and two clients navigating Kotlin files using the same PID. It exercises a running upgrade, reconnects, separate editor and review sessions, workspace release, and live JS and TS edits over LSP. It leaves your normal service and editor profile alone. A successful run ends with `PASS`, the platform, version and both commit IDs. Build caches may persist.

## Install from source on macOS or Linux

Use Git, VS Code 1.82+ with the `code` command, Node.js 22+, npm and unzip. Building the server also requires Go 1.26+ and a C compiler. Xcode Command Line Tools provide the compiler on macOS. The first build downloads dependencies. Clone the repository so the installer can fetch the pinned server submodule.

```sh
git clone --branch dev https://github.com/polymorphicat/one-code.git
cd one-code
./install.sh --client-only
```

| Command | What it installs |
| --- | --- |
| `./install.sh` or `./install.sh --client-only` | One LSP Client with all 13 language assets, with server discovery and download on demand |
| `./install.sh --with-server` | Both independent VS Code extensions |
| `./install.sh --server-vsix` | Only the One LSP Server extension |
| `./install.sh --server-only` | Install or update the standalone executable without VS Code |
| `./install.sh --all` or `./install.sh go java kotlin` | Modular client with separate language packs, using an existing server |

Client uses the ID `polymorphicat.one-lsp`. If you installed a previous publisher’s version, disable or uninstall those extensions before enabling these copies. You can keep the existing standalone server. Downloads never replace an existing installation. For another location, set `one-lsp.serverPath` to an absolute path in VS Code user settings. Project settings cannot choose this executable. To retry a missing server, run **One LSP: Show Status**.

The optional Server extension (`polymorphicat.one-lsp-server`) provides a missing executable when requested by the client. It skips provisioning if you already have a default installation or configured a custom path. A Server VSIX update leaves the installed executable alone until you confirm **One LSP Server: Install or Update**. Update externally managed installations through their own channel.

Use `one-lsp.bundledLanguages` to narrow the default client to specific languages. Disable older One Code packs to avoid duplicate snippets. The modular client instead uses separately installed language packs. The two client variants share an extension ID, so choose one.

Available IDs are `go java kotlin typescript javascript python c cpp rust csharp php shellscript scala`. Kotlin includes Gradle KTS, TypeScript includes TSX, JavaScript includes JSX and Scala includes sbt. A partial install keeps other installed packs. For embedded Rust analysis, install Cargo, rustc 1.98+ and rust-src before building.

## Make a first jump

1. Reload existing VS Code windows. Open the example with `code vendor/one-lsp/examples/rpc`. Review the files before trusting the folder.
2. Open `checkout/client.go` and click **One LSP** in the status bar. Confirm the file has been parsed and inspect index progress and memory.
3. Press **F12 on the RPC comment** above `http.Get`. You should reach `Catalog.item` in `catalog/Catalog.kt`. From the RPC comment above `pricing.quote`, jump to `Quote` in `pricing/server.go`. No application server is required.

Use **Shift+F12** for references and **F2** for rename. Preview edits before applying them. Some checks cover only selected constructs. Other enabled extensions such as Go or the built-in TypeScript service can also provide navigation. Syntax coloring alone does not identify the active language server.

## Choose the interface language

Use **Configure Display Language** in VS Code, then reload the window. Client follows the window language. It supports English, 简体中文, Español, Português (Brasil), 日本語 and Deutsch. Unsupported languages fall back to English. Raw compiler output and build logs may use their original languages.

## Update, verify or remove

```sh
git pull --ff-only
./install.sh --client-only
"$HOME/.local/share/one-lsp/one-lsp" --version
"$HOME/.local/share/one-lsp/one-lsp" service status
```

Use the same language selection as your original install when updating just those packages. Both extensions and the language packs are built in this repository. The [pinned One LSP submodule](vendor/one-lsp) provides the server executable, its installer and the protocol tests. It stops if synchronizing would discard local work. Reload each window after extension changes. A compatible shared client reconnects after a server upgrade. [How sessions and versions work](https://github.com/polymorphicat/one-lsp/blob/dev/docs/sessions.md).

To remove the integration, uninstall Client, Server and any One Code language packs in VS Code. This leaves the shared executable and its cache available to other applications. Close clients that may reconnect, then run `"$HOME/.local/share/one-lsp/one-lsp" service stop`. Inspect the installation and [cache directories](https://github.com/polymorphicat/one-lsp/blob/dev/docs/index-cache.md) before deleting anything. Other clients may still depend on them.

## Libraries and development

- The [Web library](README.zh-CN.md#web) provides Kotlin tokenization and revision-scoped navigation. The [optional Node review module](server/README.md) handles local Git material and merge previews. Neither is required to install the editor extensions.
- [Contributing](CONTRIBUTING.md) · [Trust and downloads](SECURITY.md) · [Preview checklist](https://github.com/polymorphicat/one-lsp/blob/dev/docs/public-preview.md)
- [MIT](LICENSE) covers One Code's own work. See [credits and third-party notices](THIRD_PARTY.md) for upstream libraries, interfaces and tools.
