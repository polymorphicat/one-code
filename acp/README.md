# Connect an agent to One Code

One Code is an [Agent Client Protocol](https://agentclientprotocol.com/) v1 **client**. It starts a local adapter over stdio. Your adapter chooses the model and tools. One LSP serves editor requests in a separate process. Starting an ACP session does not grant an agent an LSP connection, register an MCP server or share buffers automatically.

## Set up one adapter

Use a trusted workspace and install only the adapter you intend to use. The following commands select the versions tested with this client. Check the adapter's own platform, login and billing requirements.

```sh
npm install -g @agentclientprotocol/codex-acp@2.18.0
command -v codex-acp
```

Alternatively, run `npm install -g @agentclientprotocol/claude-agent-acp@0.120.1` and `command -v claude-agent-acp`. In **Preferences: Open User Settings (JSON)**, replace the example paths with actual absolute paths. Delete unused entries. Workspace settings cannot supply executables.

```json
{
  "one-lsp.acpAgents": [
    {"name": "Codex", "command": "/opt/homebrew/bin/codex-acp"},
    {"name": "Claude Code", "command": "/opt/homebrew/bin/claude-agent-acp"}
  ]
}
```

On Windows use an absolute executable, such as `node.exe` with the installed adapter's absolute JavaScript entry point in `args`. A shell script or an npm `.cmd` shim cannot run directly. Command arguments are passed literally. Use the adapter's CLI to sign in before opening a session. If your provider requires environment variables, list only their **names** in `envKeys` and launch VS Code with those variables already set. The extension passes a limited set of operating system, home, locale and adapter configuration variables by default.

## Ask and review

1. Run **One Code: Ask ACP Agent**. Choose the workspace folder and agent if prompted. Review the executable and working directory before approving. Enter a prompt. With plain Ask, only the typed message is sent in the prompt.
2. Read streamed text, plans and tool status in **Output → One Code · ACP**. Use **Ask ACP Agent About Selection** from the editor menu to include the selected text, including unsaved edits. A changed selection or document cancels that send. Replies stay in the same conversation until you change sessions.
3. Use **Cancel ACP Request** to interrupt the current turn. Use **Stop ACP Agent** to close the client and its stdio connection. **Copy ACP Session ID** and **Resume ACP Session by ID** work with an adapter that supports loading saved sessions. Treat session IDs as private.
4. **Start ACP Session** begins a fresh conversation. Changing adapter settings, changing workspace folders or deactivating the extension also closes the active connection. This does not erase history stored by the adapter.

A local adapter runs with your user permissions. It can run commands, read or change files and send data to external services. The extension offers no editor filesystem or terminal RPCs. It prompts for one-time tool choices and cancels unsupported permission requests. This policy only governs requests the adapter sends to the client. Use the adapter's own access controls and review its configuration before starting it.

## Reuse the Node client

The source package exports `@polymorphicat/one-code/acp` in Node. It has no runtime dependency on VS Code or on the ACP SDK. Install the local package or run this example from the repository after `npm ci`. It starts a real adapter and the prompt may incur usage charges.

```js
import { AcpClient } from '@polymorphicat/one-code/acp';

const client = new AcpClient({
  command: process.env.ACP_ADAPTER, // absolute path
  cwd: process.cwd(),
  env: { PATH: process.env.PATH, HOME: process.env.HOME },
  onUpdate({ update }) {
    if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
      process.stdout.write(update.content.text);
    }
  }
});
try {
  await client.initialize();
  await client.newSession();
  await client.prompt('Which language are you configured to use?');
} finally {
  await client.close();
}
```

Permission callbacks default to cancellation. Call `authenticate(methodId)` only for a method the user chose from the adapter's handshake. Allow one request at a time. `cancel()` sends a cancellation and the original prompt promise settles separately. `close()` closes even a stalled conversation.

## Reproduce the offline check

Run `npm ci`, then `node --test test/acp-client.mjs test/acp-sdk.mjs vscode-client/test/acp.test.js`. The protocol tests exercise real pipes and a local agent using the official SDK 2.16.1. They need no editor, model account or paid prompt. The separate Linux x64 adapter check verified both handshakes, Claude session creation and Codex's expected authentication request with an empty user profile. Authenticated model inference and account-specific tools were not tested.
