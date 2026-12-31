// One per-user installation, independent of the extension directory.
const fs = require('node:fs');
const os = require('node:os');
const { isAbsolute, join } = require('node:path');
const { promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const { setTimeout: delay } = require('node:timers/promises');

const windows = process.platform === 'win32';
const binary = windows ? 'one-lsp.exe' : 'one-lsp';
const notices = 'THIRD_PARTY_NOTICES.txt';

function serviceDirectory() {
  if (!windows) return join(os.homedir(), '.local', 'share', 'one-lsp');
  const local = process.env.LOCALAPPDATA;
  if (!local || !isAbsolute(local)) throw Error('Expected an absolute LOCALAPPDATA directory');
  return join(local, 'one-lsp');
}

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function setting(workspace, name) {
  return workspace.getConfiguration('one-lsp').inspect(name)?.globalValue;
}

// Never run a workspace-relative binary or search project-supplied PATH entries.
function localServer(workspace) {
  if (!workspace.isTrusted) return;
  const custom = setting(workspace, 'serverPath');
  if (custom) {
    return typeof custom === 'string' && isAbsolute(custom) && executable(custom) ? custom : undefined;
  }
  const dirs = [serviceDirectory()];
  if (windows) {
    dirs.push(join(process.env.LOCALAPPDATA, 'Programs', 'one-lsp'));
    const base = process.env.ProgramFiles;
    if (base && isAbsolute(base)) dirs.push(join(base, 'one-lsp'));
  } else {
    dirs.push(join(os.homedir(), '.local', 'bin'), '/usr/local/bin', '/usr/bin');
    if (process.platform === 'darwin') dirs.push('/opt/homebrew/bin');
  }
  return dirs.map(dir => join(dir, binary)).find(executable);
}

async function stageInstallation(prepare) {
  const dir = serviceDirectory();
  await fs.promises.mkdir(dir, {recursive: true, mode: 0o700});
  const stage = await fs.promises.mkdtemp(join(dir, 'install-'));
  try {
    return await prepare(stage);
  } finally {
    await fs.promises.rm(stage, {force: true, recursive: true, maxRetries: 5});
  }
}

async function control(file, args, signal) {
  const result = await run(file, args, {cwd: os.homedir(), windowsHide: true, timeout: 40000, signal});
  return result.stdout.trim();
}

// A stopped Windows process can hold the image a little longer than the service lock.
async function changeImage(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      if (!windows || attempt >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      await delay(100);
    }
  }
}

function unchangedFile(before, after) {
  return before.isFile() && after.isFile() && after.dev === before.dev && after.ino === before.ino &&
    after.mtimeMs === before.mtimeMs && after.size === before.size;
}

// Keep the old inode until the new service acknowledges the upgrade. An idle
// installation stays idle, including when rolling back a failed upgrade.
async function replaceUnix(source, target) {
  const { running } = JSON.parse(await control(source, ['service', 'status']));
  const backup = source + '.previous';
  await fs.promises.link(target, backup);
  await fs.promises.rename(source, target);
  try {
    await control(target, ['service', 'upgrade']);
  } catch (err) {
    await fs.promises.rename(backup, target);
    if (running) await control(target, ['service', 'ensure']);
    throw err;
  }
}

// Windows locks a running image, so stop it before publishing an update.
async function replaceWindows(source, target) {
  const { running } = JSON.parse(await control(source, ['service', 'status']));
  const backup = source + '.previous';
  await fs.promises.copyFile(target, backup);
  if (running) await control(source, ['service', 'stop']);
  let changed = false;
  try {
    await changeImage(() => fs.promises.rename(source, target));
    changed = true;
    if (running) await control(target, ['service', 'ensure']);
  } catch (err) {
    if (changed) await fs.promises.rename(backup, target);
    if (running) await control(target, ['service', 'ensure']);
    throw err;
  }
}

async function publish(stage, version, workspace, {signal, replace = false, explicit = false} = {}) {
  const file = join(stage, binary);
  const dir = serviceDirectory();
  const target = join(dir, binary);
  if (!workspace.isTrusted) return;
  await fs.promises.chmod(file, 0o755);
  if (await control(file, ['--version'], signal) !== version) throw Error('Unexpected One LSP version');
  await control(file, ['--self-test'], signal);
  signal?.throwIfAborted();
  if (!workspace.isTrusted) return;
  if (replace) {
    if (!unchangedFile(replace, await fs.promises.lstat(target))) throw Error('One LSP installation changed');
    await (windows ? replaceWindows : replaceUnix)(file, target);
  } else {
    const installed = localServer(workspace);
    if (!explicit && (installed || setting(workspace, 'serverPath'))) return installed;
    // Atomic no-clobber, even if another window or a standalone installer won.
    try {
      await fs.promises.link(file, target);
    } catch (err) {
      if (err.code === 'EEXIST' && executable(target)) return target;
      throw err;
    }
  }
  await fs.promises.rename(join(stage, notices), join(dir, notices));
  return target;
}

module.exports = { executable, binary, notices, serviceDirectory, localServer, setting, stageInstallation, publish, control, changeImage, unchangedFile };
