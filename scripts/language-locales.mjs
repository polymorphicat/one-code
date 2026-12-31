// Language packs are static. Generate VS Code's localized manifests in the
// staging directory so no translation code is shipped or activated at runtime.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const names = {
  typescript: 'TypeScript / TSX', javascript: 'JavaScript / JSX', kotlin: 'Kotlin / KTS / Gradle Kotlin DSL',
  scala: 'Scala / sbt', java: 'Java / Spring', c: 'C / CMake', cpp: 'C++ / CMake',
};

export function localizedManifest(pkg) {
  const id = pkg.name.slice('one-code-'.length);
  const lang = names[id] ?? pkg.displayName.split(' · ').at(-1);
  const files = {
    'package.json': { ...pkg, description: '%description%' },
    'package.nls.json': { description: pkg.description },
  };
  const descriptions = {
    'zh-cn': lang + ' 代码片段与基于 One LSP 的代码导航。',
    es: 'Fragmentos de código y navegación con One LSP para ' + lang + '.',
    'pt-br': 'Trechos de código e navegação com o One LSP para ' + lang + '.',
    ja: lang + ' 用のコードスニペットと One LSP によるコードナビゲーション。',
    de: 'Codeausschnitte und Navigation mit One LSP für ' + lang + '.',
  };
  for (const [locale, description] of Object.entries(descriptions)) {
    for (const tag of new Set([locale, locale.split('-')[0]])) {
      files['package.nls.' + tag + '.json'] = { description };
    }
  }
  return files;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const dir = process.argv[2];
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json')));
  for (const [name, data] of Object.entries(localizedManifest(pkg))) {
    writeFileSync(join(dir, name), JSON.stringify(data, null, 2) + '\n');
  }
}
