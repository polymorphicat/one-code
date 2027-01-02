// The universal VSIX uses one machine setting for language selection.
// Only IDs with bundled assets participate in the installation defaults.
export function bundleLanguages(properties, ids, enabled) {
  const optional = properties['one-lsp.navigationLanguages'].items.enum;
  const choices = [...ids, ...optional.filter(id => !ids.includes(id))];
  delete properties['one-lsp.navigationLanguages'];
  delete properties['one-lsp.typescriptNavigation'];
  properties['one-lsp.bundledLanguages'] = {
    type: 'array', scope: 'machine', items: {type: 'string', enum: choices},
    uniqueItems: true, default: enabled, description: '%config.bundledLanguages%',
  };
}
