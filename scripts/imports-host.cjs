// Optional offline checks after running one-lsp sync-sources on the examples.
const assert = require('node:assert/strict');
const vscode = require('vscode');

exports.check = async doc => {
  const execute = vscode.commands.executeCommand;
  await vscode.window.showTextDocument(doc);
  const source = { Test: 'Annotations.kt', assertEquals: 'Assertions.kt' };
  for (const [line, text] of doc.getText().split('\n').entries()) {
    if (!text.startsWith('import ')) continue;
    const name = text.split('.').at(-1);
    const file = source[name] || name + '.java';
    for (const character of [7, text.lastIndexOf('.') + 1]) {
      const defs = await execute('vscode.executeDefinitionProvider', doc.uri, new vscode.Position(line, character));
      assert.equal(defs.length, name === 'assertEquals' ? 3 : 1, text);
      for (const def of defs) {
        const uri = def.uri || def.targetUri;
        assert.equal(uri.scheme, 'one-lsp');
        assert(uri.path.startsWith('/sources/') && uri.path.endsWith('/' + file), uri.toString());
        const target = await vscode.workspace.openTextDocument(uri);
        const range = def.range || def.targetSelectionRange;
        assert.equal(target.getText(range), name);
        const refs = await execute('vscode.executeReferenceProvider', uri, range.start);
        assert(refs.some(r => r.uri.toString() === doc.uri.toString() && r.range.start.line === line), text);
      }
    }
    console.log('PASS import', name, '→', file);
  }
};
