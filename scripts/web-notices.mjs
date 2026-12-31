// Run after npm ci and commit the generated notices alongside the lockfile.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const read = path => readFileSync(path, 'utf8');
const lines = ['One Code web library dependencies', ''];
for (const [path, pkg] of Object.entries(JSON.parse(read('package-lock.json')).packages)) {
  if (!path || pkg.dev) continue;
  const { name, version, license } = JSON.parse(read(join(path, 'package.json')));
  assert.equal(version, pkg.version, name);
  const grants = readdirSync(path, { withFileTypes: true }).filter(f => f.isFile() &&
    /^(licen[sc]e|copying|notice|copyright)\b/i.test(f.name)).map(f => f.name).sort();
  assert(grants.some(f => /^(licen[sc]e|copying)/i.test(f)), 'Missing license for ' + name);
  lines.push(name + ' ' + version + ' (' + license + ')', 'https://www.npmjs.com/package/' + name + '/v/' + version);
  for (const file of grants) lines.push(read(join(path, file)).trimEnd(), '');
}
const output = 'THIRD_PARTY_NOTICES.txt';
if (process.argv.includes('--check')) {
  assert(read(output) === lines.join('\n'), 'Refresh with npm run notices');
  assert.equal(read('server/LICENSE'), read('LICENSE'));
} else {
  writeFileSync(output, lines.join('\n'));
}
