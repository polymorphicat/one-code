import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkDownloadVersion} from '../scripts/server-version.mjs';

test('the VSIX must download the same server version as the pinned sources', () => {
  checkDownloadVersion('0.29.0', '0.29.0');
  for (const [download, source] of [['0.28.0', '0.29.0'], ['0.27.3', '0.28.0'], ['0.27.2', '0.28.0'], ['0.27.3', '0.29.0'], ['0.29.1', '0.28.0']]) {
    assert.throws(() => checkDownloadVersion(download, source), /pin-server/);
  }
});
