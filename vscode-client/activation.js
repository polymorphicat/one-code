const { translator } = require('./i18n');

// Keep in sync with internal/server/languages.go and internal/lexical/languages.go.
// The key order also keeps the initialization options stable across installs.
const sources = {
  go: '**/*.go',
  java: '**/*.java',
  kotlin: '**/*.{kt,kts}',
  typescript: '**/*.{ts,tsx,mts,cts}',
  javascript: '**/*.{js,jsx,mjs,cjs}',
  python: '**/*.{py,pyi}',
  c: '**/*.c',
  cpp: '**/*.{cpp,cc,cxx,hpp,hh,hxx,C,H}',
  rust: '**/*.rs',
  csharp: '**/*.cs',
  php: '**/*.php',
  shellscript: '**/*.{sh,bash}',
  scala: '**/*.{scala,sbt}',
  zig: '**/*.zig',
  lua: '**/*.lua',
  dart: '**/*.dart',
  groovy: '**/*.{groovy,gvy,gy,gsh}',
};
// These languages require a matching server build. They have no bundled
// language pack, so use the same suffixes for plain text, watches and status.
const previewSources = {
  ruby: ['rb'], r: ['R', 'r'], swift: ['swift'], sql: ['sql'],
  powershell: ['ps1', 'psm1'], perl: ['pl', 'pm'], elixir: ['ex', 'exs'],
  haskell: ['hs'], julia: ['jl'], clojure: ['clj', 'cljc'],
};
for (const [id, suffixes] of Object.entries(previewSources)) {
  sources[id] = '**/*.' + (suffixes.length === 1 ? suffixes[0] : '{' + suffixes.join(',') + '}');
}
const { publisher, name, contributes } = require('./package.json');
const clientId = publisher + '.' + name;
const properties = contributes.configuration.properties;
const bundled = properties['one-lsp.bundledLanguages'];
const optional = properties['one-lsp.navigationLanguages']?.items.enum || [];

function enabledLanguages(extensions, workspace) {
  if (bundled) {
    if (!workspace?.isTrusted) return [];
    const selected = workspace?.getConfiguration('one-lsp').inspect('bundledLanguages')?.globalValue;
    const enabled = Array.isArray(selected) ? selected : bundled.default;
    return Object.keys(sources).filter(id => bundled.items.enum.includes(id) && enabled.includes(id));
  }
  // Only machine settings can opt into navigation without a language pack.
  const legacy = new Set();
  if (workspace?.isTrusted) {
    const settings = workspace.getConfiguration('one-lsp');
    if (settings.inspect('typescriptNavigation')?.globalValue === true) legacy.add('typescript');
    const selected = settings.inspect('navigationLanguages')?.globalValue;
    if (Array.isArray(selected)) {
      for (const id of optional) if (selected.includes(id)) legacy.add(id);
    }
  }
  // The packs are declarative. Check the enabled registry, not isActive.
  // The older syntax-only Kotlin VSIX shares the Kotlin ID but has no dependency.
  return Object.keys(sources).filter(id => {
    if (Object.hasOwn(previewSources, id)) return legacy.has(id);
    const deps = extensions.getExtension(publisher + '.one-code-' + id)?.packageJSON.extensionDependencies;
    return legacy.has(id) || (Array.isArray(deps) && deps.includes(clientId));
  });
}

function hasJVM(enabled) {
  return enabled.some(id => ['java', 'kotlin', 'scala', 'groovy'].includes(id));
}

// Build inputs with server-side support for unsaved text, plus shared headers.
// Keep metadata handled only on disk in watchPatterns instead.
function sharedPatterns(enabled) {
  const patterns = [];
  if (enabled.includes('c') || enabled.includes('cpp')) patterns.push('**/*.h', '**/{CMakeLists.txt,*.cmake}', '**/compile_commands.json');
  if (enabled.includes('dart')) patterns.push('**/.dart_tool/package_config.json');
  if (enabled.includes('rust')) patterns.push('**/{Cargo.toml,Cargo.lock}');
  if (enabled.includes('typescript') || enabled.includes('javascript')) patterns.push('**/{tsconfig,tsconfig.*,jsconfig}.json');
  if (hasJVM(enabled)) patterns.push('**/{pom.xml,*.gradle}');
  if (enabled.includes('groovy')) patterns.push('**/Jenkinsfile');
  return patterns;
}

