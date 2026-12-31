const { execFile } = require('node:child_process');
const net = require('node:net');
const os = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');

const { publisher } = require('./package.json');
const run = promisify(execFile);

const { userService } = require('./registration');
const { binary, serviceDirectory, localServer, setting } = require('./runtime');

async function findServer({ workspace, extensions }, allowProvision = true) {
  const file = localServer(workspace);
  if (file || !allowProvision || !workspace.isTrusted || setting(workspace, 'serverPath')) return file;
  const provider = await extensions.getExtension(publisher + '.one-lsp-server')?.activate();
  await provider?.ensure?.();
  return localServer(workspace);
}

function workspaceEndpoint(stdout, platform = process.platform) {
  if (platform !== 'win32') return join(serviceDirectory(), 'run', 'workspace.sock');
  const { workspacePipe } = JSON.parse(stdout);
  if (typeof workspacePipe !== 'string' || !/^\\\\\.\\pipe\\one-lsp-[A-Z2-7]{26}-workspace$/.test(workspacePipe)) {
    throw new Error('Expected a local One LSP workspace pipe');
  }
  return workspacePipe;
}

function connect(socket) {
  return new Promise((resolve, reject) => {
    const stream = net.createConnection(socket);
    stream.once('error', reject);
    stream.once('connect', () => {
      stream.removeListener('error', reject);
      resolve({ reader: stream, writer: stream });
    });
  });
}

// Only the default executable can be registered by this client. A user-selected
// path and an existing daemon both take precedence over the system manager.
async function ensureService(executable, signal, manager, command) {
  const target = join(serviceDirectory(), binary);
  const invoke = command ?? (async action => (await run(executable, ['service', action],
    {cwd:os.homedir(),timeout:20000,windowsHide:true,signal})).stdout);
  if (executable === target) {
    const service = manager ?? userService(target);
    if (await service.registered() && !JSON.parse(await invoke('status')).running) {
      signal.throwIfAborted();
      await service.start();
      // Managers acknowledge scheduling before the server binds its endpoints.
      // Ensure below also renews the idle grace and handles a racing shutdown.
      const until = Date.now() + 5000;
      for (let ms = 30; Date.now() < until; ms = Math.min(400, ms * 2)) {
        await delay(ms, undefined, {signal});
        if (JSON.parse(await invoke('status')).running) break;
      }
    }
  }
  return invoke('ensure');
}

// Run the same short control command on initial activation and on reconnect.
// It serializes startup with an in-progress upgrade and validates the private
// directory. Only the daemon owns the workspace and snapshot sockets.
function workspaceTransport(executable, signal, t) {
  let last = 0;
  let backoff = 0;
  return async () => {
    let failures = 0;
    for (;;) {
      signal.throwIfAborted();
      backoff = Date.now() - last < 3000 ? Math.min(2000, backoff * 2 + 75) : 0;
      last = Date.now();
      if (backoff) await delay(backoff, undefined, { signal });
      try {
        const stdout = await ensureService(executable, signal);
        return await connect(workspaceEndpoint(stdout));
      } catch (err) {
        if (signal.aborted) throw err;
        if (err.code === 'ENOENT' && err.path === executable) throw new Error(t('activation.missingServer'));
        // A dying service may close the control socket mid-command.
        if (err.code === 1 && ++failures <= 3) continue;
        if (!['ENOENT', 'ECONNRESET', 'ECONNREFUSED', 'ETXTBSY', 'EBUSY', 'EPIPE'].includes(err.code) && !err.killed) {
          throw new Error(t('activation.serviceFailed', err.message));
        }
      }
    }
  };
}

module.exports = { findServer, workspaceTransport, workspaceEndpoint, ensureService };
