# Security and privacy

Review the source, submodule and build inputs before installing. Use the trusted workspace feature only for projects you have reviewed. The extension contributes static editor assets. Only trusted workspaces can start [One LSP](https://github.com/polymorphicat/one-lsp/blob/dev/SECURITY.md), maintain indexes and request dependencies. The default VSIX installs the bundled server offline. Use a trusted source for the VSIX. The bundled SHA-256 checks detect accidental changes, but anyone who can replace the entire VSIX could also replace its checksums. For builds without an executable, set `one-lsp.serverDownload` to `never` to block server downloads.

Disable `one-lsp.autoDownloadSources` to avoid automatic Maven source requests. Explicit build imports can execute project code. The optional review server can read Git history and perform authorized merges. Keep it separate from untrusted clients and provide only the intended access to repository data.

Report security concerns privately through GitHub's **Report a vulnerability** action if available. Otherwise request a private contact from the maintainers without posting sensitive details. Never include tokens, proprietary source, full logs, environment dumps or private repository paths in a public report.
