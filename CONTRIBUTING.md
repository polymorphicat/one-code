# Contributing

Target **dev**. Keep language packs independent and static. The VS Code client and its commands live in [One LSP Core](https://github.com/polymorphicat/one-lsp/tree/dev/vscode). Update the pinned submodule only after its commit is available to users.

Run local checks with Node 24. These commands do not require starting an editor.

```sh
npm ci --ignore-scripts
npm test
npm run vsix:languages -- kotlin
npm --prefix server ci --ignore-scripts
npm --prefix server test
```

If Web dependencies change, run `npm run notices` and review [the credits](THIRD_PARTY.md). For packs, check the extension ID, license, translated descriptions, example snippets and the contents of the generated archive. Include the commands and results in your pull request. For sensitive reports see [SECURITY.md](SECURITY.md).
