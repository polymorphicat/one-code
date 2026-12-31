// Agent Client Protocol v1. The host owns user consent and presentation. This
// client never offers the agent editor filesystem or terminal capabilities.
const { isAbsolute } = require('node:path');
const { AcpError, openStdio, transportError } = require('./stdio.cjs');

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const validPath = value => hasText(value) && !value.includes('\0') && isAbsolute(value);
const validId = value => typeof value === 'string' || Number.isSafeInteger(value) || value === null;
const cancelled = { outcome: { outcome: 'cancelled' } };
const permissionKinds = new Set(['allow_once', 'allow_always', 'reject_once', 'reject_always']);

function requireValue(condition, message) {
  if (!condition) throw new AcpError('ACP_ARGUMENT', message);
}

// Host callbacks must not turn a pipe event into an uncaught exception.
function observe(handler, value, failed) {
  if (!handler) return;
  try {
    const result = handler(value);
    if (result?.then) Promise.resolve(result).catch(failed);
  } catch {
    failed();
  }
}

function optionsFor(params) {
  if (!hasText(params?.toolCall?.toolCallId) || !Array.isArray(params.options) || !params.options.length) return;
  const options = new Set();
  for (const option of params.options) {
    if (!hasText(option?.optionId) || !hasText(option.name) || !permissionKinds.has(option.kind)) return;
    if (options.has(option.optionId)) return;
    options.add(option.optionId);
  }
  return options;
}

class AcpClient {
  #config;
  #transport;
  #agent;
  #sessionId;
  #sequence = 0;
  #pending;
  #permissions = new Map();
  #closed = false;

