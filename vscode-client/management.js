const fs = require('node:fs/promises');
const { isAbsolute, join, normalize } = require('node:path');
const { binary, notices, serviceDirectory, setting, control, changeImage, unchangedFile } = require('./runtime');
const { userService } = require('./registration');

function sameFile(a, b) {
  if (!a || !b) return false;
  const key = path => process.platform === 'win32' ? normalize(path).toLowerCase() : normalize(path);
  return key(a) === key(b);
}

async function inspectServer(file) {
  if (!isAbsolute(file) || !(await fs.stat(file)).isFile()) throw Error('Expected an absolute path to One LSP');
  const version = await control(file, ['--version']);
  if (!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version)) throw Error('Invalid One LSP version');
  const status = JSON.parse(await control(file, ['service','status']));
  if (typeof status.running !== 'boolean' || !Number.isInteger(status.workspaceSessions) ||
      !Number.isInteger(status.snapshotSessions)) throw Error('Invalid One LSP service status');
  return status;
}

// The default installation and the user's selected executable are separate.
// Never delete a custom executable or recurse into an installation directory.
function management(vscode, t, install, session, options = {}) {
  const {window, workspace} = vscode;
  const target = join(serviceDirectory(), binary);
  const service = options.service ?? userService(target);
  const inspect = options.inspect ?? inspectServer;
  const run = options.control ?? control;
  const say = (key, ...args) => window.showInformationMessage(t(key,...args));
  const save = file => workspace.getConfiguration('one-lsp').update('serverPath', file, vscode.ConfigurationTarget.Global);
  const confirm = async (message, action) => {
    const answer = await window.showWarningMessage(message, {modal:true}, action);
    return answer === action && workspace.isTrusted;
  };

  async function associate() {
    const pick = await window.showOpenDialog({
      title: t('command.selectServer'), canSelectFiles:true, canSelectFolders:false, canSelectMany:false,
      ...(process.platform === 'win32' ? {filters: {'One LSP':['exe']}} : {}),
    });
    const file = pick?.[0]?.fsPath;
    if (!file || !await confirm(t('manage.associate', file), t('manage.use'))) return;
    await inspect(file);
    if (!workspace.isTrusted) return;
    await save(file);
    await session.setRemoved?.(false);
    await session.switchTo(file);
    say('download.using', file);
  }

  async function provision(register, download) {
    if (register && !download) {
      try { await fs.access(target); }
      catch (err) {
        if (err.code !== 'ENOENT') throw err;
        return say('manage.missing',target);
      }
    }
    if (register && !await confirm(t('manage.register',target,service.name), t('manage.add'))) return;
    const file = download ? await install(true) : target;
    if (!file || !workspace.isTrusted) return;
    await session.setRemoved?.(false);
    if (register) {
      if (!sameFile(file,target)) return say('manage.missing',target);
      await inspect(target);
      await service.register();
      say('manage.registered',service.name);
    }
    await session.wake();
  }

  async function update() {
    const selected = setting(workspace,'serverPath');
    if (selected && !sameFile(selected,target)) return say('manage.custom');
    let before;
    try {
      before = await fs.lstat(target);
    } catch (err) {
      if (err.code === 'ENOENT') return say('manage.missing',target);
      throw err;
    }
    if (!before.isFile()) throw Error(t('manage.external',target));
    const version = require('./server-release.json').version;
    if (!await confirm(t('manage.update',target,version), t('manage.replace'))) return;
    const file = await install(true, before);
    if (!file || !workspace.isTrusted) return;
    await session.setRemoved?.(false);
    await session.wake();
  }

  async function remove() {
    let before;
    try {
      before = await fs.lstat(target);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (before && !before.isFile()) throw Error(t('manage.external',target));
    if (!await confirm(t('manage.remove', target, service.name), t('manage.delete'))) return;
    if (before) await inspect(target);
    await session.detach(target);
    try {
      if (before) {
        // Do not interrupt a different, still connected client. The user can
        // close other clients and repeat the command.
        const status = await inspect(target);
        if (status.workspaceSessions || status.snapshotSessions) {
          say('manage.busy');
          return session.wake();
        }
      }
      await service.unregister();
      if (before) {
        if ((await inspect(target)).running) await run(target, ['service','stop']);
        await changeImage(async () => {
          const after = await fs.lstat(target);
          if (!unchangedFile(before,after)) {
            throw Error(t('manage.external',target));
          }
          await fs.unlink(target);
        });
        await fs.rm(join(serviceDirectory(), notices), {force:true});
      }
      await session.setRemoved?.(true);
      if (sameFile(setting(workspace,'serverPath'),target)) await save(undefined);
      say('manage.removed',target);
    } catch (err) {
      await session.wake();
      throw err;
    }
  }

  const actions = {
    installServer: () => provision(false,true),
    updateServer: update,
    installAndRegisterServer: () => provision(true,true),
    registerServer: () => provision(true,false),
    unregisterServer: async () => {
      if (!await confirm(t('manage.unregister',service.name), t('manage.disable'))) return;
      await service.unregister();
      say('manage.unregistered',service.name);
    },
    selectServer: associate,
    uninstallServer: remove,
  };
  let pending = false;
  return Object.entries(actions).map(([key, action]) =>
    vscode.commands.registerCommand('one-lsp.' + key, async () => {
      if (!workspace.isTrusted || pending) return;
      pending = true;
      try {
        await install.settle?.();
        if (workspace.isTrusted) await action();
      } catch (err) { window.showErrorMessage(t('manage.failed',err.message)); }
      finally { pending = false; }
    }));
}
module.exports = {management, sameFile, inspectServer};
