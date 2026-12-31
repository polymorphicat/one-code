const { delimiter, isAbsolute } = require('node:path');

// Do not pass arbitrary host credentials, Node flags or editor IPC variables
// to adapters. Users can opt specific variables in by name, never by value.
const standard = new Set([
  'HOME', 'USER', 'LOGNAME', 'USERNAME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'HOMEDRIVE', 'HOMEPATH', 'COMSPEC', 'SYSTEMROOT', 'WINDIR', 'PATHEXT', 'SHELL',
  'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'TMP', 'TEMP', 'TMPDIR',
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR',
  'CODEX_HOME', 'CLAUDE_CONFIG_DIR',
]);

function agentEnvironment(keys = [], env = process.env) {
  const result = Object.create(null);
  for (const [key, value] of Object.entries(env)) {
    const name = process.platform === 'win32' ? key.toUpperCase() : key;
    if (name === 'PATH') {
      result[key] = value.split(delimiter).filter(isAbsolute).join(delimiter);
    } else if (standard.has(name) || keys.includes(key)) result[key] = value;
  }
  return result;
}

class InputError extends Error {}

function readAgents(workspace, t) {
  if (!workspace.isTrusted) return [];
  const value = workspace.getConfiguration('one-lsp').inspect('acpAgents')?.globalValue ?? [];
  const names = new Set();
  const valid = Array.isArray(value) && value.every(agent => {
    if (typeof agent?.name !== 'string' || !agent.name.trim() || agent.name !== agent.name.trim() || names.has(agent.name) ||
        typeof agent.command !== 'string' || !isAbsolute(agent.command) ||
        /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(agent.name + agent.command) ||
        (agent.args !== undefined && !Array.isArray(agent.args)) ||
        (agent.envKeys !== undefined && !Array.isArray(agent.envKeys))) return false;
    names.add(agent.name);
    return (agent.args ?? []).every(arg => typeof arg === 'string' && !arg.includes('\0')) &&
      (agent.envKeys ?? []).every(key => typeof key === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key));
  });
  if (!valid) throw new InputError(t('acp.invalid'));
  return value;
}

// Agent-provided text is untrusted. Only plain text reaches the Output panel.
function text(value) {
  return typeof value === 'string' ? value.replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '') : '';
}

function line(value) {
  return text(value).replace(/\s+/g, ' ').trim().slice(0, 500);
}

function transcript(channel, t) {
  let remaining;
  function append(value) {
    if (!remaining || !value) return;
    channel.append(value.slice(0, remaining));
    remaining = Math.max(0, remaining - value.length);
    if (!remaining) channel.appendLine('\n' + t('acp.truncated'));
  }
  return {
    show() { channel.show(true); },
    reset(agent, folder) {
      channel.clear();
      remaining = 1024 * 1024;
      append(agent + ' · ' + folder + '\n');
      channel.show(true);
    },
    append,
    update({update}) {
      switch (update.sessionUpdate) {
        case 'agent_message_chunk':
          if (update.content?.type === 'text') append(text(update.content.text));
          break;
        case 'tool_call':
        case 'tool_call_update': {
          const description = [line(update.status), line(update.title)].filter(Boolean).join(' · ');
          if (description) append('\n' + t('acp.tool', description) + '\n');
          break;
        }
        case 'plan':
          if (Array.isArray(update.entries)) {
            for (const entry of update.entries.slice(0, 100)) {
              if (entry?.content) append('\n• ' + line(entry.content) + '\n');
            }
          }
          break;
      }
    },
  };
}

// Keep the decision tied to this turn and tool. Never convert an 'always'
// choice into a one-time grant or accept an adapter-provided default.
async function permission(vscode, t, agent, params, signal) {
  const { window, workspace } = vscode;
  if (!workspace.isTrusted || signal.aborted) return;
  const {toolCall, options} = params;
  const once = options.filter(option => option.kind === 'allow_once');
  const deny = options.find(option => option.kind === 'reject_once');
  const title = line(toolCall.title);
  if (!title || toolCall.title.length > 500 || once.length !== 1) return deny?.optionId;
  const paths = toolCall.locations ?? [];
  if (!Array.isArray(paths) || paths.length > 8 || paths.some(loc =>
    typeof loc?.path !== 'string' || !loc.path || loc.path.length > 500 || line(loc.path) !== loc.path)) {
    return deny?.optionId;
  }
  const locations = paths.map(loc => loc.path);
  const detail = [title, ...locations].join('\n');
  const decline = {title:t('acp.reject'), isCloseAffordance:true};
  const approve = {title:t('acp.allow')};
  const picked = await window.showWarningMessage(t('acp.permission',agent), {modal:true, detail}, decline, approve);
  if (!workspace.isTrusted || signal.aborted) return;
  if (picked === approve) return once[0].optionId;
  if (picked === decline) return deny?.optionId;
}

module.exports = {InputError, agentEnvironment, readAgents, transcript, permission};
