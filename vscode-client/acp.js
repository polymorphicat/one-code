// Keep one explicitly started ACP session per window, independent of the LSP
// process and its lifetime. Neither workspace settings nor file opens start it.
const { InputError, agentEnvironment, readAgents, transcript, permission } = require('./acp-ui');
const { version } = require('./package.json');

function registerAcp(vscode, context, t, createClient = options => {
  const { AcpClient } = context.extensionMode === vscode.ExtensionMode.Development
    ? require('../acp/client.cjs') : require('./acp/client.cjs');
  return new AcpClient(options);
}) {
  const { commands, window, workspace } = vscode;
  let current, operation, output, disposed = false;
  const closing = new Set();
  const valid = token => !disposed && workspace.isTrusted && token === operation;

  function detach() {
    const previous = current;
    current = undefined;
    if (!previous) return;
    const done = previous.client.close();
    closing.add(done);
    void done.finally(() => closing.delete(done));
  }

  function stop() {
    operation = undefined;
    detach();
    return Promise.all([...closing]);
  }

  function configure() {
    return commands.executeCommand('workbench.action.openSettings', '@id:one-lsp.acpAgents');
  }

  async function choose(token, folder) {
    const agents = readAgents(workspace, t);
    if (!agents.length) {
      const edit = t('acp.configure');
      if (await window.showInformationMessage(t('acp.missing'), edit) === edit && valid(token)) await configure();
      return;
    }
    const folders = workspace.workspaceFolders?.filter(f => f.uri.scheme === 'file') || [];
    if (!folders.length) throw new InputError(t('acp.folder'));
    if (!folder) folder = folders.length === 1 ? folders[0] :
      (await window.showQuickPick(folders.map(item => ({
        label: item.name, description: item.uri.fsPath, item,
      })), {placeHolder: t('acp.folder')}))?.item;
    if (!folder || !valid(token)) return;
    const choices = agents.map(agent => ({label: agent.name, description: agent.command, agent}));
    const agent = choices.length === 1 ? choices[0].agent :
      (await window.showQuickPick(choices, {placeHolder: t('acp.choose')}))?.agent;
    if (!agent || !valid(token)) return;
    const cwd = folder.uri.fsPath;
    const detail = [agent.command, cwd, '', t('acp.authority')].join('\n');
    const allow = t('acp.start');
    const answer = await window.showWarningMessage(t('acp.launch', agent.name), {modal:true, detail}, allow);
    if (answer === allow && valid(token)) return {agent, cwd};
  }

  async function connect(token, target, id) {
    const { agent, cwd } = target;
    detach();
    if (!output) {
      const channel = window.createOutputChannel('One Code · ACP');
      context.subscriptions.push(channel);
      output = transcript(channel, t);
    }
    output.reset(agent.name, cwd);
    const client = createClient({
      command: agent.command, args: agent.args ?? [], cwd, env: agentEnvironment(agent.envKeys ?? []),
      clientInfo: {name:'one-code', version},
      onUpdate: message => {
        if (current?.client === client && workspace.isTrusted) output.update(message);
      },
      onPermission: (params, signal) => {
        if (current?.client === client) return permission(vscode, t, agent.name, params, signal);
      },
      onExit: () => {
        if (current?.client !== client) return;
        detach();
        output.append('\n' + t('acp.exited') + '\n');
      },
    });
    current = {client, agent, cwd};
    try {
      await client.initialize();
      if (!valid(token) || client.closed) return;
      if (id) await client.loadSession(id);
      else await client.newSession();
      if (valid(token) && !client.closed) output.append('\n' + t('acp.ready') + '\n');
    } catch (error) {
      if (current?.client === client) detach();
      throw error;
    }
  }

  async function open(token, resume) {
    const target = await choose(token);
    if (!target || !valid(token)) return;
    const id = resume && (await window.showInputBox({prompt:t('acp.session'), ignoreFocusOut:true}))?.trim();
    if (!valid(token) || (resume && !id)) return;
    return connect(token, target, id);
  }

  async function ask(token, selected) {
    const editor = selected && window.activeTextEditor;
    const document = editor?.document;
    const selection = editor?.selection;
    const version = document?.version;
    const folder = document?.uri.scheme === 'file' && workspace.getWorkspaceFolder(document.uri);
    if (selected && (!folder || !selection || selection.isEmpty)) throw new InputError(t('acp.selection'));
    if (selected && current && current.cwd !== folder.uri.fsPath) throw new InputError(t('acp.otherFolder'));
    const target = current || await choose(token, folder);
    if (!target || !valid(token)) return;
    const label = target.agent.name;
    const prompt = await window.showInputBox({
      prompt: t(selected ? 'acp.selected' : 'acp.prompt', label), ignoreFocusOut:true,
    });
    if (!prompt?.trim() || !valid(token)) return;
    if (!current) await connect(token, target);
    if (!valid(token) || !current) return;
    // Re-check the selection after every dialog and the async handshake.
    if (selected && (window.activeTextEditor !== editor || document.isClosed ||
        document.version !== version || !selection.isEqual(editor.selection))) throw new InputError(t('acp.stale'));
    const text = selected ? prompt + '\n\n' + document.getText(selection) : prompt;
    const {client} = current;
    const title = t('acp.progress', label);
    output.show();
    output.append('\n› ' + prompt + '\n');
    await window.withProgress({title, location:vscode.ProgressLocation.Notification, cancellable:true}, async (_, cancel) => {
      if (!valid(token) || cancel.isCancellationRequested || current?.client !== client) return;
      const subscription = cancel.onCancellationRequested(() => { void client.cancel().catch(() => {}); });
      try {
        const result = await client.prompt(text);
        if (valid(token)) output.append('\n[' + result.stopReason.replace(/[^a-z_]/gi, '').slice(0, 64) + ']\n');
      } finally {
        subscription.dispose();
      }
    });
  }

  async function run(action) {
    if (disposed || !workspace.isTrusted) return;
    if (operation) return window.showInformationMessage(t('acp.busy'));
    const token = operation = {};
    try {
      await action(token);
    } catch (error) {
      if (!valid(token)) return;
      const key = error.code === -32000 ? 'acp.auth' : error.code === 'ACP_UNSUPPORTED' ? 'acp.unsupported' : 'acp.error';
      // Adapter errors can include prompts, paths and credentials.
      const code = Number.isInteger(error.code) || /^ACP_[A-Z_]+$/.test(error.code) ? error.code : 'ACP';
      void window.showErrorMessage(error instanceof InputError ? error.message : t(key, code));
    } finally {
      if (token === operation) operation = undefined;
    }
  }

  const actions = {
    acpAsk: () => run(token => ask(token, false)),
    acpAskSelection: () => run(token => ask(token, true)),
    acpNewSession: () => run(token => open(token, false)),
    acpResumeSession: () => run(token => open(token, true)),
    acpConfigure: configure,
    acpCopySessionId: () => run(async () => {
      const id = current?.client.sessionId;
      if (!id) throw new InputError(t('acp.startFirst'));
      await vscode.env.clipboard.writeText(id);
    }),
    acpCancel: () => current?.client.cancel().catch(() => {}),
    acpStop: stop,
  };
  const manager = {dispose() { disposed = true; return stop(); }};
  context.subscriptions.push(manager, workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('one-lsp.acpAgents')) void stop();
  }), workspace.onDidChangeWorkspaceFolders(() => { void stop(); }));
  for (const [name, action] of Object.entries(actions)) {
    context.subscriptions.push(commands.registerCommand('one-lsp.' + name, action));
  }
  return manager;
}

module.exports = { registerAcp };
