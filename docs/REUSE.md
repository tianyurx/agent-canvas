# Workflow components and licenses

The Mac app serves the same Vite and React interface on loopback for a connected chat. It uses the existing React Flow graph, workflow validation, local storage and account checks. The chat handles the roles. Canvas records reports, applies ordering and keeps versions.

- The Rust MCP server uses rmcp over stdio. The local page uses tiny_http and a limited command list. The plugin launches the installed app. It contains no model credentials or service daemon.
- Agent Companies folders use COMPANY.md and agents/<name>/AGENTS.md. The importer reads text and asks you to review inferred order. It does not install a runtime. The [catalog](../templates/workflows/catalog.json) contains three Canvas examples and ten adaptations of [paperclipai/companies at 514503b](https://github.com/paperclipai/companies/tree/514503b). Each adaptation retains its source and [MIT notice](WORKFLOW-LICENSES.txt). The same notices ship under Contents/Resources.
- JSZip 3.10.2 (MIT option) reads archives, yaml parses front matter and Papa Parse 5.7.2 (MIT) reads CSV. Imported instructions and model suggestions require review. Selecting an input grants no access to another file.
- The GitHub search feature sends queries, project names and file paths to GitHub on demand. This release ships no third-party workflow engine, marketplace account or paid SaaS connection.

See [third-party notices](THIRD_PARTY_NOTICES.txt), [privacy](PRIVACY.md) and [workflow limits](WORKFLOWS.md#limits).
