// Called only from test-vscode.sh with a private HOME and disposable project.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const vscode = require('vscode');

const run = promisify(execFile);
async function until(check, message) {
  for (let i = 0; i < 125; i++) {
    if (await check()) return;
    await delay(100);
  }
  assert.fail(message);
}

exports.run = async root => {
  assert.equal(homedir(), process.env.ONE_CODE_TEST_HOME);
  assert.match(homedir(), /^\/tmp\/one-code-home\./);
  const server = join(homedir(), '.local/share/one-lsp/one-lsp');
  const service = async op => JSON.parse((await run(server, ['service', op])).stdout);
  const installer = join(__dirname, '../vendor/one-lsp/scripts/install-vsix.sh');
  const before = await service('status');
  assert.equal(before.workspaceSessions, 1);
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, 'main.go'));
  const editor = await vscode.window.showTextDocument(doc);
  const insert = new vscode.Position(1, 0);
  assert(await editor.edit(edit => edit.insert(insert, '\n\n')));
  const definition = async (name, file, line) => {
    const pos = doc.positionAt(doc.getText().lastIndexOf(name));
    const defs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', doc.uri, pos);
    return defs.some(d => (d.uri || d.targetUri).path.endsWith('/' + file) &&
      (d.range || d.targetSelectionRange).start.line === line);
  };
  const unsaved = () => definition('greet()', 'main.go', 3);
  await until(unsaved, 'initial unsaved overlay');
  const inode = (await fs.stat(server)).ino;
  await run(installer, ['--server-only', process.env.ONE_CODE_TEST_CORE]);
  assert.notEqual((await fs.stat(server)).ino, inode);
  const after = await service('status');
  assert.ok(after.running && before.pid !== after.pid);
  await until(unsaved, 'reopen unsaved overlay on replacement service');
  assert(doc.isDirty);
  assert.equal((await service('status')).workspaceSessions, 1);
  // Also exercise repeated unexpected disconnects beyond the library's
  // default crash threshold without reloading the window.
  for (let i = 0; i < 4; i++) {
    if (i === 0) {
      // This PID is from the private service we just installed in test HOME.
      process.kill(after.pid, 'SIGKILL');
    } else {
      await service('restart');
    }
    await until(unsaved, 'reconnect ' + i);
  }
  assert(await editor.edit(edit => edit.insert(doc.positionAt(doc.getText().length),
    'func use() { watched() }\n')));
  const watched = join(root.fsPath, 'watched.go');
  await fs.writeFile(watched, 'package main\nfunc watched() {}\n');
  await until(() => definition('watched()', 'watched.go', 1), 'watcher after service upgrade');
  await fs.unlink(watched);
  await vscode.commands.executeCommand('workbench.action.files.revert');
  assert(!doc.isDirty);
  console.log('PASS service replacement, five reconnects, unsaved Go and file watcher', before.pid, after.pid);
};