  constructor({ command, args = [], cwd, env, clientInfo, onUpdate, onPermission, onExit,
    requestTimeoutMs = 30000, promptTimeoutMs = 600000, cancelTimeoutMs = 5000,
    maxMessageBytes = 8 * 1024 * 1024 } = {}) {
    requireValue(validPath(command) && validPath(cwd), 'ACP command and cwd must be absolute paths');
    requireValue(Array.isArray(args) && args.every(arg => typeof arg === 'string' && !arg.includes('\0')),
      'ACP arguments must be strings without NUL');
    requireValue(!clientInfo || (hasText(clientInfo.name) && hasText(clientInfo.version)), 'Invalid ACP client info');
    for (const value of [requestTimeoutMs, promptTimeoutMs, cancelTimeoutMs, maxMessageBytes]) {
      requireValue(Number.isSafeInteger(value) && value > 0 && value <= 2147483647, 'Invalid ACP timeout or size limit');
    }
    this.#config = {
      command, args: [...args], cwd, env, clientInfo, onUpdate, onPermission, onExit,
      requestTimeoutMs, promptTimeoutMs, cancelTimeoutMs, maxMessageBytes,
    };
  }

  get closed() { return this.#closed; }
  get busy() { return !!this.#pending; }
  get sessionId() { return this.#sessionId; }

  #ready(requireAgent = true) {
    if (this.#closed) throw new AcpError('ACP_CLOSED', 'ACP client is closed');
    if (this.#pending) throw new AcpError('ACP_BUSY', 'ACP client is busy');
    if (requireAgent && !this.#agent) throw new AcpError('ACP_STATE', 'Initialize the ACP client first');
  }

  async initialize() {
    this.#ready(false);
    if (this.#agent) return this.#agent;
    try {
      this.#transport = openStdio(this.#config,
        (message, bytes) => this.#receive(message, bytes), error => this.#terminate(error));
      return await this.#request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: this.#config.clientInfo,
      });
    } catch (error) {
      this.#terminate(transportError(error));
      throw transportError(error);
    }
  }

  async authenticate(methodId) {
    this.#ready();
    requireValue(hasText(methodId), 'Expected an ACP authentication method ID');
    return this.#request('authenticate', { methodId });
  }

  async newSession() {
    this.#ready();
    return this.#request('session/new', { cwd: this.#config.cwd, mcpServers: [] });
  }

  async loadSession(sessionId) {
    this.#ready();
    requireValue(hasText(sessionId), 'Expected an ACP session ID');
    if (this.#agent.agentCapabilities?.loadSession !== true) {
      throw new AcpError('ACP_UNSUPPORTED', 'Agent does not support session/load');
    }
    return this.#request('session/load', { sessionId, cwd: this.#config.cwd, mcpServers: [] });
  }

  async prompt(text) {
    this.#ready();
    if (!this.#sessionId) throw new AcpError('ACP_STATE', 'Open an ACP session first');
    requireValue(hasText(text), 'Expected a nonempty ACP prompt');
    return this.#request('session/prompt', {
      sessionId: this.#sessionId, prompt: [{ type: 'text', text }],
    });
  }

  async cancel() {
    const turn = this.#pending;
    if (turn?.method !== 'session/prompt' || turn.cancelled) return;
    try {
      this.#deadline(turn, this.#config.cancelTimeoutMs);
      this.#cancelTurn(turn);
    } catch (error) {
      this.#terminate(transportError(error));
      throw transportError(error);
    }
  }

  #cancelTurn(turn) {
    turn.cancelled = true;
    this.#transport.send({ method: 'session/cancel', params: { sessionId: this.#sessionId } });
    this.#cancelPermissions();
  }

  #request(method, params) {
    const id = ++this.#sequence;
    this.#transport.send({ id, method, params });
    return new Promise((resolve, reject) => {
      const request = { id, method, sessionId: params.sessionId, resolve, reject };
      this.#pending = request;
      this.#deadline(request, method === 'session/prompt' ? this.#config.promptTimeoutMs : this.#config.requestTimeoutMs);
    });
  }

  #deadline(request, timeout) {
    clearTimeout(request.timer);
    request.timer = setTimeout(() => {
      if (this.#pending === request) {
        this.#terminate(new AcpError('ACP_TIMEOUT', 'ACP ' + request.method + ' timed out'));
      }
    }, timeout);
  }

  #receive(message, bytes) {
    if (this.#closed) return;
    if (!isObject(message) || message.jsonrpc !== '2.0' || ('id' in message && !validId(message.id))) {
      throw new AcpError('ACP_PROTOCOL', 'Invalid ACP envelope');
    }
    const { method, params, id } = message;
    if (method === undefined) {
      this.#response(message);
    } else if (id !== undefined) {
      if (method === 'session/request_permission') this.#permission(id, params);
      else this.#transport.send({ id, error: { code: -32601, message: 'Method not found' } });
    } else if (method === 'session/update') {
      this.#update(params, bytes);
    } else if (method === '$/cancel_request') {
      this.#cancelPermission(params?.requestId);
    }
  }

  #response({ id, result, error }) {
    const request = this.#pending;
    if (!request || id !== request.id) return;
    if (error !== undefined) {
      if (result !== undefined || !Number.isInteger(error?.code) || typeof error.message !== 'string') {
        throw new AcpError('ACP_PROTOCOL', 'Invalid ACP error response');
      }
    } else {
      this.#accept(request, result);
    }
    this.#cancelPermissions();
    clearTimeout(request.timer);
    this.#pending = undefined;
    if (error) request.reject(new AcpError(error.code, error.message));
    else request.resolve(result);
  }

  #accept(request, result) {
    if (!isObject(result)) throw new AcpError('ACP_PROTOCOL', 'Invalid ACP result');
    switch (request.method) {
      case 'initialize':
        if (result.protocolVersion !== 1) throw new AcpError('ACP_VERSION', 'Expected ACP version 1');
        this.#agent = result;
        break;
      case 'session/new':
        if (!hasText(result.sessionId)) throw new AcpError('ACP_PROTOCOL', 'Missing ACP session ID');
        this.#sessionId = result.sessionId;
        for (const params of request.early || []) {
          if (params.sessionId === this.#sessionId) this.#deliver(params);
        }
        break;
      case 'session/load':
        this.#sessionId = request.sessionId;
        break;
      case 'session/prompt':
        if (!hasText(result.stopReason)) throw new AcpError('ACP_PROTOCOL', 'Missing ACP stop reason');
        break;
    }
  }

  #deliver(params) {
    if (this.#closed) return;
    observe(this.#config.onUpdate, params, () => {
      this.#terminate(new AcpError('ACP_CALLBACK', 'ACP update handler failed'));
    });
  }

  #update(params, bytes) {
    if (!hasText(params?.sessionId) || !hasText(params.update?.sessionUpdate)) return;
    const request = this.#pending;
    if (request?.cancelled) return;
    if (request?.method === 'session/new') {
      // Some agents publish commands before returning the new session ID.
      request.early ??= [];
      request.bytes = (request.bytes || 0) + bytes;
      if (request.bytes > this.#config.maxMessageBytes || request.early.length >= 256) {
        throw new AcpError('ACP_SIZE', 'Too many updates before ACP session setup');
      }
      request.early.push(params);
      return;
    }
    const active = request?.method === 'session/load' ? request.sessionId : this.#sessionId;
    if (params.sessionId === active) this.#deliver(params);
  }

  async #permission(id, params) {
    const turn = this.#pending;
    const options = optionsFor(params);
    const ask = this.#config.onPermission;
    try {
      if (this.#permissions.has(id)) throw new AcpError('ACP_PROTOCOL', 'Duplicate ACP permission request');
      if (!ask || !options || turn?.method !== 'session/prompt' || turn.cancelled ||
          params.sessionId !== this.#sessionId || this.#permissions.size >= 8) {
        this.#transport.send({ id, result: cancelled });
        return;
      }
      const controller = new AbortController();
      this.#permissions.set(id, controller);
      let optionId;
      try {
        optionId = await ask(params, controller.signal);
      } catch {
        // A dismissed dialog, failed handler or cancellation never grants access.
      }
      if (controller.signal.aborted || this.#closed || this.#pending !== turn) return;
      this.#permissions.delete(id);
      const result = options.has(optionId) ? { outcome: { outcome: 'selected', optionId } } : cancelled;
      this.#transport.send({ id, result });
    } catch (error) {
      this.#terminate(transportError(error));
    }
  }

  #cancelPermission(id) {
    const controller = this.#permissions.get(id);
    if (!controller) return;
    this.#permissions.delete(id);
    controller.abort();
    this.#transport.send({ id, result: cancelled });
  }

  #cancelPermissions() {
    for (const id of this.#permissions.keys()) this.#cancelPermission(id);
  }

  #terminate(error) {
    if (this.#closed) return;
    this.#closed = true;
    const pending = this.#pending;
    this.#pending = undefined;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error || new AcpError('ACP_CLOSED', 'ACP client is closed'));
    }
    if (pending?.method === 'session/prompt' && !pending.cancelled) {
      try { this.#cancelTurn(pending); } catch { /* Agent may already be gone. */ }
    }
    for (const controller of this.#permissions.values()) controller.abort();
    this.#permissions.clear();
    this.#sessionId = undefined;
    this.#agent = undefined;
    this.#transport?.close();
    if (error) observe(this.#config.onExit, error, () => {});
  }

  async close() {
    this.#terminate();
    await this.#transport?.close();
  }
}

module.exports = { AcpClient, AcpError };
