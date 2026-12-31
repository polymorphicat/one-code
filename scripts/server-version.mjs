import {readFileSync} from 'node:fs';

// The gitlink is the only source of the server version. VSIX and server
// versions are independent, including for releases that only change the UI.
const source = readFileSync(new URL('../vendor/one-lsp/internal/server/status.go', import.meta.url), 'utf8');
export const serverVersion = source.match(/^const Version = "(\d+\.\d+\.\d+)"$/m)?.[1];
if (!serverVersion) throw Error('Missing One LSP version in the pinned submodule');
