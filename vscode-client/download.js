// A client release pins the archive digest for every supported extension host.
// Neither a workspace nor a network response may select a version or command.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const { executable, serviceDirectory, binary, notices, publish, stageInstallation, localServer, setting } = require('./runtime');
const release = require('./server-release.json');
const target = process.platform + '-' + process.arch;
const maxArchive = 160 * 1024 * 1024;

async function response(url, signal, remaining = 4) {
  const { protocol, hostname, port, username, password } = new URL(url);
  if (protocol !== 'https:' || port || username || password ||
      !['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(hostname)) {
    throw Error('Unexpected server download location');
  }
  const stream = await new Promise((resolve, reject) => {
    https.get(url, {signal, headers: {'User-Agent': 'One-LSP-Client'}}, resolve).on('error', reject);
  });
  if (stream.statusCode === 200) return stream;
  stream.destroy();
  if ([301, 302, 303, 307, 308].includes(stream.statusCode) && stream.headers.location && remaining) {
    return response(new URL(stream.headers.location, url), signal, remaining - 1);
  }
  throw Error('GitHub Releases HTTP ' + stream.statusCode);
}

async function unpack(path, dir, signal) {
  const zip = require('yauzl');
  const archive = await promisify(zip.open)(path, {lazyEntries: true, autoClose: false});
  const expected = new Map([[binary, 320 * 1024 * 1024], [notices, 8 * 1024 * 1024]]);
  try {
    if (archive.entryCount !== expected.size) throw Error('Unexpected One LSP archive contents');
    for (let i = 0; i < archive.entryCount; ++i) {
      const entry = await new Promise((resolve, reject) => {
        archive.once('error', reject);
        archive.once('entry', item => { archive.off('error', reject); resolve(item); });
        archive.readEntry();
      });
      const limit = expected.get(entry.fileName);
      if (!limit || !entry.uncompressedSize || entry.uncompressedSize > limit) throw Error('Invalid One LSP archive entry');
      expected.delete(entry.fileName);
      const input = await promisify(archive.openReadStream.bind(archive))(entry);
      await pipeline(input, fs.createWriteStream(join(dir, entry.fileName), {flags: 'wx', mode: 0o600}), { signal });
    }
  } finally {
    archive.close();
  }
}

function existing(workspace, explicit) {
  if (!explicit) return localServer(workspace);
  const target = join(serviceDirectory(), binary);
  return executable(target) ? target : undefined;
}

async function downloadServer(workspace, signal, manifest = release, fetchStream = response, explicit = false) {
  if (!workspace.isTrusted) return;
  const current = existing(workspace, explicit);
  if (current || (!explicit && setting(workspace, 'serverPath'))) return current;
  const digest = manifest.sha256[target];
  if (!/^[a-f0-9]{64}$/.test(digest) || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    throw Error('No One LSP package for ' + target);
  }
  return stageInstallation(async dir => {
    const url = 'https://github.com/polymorphicat/one-lsp/releases/download/v' +
      manifest.version + '/one-lsp-' + target + '.zip';
    const path = join(dir, 'server.zip');
    const hash = createHash('sha256');
    let bytes = 0;
    const input = await fetchStream(url, signal);
    await pipeline(input, async function* (source) {
      for await (const chunk of source) {
        bytes += chunk.length;
        if (bytes > maxArchive) throw Error('One LSP download too large');
        hash.update(chunk);
        yield chunk;
      }
    }, fs.createWriteStream(path, {flags:'wx', mode:0o600}), {signal});
    if (hash.digest('hex') !== digest) throw Error('One LSP SHA-256 mismatch');
    await unpack(path, dir, signal);
    return publish(dir, manifest.version, workspace, {signal, explicit});
  });
}

function installer(vscode, t, download = downloadServer) {
  const { workspace, window } = vscode;
  let pending, dismissPrompt;
  async function install(explicit) {
    if (!workspace.isTrusted) return;
    const current = existing(workspace, explicit);
    if (current) {
      if (explicit) window.showInformationMessage(t('download.using', current));
      return current;
    }
    const policy = setting(workspace, 'serverDownload');
    if ((!explicit && setting(workspace, 'serverPath')) || policy === 'never') {
      window.showInformationMessage(t('activation.missingServer'));
      return;
    }
    if (!explicit && policy !== 'automatic') {
      const accept = t('download.accept');
      const dismissed = new Promise(resolve => { dismissPrompt = resolve; });
      try {
        const prompt = window.showInformationMessage(t('download.prompt', release.version, target), accept);
        if (await Promise.race([prompt, dismissed]) !== accept) return;
      } finally {
        dismissPrompt = undefined;
      }
    }
    if (!workspace.isTrusted) return;
    const file = await window.withProgress({
      location: vscode.ProgressLocation.Notification, title: t('download.progress', release.version), cancellable: true,
    }, async (_, token) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 180000);
      const subscription = token.onCancellationRequested(() => controller.abort());
      try {
        return await download(workspace, controller.signal, undefined, undefined, explicit);
      } catch (err) {
        if (!token.isCancellationRequested) window.showErrorMessage(t('download.failed', err.message));
      } finally {
        clearTimeout(timer);
        subscription.dispose();
      }
    });
    if (explicit && file) window.showInformationMessage(t('download.using', file));
    return file;
  }
  const request = explicit => pending ??= install(explicit).finally(() => { pending = undefined; });
  // An explicit command supersedes the first-use prompt. If the download has
  // already begun, wait for its atomic publish before changing installations.
  request.settle = () => {
    dismissPrompt?.();
    return pending;
  };
  return request;
}

module.exports = { installer, downloadServer, response };
