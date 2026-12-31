# Contributing

Target **dev**. Keep language packs independent and static. This repository owns the [One LSP extension](vscode-client), its server installer and the single VSIX build. Keep all six message catalogs in sync. The [pinned One LSP submodule](vendor/one-lsp) owns the native executable and protocol tests. Update the pinned submodule only after its commit is available to users.

Run local checks with Node 24. Packaging the universal VSIX needs Git, Node.js, npm and unzip. Only native server builds require Go and a C compiler. These commands do not require starting an editor.

```sh
npm ci --ignore-scripts
npm test
npm run vsix
npm --prefix server ci --ignore-scripts
npm --prefix server test
```

If Web dependencies change, run `npm run notices` and review [the credits](THIRD_PARTY.md). For packs, check the extension ID, license, translated descriptions, example snippets and the contents of the generated archive. Include the commands and results in your pull request. For sensitive reports see [SECURITY.md](SECURITY.md).