function selectors(enabled) {
  // A grammar may claim other files, such as Gemfile or .cljs. The preview
  // engines can bind only the file suffixes in the server's manifest.
  const result = enabled.filter(id => !Object.hasOwn(previewSources, id))
    .map(language => ({ scheme: 'file', language }));
  if (enabled.includes('typescript')) result.push({ scheme: 'file', language: 'typescriptreact' });
  if (enabled.includes('javascript')) result.push({ scheme: 'file', language: 'javascriptreact' });
  const patterns = sharedPatterns(enabled);
  // These files may open as plain text or in a third-party DSL language.
  if (enabled.includes('scala')) patterns.push(sources.scala);
  if (enabled.includes('groovy')) patterns.push(sources.groovy);
  for (const id of enabled) if (Object.hasOwn(previewSources, id)) patterns.push(sources[id]);
  // The shared YAML watcher already covers pubspec.yaml on disk.
  if (enabled.includes('dart')) patterns.push('**/pubspec.yaml');
  if (enabled.includes('kotlin')) patterns.push('**/*.kts', '**/gradle/libs.versions.toml');
  for (const pattern of patterns) result.push({ scheme: 'file', pattern });
  // JVM imports can open either kind of virtual source without enabling
  // the other language for workspace files.
  if (hasJVM(enabled)) {
    result.push({ scheme: 'one-lsp', language: 'java' }, { scheme: 'one-lsp', language: 'kotlin' });
  }
  return result;
}

function watchPatterns(enabled) {
  const patterns = [
    ...enabled.map(id => sources[id]),
    ...sharedPatterns(enabled),
    '**/.one-lsp/{rpc,rpc-bindings}.json',
    '**/*.{yaml,yml}',
  ];
  if (enabled.includes('go')) patterns.push('**/{go.mod,go.work,go.sum,go.work.sum}');
  if (hasJVM(enabled)) {
    // Avoid a second event when the Groovy watcher already covers buildSrc.
    if (!enabled.includes('groovy')) patterns.push('**/buildSrc/**/*.groovy');
    // The Kotlin source watcher already covers all .gradle.kts files.
    if (!enabled.includes('kotlin')) patterns.push('**/*.gradle.kts');
    patterns.push(
      '**/{gradle.properties,*.versions.toml,gradle.lockfile,maven.config,extensions.xml,gradle-wrapper.properties,maven-wrapper.properties}',
      '**/{lib,libs}/*.{jar,aar}',
    );
  }
  return patterns;
}

// Workspace and language-specific settings cannot grant permission to
// send dependency coordinates to public repositories.
function sourceDownloadGroups(workspace, enabled) {
  if (!workspace.isTrusted || !hasJVM(enabled)) return [];
  const settings = workspace.getConfiguration('one-lsp');
  if (settings.inspect('autoDownloadSources')?.globalValue === false) return [];
  const groups = settings.inspect('sourceDownloadGroups');
  const allowed = groups?.globalValue ?? groups?.defaultValue;
  return Array.isArray(allowed) ? allowed.filter(id => typeof id === 'string') : [];
}

