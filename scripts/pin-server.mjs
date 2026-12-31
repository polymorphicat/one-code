// Pin the six digests reviewed by the client maintainer. Never use a
// network-provided checksum to authorize a download at activation time.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
const version = JSON.parse(readFileSync(new URL('../vscode-server/package.json', import.meta.url))).version;
const path = process.argv[2];
if (!path) throw Error('Usage: node scripts/pin-server.mjs SHA256SUMS');
const sha256 = {};
for (const line of readFileSync(path, 'utf8').trim().split(/\r?\n/)) {
  const match = line.match(/^([a-f0-9]{64})  one-lsp-((?:darwin|linux|win32)-(?:arm64|x64))\.zip$/);
  assert(match && !sha256[match[2]], 'Expected one checksum per published server ZIP');
  sha256[match[2]] = match[1];
}
assert.equal(Object.keys(sha256).length, 6);
const pins = {version, sha256: Object.fromEntries(Object.entries(sha256).sort())};
writeFileSync(new URL('../vscode-client/server-release.json', import.meta.url), JSON.stringify(pins, null, 2) + '\n');
