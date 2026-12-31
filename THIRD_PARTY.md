# Credits and provenance

[MIT](LICENSE) covers One Code's own work. Each upstream project retains its own license. Keep the relevant notices with redistributed software. The links below credit their authors and do not imply endorsement.

## Editor extensions

- [One LSP](https://github.com/polymorphicat/one-lsp/tree/dev) provides the editor client, language engines and local service. The [submodule](vendor/one-lsp) selects an exact commit. The Client and Server VSIXs each include their own generated `THIRD_PARTY_NOTICES.txt`. See the [upstream credits](https://github.com/polymorphicat/one-lsp/blob/dev/THIRD_PARTY.md) for parsers, Rust libraries, compiler components, language server comparisons and test projects.
- [Visual Studio Code](https://github.com/microsoft/vscode), the [extension API](https://code.visualstudio.com/api), [TextMate grammar conventions](https://macromates.com/manual/en/language_grammars) and [Language Server Protocol](https://microsoft.github.io/language-server-protocol/) define the integration points. Language packs use editor-provided grammars where available.
- One Code supplies the [Kotlin grammar, language configuration and snippets](vscode) and [Scala grammar and configuration](extensions/scala). The [Kotlin provenance file](extensions/kotlin/kotlin-source.json) records the original revision and file hashes. The current MIT grant includes these files. Each language VSIX contains its license. The packs have no runtime npm dependencies.

## Web and review tools

The Web library uses [Shiki](https://github.com/shikijs/shiki), including `@shikijs/engine-javascript` and `@shikijs/types`, and [Shiki's vscode-textmate](https://github.com/shikijs/vscode-textmate), based on Microsoft's [vscode-textmate](https://github.com/microsoft/vscode-textmate). Its dependency tree includes [Oniguruma Parser](https://github.com/slevithan/oniguruma-parser), [Oniguruma To ES](https://github.com/slevithan/oniguruma-to-es), [Regex+](https://github.com/slevithan/regex), [regex-recursion](https://github.com/slevithan/regex-recursion), [regex-utilities](https://github.com/slevithan/regex-utilities) and [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) for hast and unist. See [the locked notices](THIRD_PARTY_NOTICES.txt) for exact versions and upstream copyright statements.

The optional server module uses [Node.js](https://nodejs.org/) and local [Git](https://git-scm.com/). Its [resource interfaces](server/src/resource-port.ts) describe the host contract for Rivetcat’s repository and diff controllers. The earlier Rivetcat resource protocol informed these declarations. Host implementations are distributed separately and retain their own licenses.

Development and comparison tools include [TypeScript](https://github.com/microsoft/TypeScript), [vsce](https://github.com/microsoft/vscode-vsce), [vscode-oniguruma](https://github.com/microsoft/vscode-oniguruma), [vscode-jsonrpc](https://github.com/microsoft/vscode-languageserver-node), [npm](https://github.com/npm/cli) and the VS Code syntax engine. The [Web lockfile](package-lock.json) and [server lockfile](server/package-lock.json) list build, test and transitive packages separately from production dependencies.
