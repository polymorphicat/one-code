// The universal VSIX uses one machine setting for language selection.
import assert from 'node:assert/strict';

export function bundleLanguages(properties, ids, enabled) {
  const navigation = properties['one-lsp.navigationLanguages'];
  const choices = navigation.items.enum;
  assert.deepEqual(navigation.default, choices);
  assert.deepEqual([...ids].sort(), [...choices].sort(), 'Packaged languages must match navigation');
  if (enabled) assert(enabled.length && enabled.every(id => choices.includes(id)), 'Unknown language');
  delete properties['one-lsp.navigationLanguages'];
  delete properties['one-lsp.typescriptNavigation'];
  properties['one-lsp.bundledLanguages'] = {
    type: 'array', scope: 'machine', items: {type: 'string', enum: choices},
    uniqueItems: true, default: enabled ?? navigation.default, description: '%config.bundledLanguages%',
  };
}
