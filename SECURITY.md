# Security and privacy

Review the source, submodule and build inputs before installing. Use the trusted workspace feature only for projects you have reviewed. The language packs contribute static editor assets. [One LSP Core](https://github.com/polymorphicat/one-lsp/blob/dev/SECURITY.md) starts the server, maintains indexes and handles dependency downloads.

Disable `one-lsp.autoDownloadSources` to avoid automatic Maven source requests. Explicit build imports can execute project code. The optional review server can read Git history and perform authorized merges. Keep it separate from untrusted clients and provide only the intended access to repository data.

Report security concerns privately through GitHub's **Report a vulnerability** action if available. Otherwise request a private contact from the maintainers without posting sensitive details. Never include tokens, proprietary source, full logs, environment dumps or private repository paths in a public report.
