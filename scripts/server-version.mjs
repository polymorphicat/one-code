import {readFileSync} from 'node:fs';

// The submodule identifies the local build. Only a published archive can be
// used to update the separate version and SHA-256 pins for a download.
export function serverVersion() {
  const source = readFileSync(new URL('../vendor/one-lsp/internal/server/status.go', import.meta.url), 'utf8');
  const version = source.match(/^const Version = "(\d+\.\d+\.\d+)"$/m)?.[1];
  if (!version) throw Error('Missing One LSP version in the pinned submodule');
  return version;
}

// While the 17-language preview is being tested, keep the previous six archive
// digests usable. Do not synthesize downloads from the development revision.
export function checkDownloadVersion(version, sourceVersion = serverVersion()) {
  if (sourceVersion === '0.28.0' && version === '0.27.3') return;
  if (version !== sourceVersion) throw Error('Run scripts/pin-server.mjs for the pinned server release');
}
