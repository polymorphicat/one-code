# Contributing

Target **dev**. Keep language packs independent and static. This repository owns [One LSP Client](vscode-client), the [Server installer extension](vscode-server) and the VSIX build. Keep all six message catalogs in sync. The [pinned One LSP submodule](vendor/one-lsp) owns the native executable and protocol tests. Update the pinned submodule only after its commit is available to users.

Run local checks with Node 24. These commands do not require starting an editor.

```sh
npm ci --ignore-scripts
npm test
npm run vsix -- --client-only
npm run vsix:languages -- kotlin
npm --prefix server ci --ignore-scripts
npm --prefix server test
```

If Web dependencies change, run `npm run notices` and review [the credits](THIRD_PARTY.md). For packs, check the extension ID, license, translated descriptions, example snippets and the contents of the generated archive. Include the commands and results in your pull request. For sensitive reports see [SECURITY.md](SECURITY.md).
