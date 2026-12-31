import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkDownloadVersion} from '../scripts/server-version.mjs';

test('preview uses only the known fallback or a matching server download', () => {
  checkDownloadVersion('0.27.3', '0.28.0');
  checkDownloadVersion('0.28.0', '0.28.0');
  for (const [download, source] of [['0.27.2', '0.28.0'], ['0.27.3', '0.29.0'], ['0.29.1', '0.28.0']]) {
    assert.throws(() => checkDownloadVersion(download, source), /pin-server/);
  }
});
