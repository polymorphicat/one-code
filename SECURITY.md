# Security and privacy

Review the source, submodule and build inputs before installing. Use the trusted workspace feature only for projects you have reviewed. The extension contributes static editor assets. Only trusted workspaces can start [One LSP](https://github.com/polymorphicat/one-lsp/blob/dev/SECURITY.md), maintain indexes and request dependencies. The universal VSIX checks for a local server and asks before downloading a missing program from GitHub Releases by default. It checks the ZIP against a pinned SHA-256 digest, verifies the version and runs a self-test before installation. Use a trusted source for the VSIX, which contains the expected digests. Set `one-lsp.serverDownload` to `never` to block server downloads.

Disable `one-lsp.autoDownloadSources` to avoid automatic Maven source requests. Explicit build imports can execute project code. The optional review server can read Git history and perform authorized merges. Keep it separate from untrusted clients and provide only the intended access to repository data.

Only start [ACP adapters](acp/README.md) you trust. The extension accepts executable paths from user settings in trusted workspaces. Agents are separate local processes and may use your account to run commands, access files or contact their provider. Review the configured arguments, access policy and selected text before sending. Avoid including credentials in arguments, settings, prompts or output logs.

Report security concerns privately through GitHub's **Report a vulnerability** action if available. Otherwise request a private contact from the maintainers without posting sensitive details. Never include tokens, proprietary source, full logs, environment dumps or private repository paths in a public report.
