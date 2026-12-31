const { spawn } = require('node:child_process');
const { TextDecoder } = require('node:util');

class AcpError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AcpError';
    this.code = code;
  }
}

// ACP stdio is UTF-8 JSON-RPC, one object per line. Bound partial frames in
// bytes before decoding, including when the peer never sends a line feed.
function frames(limit, receive) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = Buffer.alloc(0);
  let used = 0;
  return chunk => {
    for (let start = 0; start < chunk.length;) {
      const newline = chunk.indexOf(10, start);
      const end = newline < 0 ? chunk.length : newline;
      const length = used + end - start;
      if (length > limit) throw new AcpError('ACP_SIZE', 'ACP message exceeds the byte limit');
      if (length > buffer.length) {
        const capacity = Math.min(limit, Math.max(4096, length, buffer.length * 2));
        const next = Buffer.allocUnsafe(capacity);
        buffer.copy(next, 0, 0, used);
        buffer = next;
      }
      chunk.copy(buffer, used, start, end);
      used = length;
      if (newline < 0) return;
      start = newline + 1;
      const line = decoder.decode(buffer.subarray(0, used));
      used = 0;
      if (buffer.length > 65536) buffer = Buffer.alloc(0);
      if (line.trim()) receive(JSON.parse(line), length);
    }
  };
}

function transportError(error) {
  // Do not include argv, raw stdout, stderr, environment or server error data.
  return error instanceof AcpError ? error :
    new AcpError('ACP_TRANSPORT', 'ACP process failed' + (error.code ? ' (' + error.code + ')' : ''));
}

function openStdio({ command, args, cwd, env, maxMessageBytes }, receive, disconnect) {
  const child = spawn(command, args, {
    cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exited = new Promise(resolve => child.once('close', resolve));
  let stopping;
  const fail = error => {
    if (!stopping) disconnect(transportError(error));
  };
  const consume = frames(maxMessageBytes, receive);
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.stdout.on('error', fail);
  child.stdout.on('data', chunk => {
    if (stopping) return;
    try {
      consume(chunk);
    } catch (error) {
      fail(error instanceof AcpError ? error : new AcpError('ACP_PROTOCOL', 'Invalid ACP message'));
    }
  });
  child.once('exit', (code, signal) => {
    fail(new AcpError('ACP_EXIT', 'ACP agent exited (' + (signal || code) + ')'));
  });
  child.stdout.once('end', () => fail(new AcpError('ACP_EXIT', 'ACP agent closed stdout')));

  function send(message) {
    if (stopping || !child.stdin.writable) throw new AcpError('ACP_CLOSED', 'ACP transport is closed');
    const line = JSON.stringify({ jsonrpc: '2.0', ...message });
    const bytes = Buffer.byteLength(line);
    if (bytes > maxMessageBytes) throw new AcpError('ACP_SIZE', 'ACP message exceeds the byte limit');
    if (child.stdin.writableLength + bytes > 2 * maxMessageBytes) {
      throw new AcpError('ACP_TRANSPORT', 'ACP agent stopped reading input');
    }
    child.stdin.write(line + '\n');
  }

  function close() {
    if (stopping) return stopping;
    // Give the agent EOF first. Reap this child even when it ignores EOF or
    // still has a worker holding one of its pipes open.
    const terminate = setTimeout(() => child.kill('SIGTERM'), 500);
    const force = setTimeout(() => {
      child.kill('SIGKILL');
      child.stdin.destroy();
      child.stdout.destroy();
    }, 1500);
    stopping = exited.finally(() => {
      clearTimeout(terminate);
      clearTimeout(force);
    });
    child.stdin.end();
    return stopping;
  }
  return { send, close };
}

module.exports = { AcpError, openStdio, transportError };
