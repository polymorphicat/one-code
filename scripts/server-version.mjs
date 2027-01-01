import {readFileSync} from 'node:fs';

// Keep the pinned server source and the six release downloads on one version.
export function serverVersion() {
  const source = readFileSync(new URL('../vendor/one-lsp/internal/server/status.go', import.meta.url), 'utf8');
  const version = source.match(/^const Version = "(\d+\.\d+\.\d+)"$/m)?.[1];
  if (!version) throw Error('Missing One LSP version in the pinned submodule');
  return version;
}

export function checkDownloadVersion(version, sourceVersion = serverVersion()) {
  if (version !== sourceVersion) throw Error('Run scripts/pin-server.mjs for the pinned server release');
}
