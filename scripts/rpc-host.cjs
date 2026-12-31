// Run with VS Code's --extensionTestsPath against examples/rpc or examples/rpc-external.
const vscode = require('vscode');
const assert = require('node:assert/strict');

exports.run = async () => {
  const root = vscode.workspace.workspaceFolders[0].uri;
  const file = name => vscode.Uri.joinPath(root, name);
  const execute = (name, ...args) => vscode.commands.executeCommand(name, ...args);
  const go = await vscode.workspace.openTextDocument(file('checkout/client.go'));
  await vscode.window.showTextDocument(go);
  await vscode.extensions.getExtension('polymorphicat.one-code').activate();
  assert.equal(go.languageId, 'go');

  async function follow(doc, expected, name) {
    const lenses = await execute('vscode.executeCodeLensProvider', doc.uri, 10);
    const lens = lenses.find(l => l.command?.command === 'one-lsp.openRPC');
    assert(lens, 'no RPC lens in ' + doc.uri + ' ' + JSON.stringify(lenses));
    await execute(lens.command.command, ...lens.command.arguments);
    const editor = vscode.window.activeTextEditor;
    assert.equal(editor.document.uri.toString(), file(expected).toString());
    assert.equal(editor.document.getText(editor.selection), name);
    console.log(lens.command.title, '→', expected, name);
    return editor.document;
  }

  const pos = go.positionAt(go.getText().indexOf('Get(endpoint)'));
  const defs = await execute('vscode.executeDefinitionProvider', go.uri, pos);
  assert(defs.some(loc => /\/src\/net\/http\/client\.go$/.test((loc.uri || loc.targetUri).path)));
  const impls = await execute('vscode.executeImplementationProvider', go.uri, pos);
  assert(impls.some(loc => (loc.uri || loc.targetUri).toString() === file('catalog/Catalog.kt').toString()));
  const kt = await follow(go, 'catalog/Catalog.kt', 'item');
  assert.equal(kt.languageId, 'kotlin');
  const refs = await execute('vscode.executeReferenceProvider', kt.uri, vscode.window.activeTextEditor.selection.start);
  assert(refs.some(loc => loc.uri.toString() === go.uri.toString() && loc.range.start.isEqual(pos)));
  if (process.env.ONE_LSP_TEST_SOURCES) await require('./imports-host.cjs').check(kt);
  await follow(kt, 'pricing/server.go', 'Quote');
  await execute('one-lsp.showRPC');
  if (go.getText().includes('// one-lsp:rpc')) {
    await execute('one-lsp.previewRPCBindings');
    const draft = vscode.window.activeTextEditor.document;
    assert(draft.isUntitled && draft.languageId === 'json');
    const json = JSON.parse(draft.getText());
    assert.equal(json.calls.length, 2);
    assert.equal(json.handlers[0].handler, 'pricing.Server.Quote');
    console.log('Verified unsaved migration preview.');
    await execute('workbench.action.revertAndCloseActiveEditor');
  } else {
    const bindings = file('.one-lsp/rpc-bindings.json');
    const doc = await vscode.workspace.openTextDocument(bindings);
    await vscode.window.showTextDocument(doc);
    const index = doc.getText().indexOf('"operation"');
    assert(index > 0);
    // The built-in JSON language server starts on the first JSON document.
    // "arity" isn't in the sample, so it cannot come from word suggestions.
    let suggestions = [];
    for (let i = 0; i < 40; i++) {
      const completions = await execute('vscode.executeCompletionItemProvider', bindings, doc.positionAt(index + 2));
      suggestions = completions.items.map(item => item.label.label || item.label);
      if (suggestions.includes('arity')) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(suggestions.includes('arity'), 'RPC JSON completions unavailable ' + JSON.stringify(suggestions));
    console.log('Verified external bindings and JSON completions.');
  }
  console.log('Passed Go, Spring and gRPC editor checks.');
};
