# One Code

[中文指南](README.zh-CN.md) · [One LSP server](https://github.com/polymorphicat/one-lsp/tree/dev) · [Language comparisons](https://github.com/polymorphicat/one-lsp/blob/dev/docs/language-features.md) · [Report a problem](https://github.com/polymorphicat/one-code/issues/new/choose)

[One Code](vscode-client) brings navigation, references, rename, completion and diagnostics to mixed-language projects in VS Code. One lightweight VSIX works on all supported platforms. It enables navigation and includes snippets for all 27 languages by default. It also manages a separate local server. Trusted windows share saved-file indexes and keep unsaved edits separate. The service exits 30 seconds after the last workspace or read-only snapshot disconnects.

**Developer preview · Extension 0.29.0 · Server 0.29.0 · Windows, macOS and Linux**

**Ruby, R, Swift, SQL, PowerShell, Perl, Elixir, Haskell, Julia and Clojure** are enabled by default with One LSP 0.29.0 or later. The VSIX checks downloads against the six pinned 0.29.0 archives. If the status bar still shows an older server, run **One Code: Update Server** for the default installation or **One Code: Select Installed Server** for a separate installation.

See the [coverage of the ten new languages](https://github.com/polymorphicat/one-lsp/blob/main/docs/language-preview.md) for supported jumps, syntax diagnostics and limits on rename. Existing language selections, including an explicit empty list, survive upgrades.

Compare completion, formatting, response times and memory by language in the [real-project benchmarks](https://github.com/polymorphicat/one-lsp/blob/dev/docs/editing-026.md).

**Coding agents** · [Connect Codex or Claude Code with ACP](acp/README.md). Start a trusted adapter only when requested, ask about a selected snippet and review tool permissions in the same VSIX.

## Install one extension

1. Use the same VSIX on Windows, macOS and Linux. Run **Extensions: Install from VSIX...** and reload the window. The extension ID is `polymorphicat.one-code`.
2. Open a supported file in a trusted workspace. The extension looks for an installed server first. If missing, it asks before downloading a [release ZIP](https://github.com/polymorphicat/one-lsp/releases) for the extension host. It checks the archive against the SHA-256 in the extension, verifies the version and runs a self-test before installing. You can also run **One Code: Install Server**.
3. Click **One Code** in the status bar to see the file status, index progress, server version, PID and memory.

| Platform | Default executable |
| --- | --- |
| Windows x64 / arm64 | `%LOCALAPPDATA%\one-lsp\one-lsp.exe` |
| macOS and Linux x64 / arm64 | `~/.local/share/one-lsp/one-lsp` |

Set `one-lsp.serverDownload` in user settings to `ask` (default), `automatic` or `never`. A working local installation needs no download. If the release is unavailable, build the server locally with `./install.sh --server-only` or extract the verified ZIP with its notices.

Use **One Code: Select Installed Server** to associate an external executable. Only user settings can specify `one-lsp.serverPath`. If an override is invalid, correct it or clear it before retrying. Startup is on demand. [Optional per-user registration](vscode-client/README.md#manage-the-shared-server) is available for launchd, systemd and Windows Task Scheduler.

**Moving from One LSP?** Uninstall the older language packs and One LSP Server extension, then remove the old `polymorphicat.one-lsp` client and any copies from another publisher. Install `polymorphicat.one-code` and reload. Keep the existing server and `one-lsp.*` settings.

## Install from source on macOS or Linux

Use Git, VS Code 1.82+ with the `code` command, Node.js 22+, npm and unzip. Building the optional standalone server locally also requires Go 1.26+ and a C compiler. For embedded Rust analysis in a local server build, install Cargo, rustc 1.98+ and rust-src. The first build downloads dependencies. The installer synchronizes the [server submodule](vendor/one-lsp) to its pinned revision when it is safe to do so.

```sh
git clone --branch dev https://github.com/polymorphicat/one-code.git
cd one-code
./install.sh
```

| Command | Result |
| --- | --- |
| `./install.sh` | Install the universal extension with all 27 languages enabled |
| `./install.sh go java kotlin` | Install the same extension with three languages initially enabled |
| `./install.sh --server-only` | Install or update the standalone executable without VS Code |
| `npm run vsix` | Build `one-code.vsix` for all supported hosts without installing it |

To limit navigation, set `one-lsp.bundledLanguages` in **user settings** and reload the window. An explicit list, including `[]`, survives upgrades. Reset the setting to inherit the defaults. The standard VSIX enables these 27 language IDs.

- `go java kotlin typescript javascript python c cpp rust csharp php shellscript scala zig lua dart groovy`
- `ruby r swift sql powershell perl elixir haskell julia clojure`

The [ten new languages](vscode-client/README.md#language-coverage) support navigation by file extension, even in plain text. One Code supplies basic Elixir and Haskell grammars and editing configurations. The other eight use the grammars and configurations built into VS Code. Snippets are available in the corresponding editor language mode.

[Groovy](extensions/groovy) covers sources and `Jenkinsfile`. Gradle Groovy build files use the JVM build index. Kotlin includes Gradle KTS, TypeScript includes TSX, JavaScript includes JSX and Scala includes sbt. Static syntax and snippets remain available.

## Make a first jump

1. Reload existing VS Code windows. Open the example with `code vendor/one-lsp/examples/rpc`. Review the files before trusting the folder.
2. Open `checkout/client.go` and click **One Code** in the status bar. Confirm the file has been parsed and inspect index progress and memory.
3. Press **F12 on the RPC comment** above `http.Get`. You should reach `Catalog.item` in `catalog/Catalog.kt`. From the RPC comment above `pricing.quote`, jump to `Quote` in `pricing/server.go`. No application server is required.

Use **Shift+F12** for references and **F2** for rename. Preview edits before applying them. Some checks cover only selected constructs. Other enabled extensions such as Go or the built-in TypeScript service can also provide navigation. Syntax coloring alone does not identify the active language server.

## Choose the interface language

Use **Configure Display Language** in VS Code, then reload the window. The extension follows the window language. It supports English, 简体中文, Español, Português (Brasil), 日本語 and Deutsch. Unsupported languages fall back to English. Raw compiler output and build logs may use their original languages.

## Update, verify or remove

For a source installation, run `git pull --ff-only` and `./install.sh` in One Code, then reload VS Code. The extension keeps the installed server until you confirm **One Code: Update Server**. A compatible client reconnects after a running upgrade. Update external installations through their original channel. [How sessions and versions work](https://github.com/polymorphicat/one-lsp/blob/dev/docs/sessions.md).

```sh
"$HOME/.local/share/one-lsp/one-lsp" --version
"$HOME/.local/share/one-lsp/one-lsp" service status
```

To remove the shared installation as well, close other clients and run **One Code: Uninstall Server** in a trusted window before uninstalling the extension. This unregisters the service and removes the default executable. The [cache](https://github.com/polymorphicat/one-lsp/blob/dev/docs/index-cache.md) and external executables stay in place. Removing the extension alone leaves the server available to other clients.

## Verify the package without an editor

Run `./scripts/verify-package.sh` in a clean `dev` checkout on Apple Silicon (macOS 13+, native arm64 shell) or Linux x86-64. Use the tools above including Go, Cargo, Rust and Python 3. The script builds a universal VSIX and a separate local server ZIP to exercise installation in a temporary home. It checks the download prompt, archive validation, local reuse, a live upgrade, shared Kotlin navigation, separate workspace and snapshot sessions, release on disconnect and unsaved JS/TS edits. A successful run ends with `PASS`, the platform, version and both commit IDs. Build caches may persist.

To check the exact published files, unzip `one-code.vsix` into an empty directory and run `node scripts/test-server-download.cjs /path/to/unpacked-vsix`. Add a local release ZIP as the second argument to test its pinned checksum and installation without a network connection.

## Libraries and development

- The [Web library](README.zh-CN.md#web) provides Kotlin tokenization and revision-scoped navigation. The [optional Node review module](server/README.md) handles local Git material and merge previews. Neither is required to install the editor extension.
- [Contributing](CONTRIBUTING.md) · [Trust and downloads](SECURITY.md) · [Preview checklist](https://github.com/polymorphicat/one-lsp/blob/dev/docs/public-preview.md)
- [MIT](LICENSE) covers One Code's own work. See [credits and third-party notices](THIRD_PARTY.md) for upstream libraries, interfaces and tools.
