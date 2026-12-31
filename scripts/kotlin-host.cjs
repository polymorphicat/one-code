const assert = require('node:assert/strict');
const vscode = require('vscode');

// Run against examples/kotlin in an isolated VS Code profile. The static
// contributions must also work when the language client cannot start.
async function checkKotlin(main, host) {
  const execute = vscode.commands.executeCommand;
  const snippets = await execute('vscode.executeCompletionItemProvider', main.uri, main.positionAt(main.getText().length));
  const prefixes = snippets.items.filter(i => i.kind === vscode.CompletionItemKind.Snippet)
    .map(i => i.label.label || i.label).filter(p => ['kdata', 'kmain', 'kwhen'].includes(p)).sort();
  assert.deepEqual(prefixes, ['kdata', 'kmain', 'kwhen']);
  const script = await vscode.workspace.openTextDocument(vscode.Uri.parse('untitled:Sample.kts'));
  assert.equal(script.languageId, 'kotlin');
  const build = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, 'build.gradle.kts'));
  assert.equal(build.languageId, 'kotlin');
  if (!vscode.workspace.isTrusted) {
    const commands = host.packageJSON.contributes.commands.map(c => c.command);
    for (const name of [...commands, 'one-lsp.openRPC']) {
      await assert.rejects(async () => execute(name), /not found|not enabled|not available|not registered|not allowed/i, name);
    }
    const pos = main.positionAt(main.getText().indexOf('greet(person)'));
    assert.deepEqual(await execute('vscode.executeDefinitionProvider', main.uri, pos), []);
  }
}

exports.run = async () => {
  const root = vscode.workspace.workspaceFolders[0].uri;
  const file = name => vscode.Uri.joinPath(root, 'src', name);
  const show = async name => {
    const doc = await vscode.workspace.openTextDocument(file(name));
    await vscode.window.showTextDocument(doc);
    return doc;
  };
  const execute = vscode.commands.executeCommand;
  const pos = (doc, text) => {
    const i = doc.getText().indexOf(text);
    assert(i !== -1, text);
    return doc.positionAt(i);
  };
  const main = await show('main/kotlin/demo/Main.kt');
  const host = vscode.extensions.getExtension('polymorphicat.one-code');
  await host.activate();
  assert.equal(main.languageId, 'kotlin');
  await checkKotlin(main, host);
  if (!vscode.workspace.isTrusted) return;
  assert((await vscode.commands.getCommands()).includes('one-lsp.showStatus'));
  const target = async (doc, query, path) => {
    const defs = await execute('vscode.executeDefinitionProvider', doc.uri, pos(doc, query));
    assert(defs.some(d => (d.uri || d.targetUri).toString() === file(path).toString()), JSON.stringify(defs));
    return show(path);
  };
  const java = await target(main, 'greet(person)', 'main/java/demo/Greeter.java');
  const person = await target(java, 'getName()', 'main/kotlin/demo/Person.kt');
  assert.equal(person.languageId, 'kotlin');
  await vscode.window.showTextDocument(main);
  const refs = await execute('vscode.executeReferenceProvider', main.uri, pos(main, 'welcome('));
  assert(refs.some(r => r.uri.toString() === file('test/kotlin/demo/GreeterTest.kt').toString()), JSON.stringify(refs));
  const script = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, 'build.gradle.kts'));
  await vscode.window.showTextDocument(script);
  assert.equal(script.languageId, 'kotlin');
  const methods = await execute('vscode.executeDefinitionProvider', script.uri, pos(script, 'useJUnitPlatform()'));
  assert.equal(methods.length, 1, JSON.stringify(methods));
  const definition = methods[0];
  const dest = definition.uri || definition.targetUri;
  const range = definition.range || definition.targetSelectionRange;
  assert.equal(dest.scheme, 'one-lsp');
  assert(dest.path.endsWith('/Test.java'), dest.toString());
  const test = await vscode.workspace.openTextDocument(dest);
  assert.equal(test.getText(range), 'useJUnitPlatform');
  assert.match(test.lineAt(range.start).text, /void useJUnitPlatform\(\)/);
  console.log('Gradle Test navigation passed', dest.toString(), range.start.line + 1);
  const toml = vscode.Uri.joinPath(root, 'gradle/libs.versions.toml');
  for (const name of ['libs.kotlin.test', 'libs.plugins.kotlin.jvm']) {
    const alias = await execute('vscode.executeDefinitionProvider', script.uri, pos(script, name));
    assert(alias.some(d => (d.uri || d.targetUri).toString() === toml.toString()), JSON.stringify(alias));
  }
  const entries = await execute('vscode.executeCompletionItemProvider', script.uri, pos(script, 'test)'));
  assert(entries.items.some(item => item.label === 'test'), 'missing libs.kotlin.test completion');
  const catalog = await vscode.workspace.openTextDocument(toml);
  const usages = await execute('vscode.executeReferenceProvider', toml, pos(catalog, 'kotlin-test ='));
  assert(usages.some(r => r.uri.toString() === script.uri.toString()), JSON.stringify(usages));
  console.log('Kotlin → Java → Kotlin, test references and Gradle catalog navigation passed.');
};
