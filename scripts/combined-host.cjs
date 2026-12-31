// VS Code 1.108 test using the disposable mixed project in test-vscode.sh.
const assert = require('node:assert/strict');
const vscode = require('vscode');
const { setTimeout: delay } = require('node:timers/promises');

exports.run = async () => {
  const root = vscode.workspace.workspaceFolders[0].uri;
  const execute = vscode.commands.executeCommand;
  const cases = [
    ['src/main/java/demo/Greeter.java', 'java', ['jmain', 'jmethod']],
    ['main.go', 'go', ['goerr', 'gofunc']],
    ['src/main/kotlin/demo/Main.kt', 'kotlin', ['kdata', 'kmain', 'kwhen']],
    ['Script.kts', 'kotlin', ['kdata', 'kmain', 'kwhen']],
    ['build.gradle.kts', 'kotlin', ['kdata', 'kmain', 'kwhen']],
  ];
  const ext = vscode.extensions.getExtension('polymorphicat.one-code');
  assert(ext);
  for (const id of ['golang.go', 'redhat.java']) {
    assert(!vscode.extensions.getExtension(id), 'Use an isolated profile without ' + id);
  }
  const config = vscode.workspace.getConfiguration('workbench');
  for (const theme of ['Default Light Modern', 'Default Dark Modern']) {
    await config.update('colorTheme', theme, vscode.ConfigurationTarget.Global);
    for (const [name, language, expected] of cases) {
      const uri = vscode.Uri.joinPath(root, name);
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc);
      assert.equal(doc.languageId, language, name);
      // Let the first Java file trigger activation without calling activate().
      for (let i = 0; !ext.isActive && i < 100; i++) await delay(100);
      assert(ext.isActive, 'Opening ' + name + ' did not activate One LSP');
      const tokens = JSON.stringify(await execute('_workbench.captureSyntaxTokens', uri));
      assert(tokens.includes('source.' + language), name + ' has no syntax scope');
      const position = doc.positionAt(doc.getText().length);
      const items = await execute('vscode.executeCompletionItemProvider', uri, position);
      const labels = items.items.filter(i => i.kind === vscode.CompletionItemKind.Snippet)
        .map(i => i.label.label || i.label);
      for (const prefix of expected) {
        assert.equal(labels.filter(label => label === prefix).length, 1, name + ' ' + prefix);
      }
      if (vscode.workspace.isTrusted && ['main.go', 'Script.kts'].includes(name)) {
        const pos = doc.positionAt(doc.getText().lastIndexOf('greet()'));
        const defs = await execute('vscode.executeDefinitionProvider', uri, pos);
        assert(defs.some(d => (d.uri || d.targetUri).toString() === uri.toString()
          && (d.range || d.targetSelectionRange).start.line === 1), name + ' missing definition');
      }
      console.log('PASS', theme, name, language, expected.join(', '));
    }
  }
  await require('./kotlin-host.cjs').run();
  const imports = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, 'Imports.kt'));
  await vscode.window.showTextDocument(imports);
  for (const [query, file] of [['demo.Greeter', 'Greeter.java'], ['Welcome', 'Greeter.java'],
    ['Person', 'Person.kt'], ['welcome', 'Main.kt']]) {
    const pos = imports.positionAt(imports.getText().indexOf(query));
    const defs = await execute('vscode.executeDefinitionProvider', imports.uri, pos);
    assert.equal(defs.length, 1, query);
    assert((defs[0].uri || defs[0].targetUri).path.endsWith('/' + file), query);
  }
  console.log('PASS Kotlin import paths, aliases and top-level functions');
  if (process.env.ONE_CODE_TEST_HOME) await require('./service-host.cjs').run(root);
  console.log('PASS combined host');
};
