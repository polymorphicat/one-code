// Enable one language (or just Core) in the same mixed project. Prove that
// disabled languages have neither snippets nor definition providers.
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const vscode = require('vscode');

exports.run = async () => {
  const current = process.env.ONE_CODE_TEST_LANGUAGE;
  const root = vscode.workspace.workspaceFolders[0].uri;
  const execute = vscode.commands.executeCommand;
  const files = [
    ['go', 'main.go', 'gofunc'],
    ['java', 'Solo.java', 'jmethod'],
    ['kotlin', 'Script.kts', 'kmain'],
  ];
  const running = async () => (await vscode.commands.getCommands()).includes('one-lsp.openRPC');
  for (const [id, name, snippet] of files.sort(([a],[b]) => Number(a === current) - Number(b === current))) {
    const enabled = id === current;
    assert.equal(!!vscode.extensions.getExtension('polymorphicat.one-code-' + id), enabled, id);
    const uri = vscode.Uri.joinPath(root, name);
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    if (enabled) {
      for (let i = 0; !(await running()) && i < 100; i++) await delay(100);
      await vscode.extensions.getExtension('polymorphicat.one-lsp').activate();
    }
    assert.equal(await running(), enabled, name + ' triggered the wrong server state');
    const pos = doc.positionAt(doc.getText().lastIndexOf('greet()'));
    const defs = await execute('vscode.executeDefinitionProvider', uri, pos);
    assert.equal(defs.some(d => (d.uri || d.targetUri).toString() === uri.toString()), enabled, name);
    const entries = await execute('vscode.executeCompletionItemProvider', uri, doc.positionAt(doc.getText().length));
    assert.equal(entries.items.some(i => (i.label.label || i.label) === snippet), enabled, snippet);
  }
  // After the server starts, a disabled file must still have no navigation.
  for (const [id,name] of files) {
    if (id === current) continue;
    const uri = vscode.Uri.joinPath(root, name);
    const doc = await vscode.workspace.openTextDocument(uri);
    assert.deepEqual(await execute('vscode.executeDefinitionProvider', uri,
      doc.positionAt(doc.getText().lastIndexOf('greet()'))), [], name);
  }
  if (current === 'kotlin' && process.env.ONE_LSP_TEST_SOURCES) {
    const test = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, 'src/test/kotlin/demo/GreeterTest.kt'));
    await require('./imports-host.cjs').check(test);
  }
  console.log('PASS isolated', current);
};
