# KBO

<img src="public/logo.svg" width="96" alt="KBO logo" align="right" />

[![CI](https://github.com/ada87/kbo/actions/workflows/ci.yml/badge.svg)](https://github.com/ada87/kbo/actions/workflows/ci.yml)

Knowledge Base Organizer. Own your knowledge base.

KBO is a local-first knowledge base for AI-generated and agent-maintained notes:

- **Built-in sync.** Git now; WebDAV / S3 planned. No plugins.
- **Base as control plane.** Devices, Vaults, Replicas, sync and backups live in `base.json`.
- **Read-first.** Markdown stays as plain files; KBO keeps a fast read path for people and agents.
- **Local web UI.** `kbo web` starts a loopback-only reader and Base manager. No account, no cloud required.
- **Built-in AI assistant (BYOK, read-only MVP).** Chat with your document library using your own API key; write proposals are next.
- **Ordinary materials.** Register local folders, code roots and environment variable names so the assistant can read them without touching Vaults.
- **Add-ons.** Optional capabilities (secure notes, materials, clipboard, inbox) stay off until activated; core stays free of them.
- **Agent interface.** `kbo mcp` is read-only by default; Base management never goes through MCP.

## Requirements

- Node.js 22+
- Git on PATH for Git sync
- Optional: Rust toolchain to build the age snapshot helper

## Quick start

```bash
npm install
npm run web:build

# start a local web UI against a Base directory
npm run kbo -- web --base ./my-base
```

The terminal prints a one-time URL with a token and opens the browser. `Ctrl+C` stops the server.

Create a Base and add a Vault:

```bash
npm run kbo -- init --base D:/kbo-base --device my-pc --name "My PC"
npm run kbo -- join --base D:/kbo-base --device my-pc \
  --vault notes=D:/notes --clone
```

Read from the CLI or MCP:

```bash
npm run kbo -- vaults --base D:/kbo-base
npm run kbo -- search "meeting" --base D:/kbo-base --json
npm run kbo -- read notes:inbox/idea.md --base D:/kbo-base
npm run kbo -- mcp --base D:/kbo-base
```

## Commands

```text
kbo web        local reader + Base manager
kbo init       create base.json and this device
kbo join       register a device / replica, optionally clone a Git vault
kbo vaults     list available vaults
kbo list       recent documents
kbo search     search titles and contents
kbo read       read a document
kbo create     create a Markdown document (requires --allow-write)
kbo sync       Git plan/apply
kbo snapshot   create / list / restore encrypted snapshots
kbo secret     local encrypted keys and variables
kbo mcp        stdio MCP server, read-only by default
```

## Snapshots

Snapshots use age passphrase encryption. The passphrase is read from `KBO_SNAPSHOT_PASSPHRASE` or `--passphrase-env`; it is never written to `base.json`.

Build the native helper once:

```bash
cargo build --release --manifest-path native/Cargo.toml
```

## Layout

```text
src/base/      control plane: store, service, sync, snapshot, HTTP, scheduler
src/ai/        BYOK assistant: profiles, provider, tools, sessions, streaming
src/cli/       CLI
src/mcp/       stdio MCP server
src/sync/      Git and cloud providers
src/vault/     document store, snapshots, restore
src/web/       Base UI and reader
desktop/       Electron Forge shell
scripts/       CLI and dev server entry points
native/        age snapshot helper (Rust)
tests/         core tests
docs/          requirements, roadmap, distribution, theme plan
```

## Status

Pre-release. No npm release yet; `kbo` on npm is reserved. PC desktop shell is a separate distribution.

## Docs

- `docs/vault-base-requirements.md`
- `docs/vault-base-roadmap.md`
- `docs/ai-assistant.md`
- `docs/addons.md`
- `docs/add-vault.md`
- `docs/commands.md`
- `docs/design.md`
- `docs/materials.md`
- `docs/startup.md`
- `docs/storage-layout.md`
- `docs/distribution.md`
- `docs/desktop.md`
- `docs/frontend-selection.md`
- `docs/theme-plan.md`
- `docs/secrets.md`

## License

MIT. See [LICENSE](LICENSE).