// Activation can precede didOpen. Wait for both trust and a document covered
// by an installed language extension. Never start one client per language.
function activateWhenTrusted(vscode, context, start, findServer, install, stop) {
  const { workspace, extensions, commands, window } = vscode;
  const t = translator(vscode.env?.language);
  const failed = err => window.showErrorMessage(t('activation.failed', err.message));
  if (!workspace.isTrusted) {
    const grant = workspace.onDidGrantWorkspaceTrust(() => {
      if (!workspace.isTrusted) return;
      grant.dispose();
      activateWhenTrusted(vscode, context, start, findServer, install, stop)?.catch(failed);
    });
    context.subscriptions.push(grant);
    return;
  }
  let active;
  let current;
  // globalState belongs to this VS Code profile. A deliberate uninstall must
  // survive a reload without a new automatic download.
  const removed = 'serverUninstalled';
  let suspended = false;
  let session;
  const disposeSession = () => {
    for (const disposable of session?.subscriptions.splice(0).reverse() ?? []) disposable.dispose();
  };
  context.subscriptions.push({dispose:disposeSession});
  let checking = false;
  let missing = false;
  let missingPreview = false;
  const tryStart = async (doc, manual = false) => {
    if (active || checking || !workspace.isTrusted || (suspended && !manual)) return;
    suspended = false;
    const enabled = enabledLanguages(extensions, workspace);
    if (!enabled.length) return;
    const selector = selectors(enabled);
    const matches = (d, filters) => d.uri.scheme === 'file' && vscode.languages.match(filters, d) > 0;
    const hasMatch = filters => (doc && matches(doc, filters)) || workspace.textDocuments.some(d => matches(d, filters));
    if (!hasMatch(selector)) return;
    let executable;
    if (findServer) {
      checking = true;
      try {
        const allowProvision = !context.globalState?.get(removed);
        executable = await findServer(vscode);
        if (!workspace.isTrusted || suspended) return;
        if (!executable) {
          // A preview file alone must never prompt for the 0.28.0 download.
          const released = enabled.filter(id => !Object.hasOwn(previewSources, id));
          if (released.length < enabled.length && !hasMatch(selectors(released))) {
            if (manual || (allowProvision && !missingPreview)) {
              window.showInformationMessage(t('activation.sourceServer', t('command.selectServer')));
            }
            missingPreview = true;
            return;
          }
        }
        if (!executable && !allowProvision) {
          if (manual) window.showInformationMessage(t('activation.missingServer'));
          missing = true;
          return;
        }
        if (!executable && (!missing || manual)) {
          missing = true;
          if (install) executable = await install(false);
          else window.showInformationMessage(t('activation.missingServer'));
        }
      } finally {
        checking = false;
      }
      if (!workspace.isTrusted || active || suspended || !executable || !workspace.textDocuments.some(d => matches(d, selector))) return;
    }
    active = enabled;
    current = executable;
    session = {subscriptions:[]};
    help.dispose();
    try {
      await start(session, enabled, selector, executable);
    } catch (err) {
      await detach();
      throw err;
    }
  };
  const wake = doc => tryStart(doc)?.catch(failed);
  const registerHelp = () => commands.registerCommand('one-lsp.showStatus', () => missing || missingPreview
    ? tryStart(undefined, true).catch(failed)
    : window.showInformationMessage(t('activation.enable')));
  let help = registerHelp();
  async function detach(file) {
    if (file && current && !require('./management').sameFile(file,current)) return;
    suspended = true;
    missing = true;
    if (!active) return;
    try {
      await stop?.();
    } finally {
      disposeSession();
      current = active = undefined;
      help = registerHelp();
    }
  }
  if (install) {
    const { management, sameFile } = require('./management');
    const resume = () => { suspended = missing = missingPreview = false; return wake(); };
    context.subscriptions.push(...management(vscode, t, install, {
      wake: resume, detach,
      setRemoved: value => context.globalState?.update(removed, value || undefined),
      async switchTo(file) {
        if (active && !sameFile(current,file)) await detach();
        await resume();
      },
    }));
  }
  const refresh = async () => {
    if (!active) return wake();
    if (enabledLanguages(extensions, workspace).join() === active.join()) return;
    const action = t('activation.reload');
    if (await window.showInformationMessage(t('activation.changed'), action) === action) {
      await commands.executeCommand('workbench.action.reloadWindow');
    }
  };
  context.subscriptions.push({dispose:() => help.dispose()}, workspace.onDidOpenTextDocument(wake), extensions.onDidChange(refresh),
    workspace.onDidChangeConfiguration(event => {
      if (!active && !suspended && (event.affectsConfiguration('one-lsp.serverPath') || event.affectsConfiguration('one-lsp.serverDownload'))) {
        missing = missingPreview = false;
        return wake();
      }
      if (event.affectsConfiguration('one-lsp.bundledLanguages') ||
          event.affectsConfiguration('one-lsp.typescriptNavigation') ||
          event.affectsConfiguration('one-lsp.navigationLanguages')) return refresh();
    }));
  return tryStart().catch(failed);
}
module.exports = { enabledLanguages, selectors, watchPatterns, hasJVM, activateWhenTrusted, sourceDownloadGroups, previewSources };
