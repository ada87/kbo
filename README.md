# KBO

<img src="public/logo.svg" width="96" alt="KBO logo" align="right" />

Knowledge Base Organizer. Own your knowledge base.

KBO is a local-first knowledge base for AI-generated and agent-maintained notes:

- **Built-in sync.** Git now; WebDAV / S3 config accepted, cloud providers not yet implemented. No plugins.
- **Base as control plane.** Devices, Vaults, Replicas, sync and backups live in `base.json`.
- **Read-first.** Markdown stays as plain files; KBO keeps a fast read path for people and agents.
- **Local web UI.** `kbo web` starts a loopback-only reader, Base manager and AI assistant. No account, no cloud required.
- **Built-in AI assistant (BYOK, read-only MVP).** Chat with your document library using your own API key; write tools remain gated behind read-only defaults. Profiles, sessions and model cache live under `KBO_HOME/ai*`; API keys are stored in the OS credential store or session memory.
- **Secure secrets.** `kbo secret` manages the encrypted `secrets.enc` store (`scrypt` + AES-256-GCM), shared with snapshots and the desktop shell.
- **Ordinary materials.** Register local folders, code roots and environment variable names so the assistant can read them without touching Vaults.
- **Add-ons.** Optional capabilities (secure notes, materials, clipboard, inbox) stay off until activated; core stays free of them.
- **Agent interface.** `kbo mcp` is a stdio JSON-RPC server, read-only by default; Base management never goes through MCP.

## Requirements

- Node.js 22+ (frontend build and TypeScript typecheck)
- Rust toolchain for the CLI, crates and Tauri desktop shell
- Git on PATH for Git sync
- `tar` with zstd support for snapshots (`crates/snapshot-crypto` handles age encryption)

## Quick start

```bash
pnpm install

# Rust CLI
pnpm kbo init --base D:/kbo-base --device my-pc --name "My PC"

# 在桌面壳 / Setup 或 kbo web 的 Base 页添加 Vault 后，绑定本机 replica：
pnpm kbo join --base D:/kbo-base --device my-pc \
  --vault notes=D:/notes
pnpm kbo vaults --base D:/kbo-base
pnpm kbo search "meeting" --base D:/kbo-base --json
pnpm kbo read notes:inbox/idea.md --base D:/kbo-base
pnpm kbo create --base D:/kbo-base --vault notes \
  --title "Idea" --content "# Idea" --allow-write

# Local web UI (requires `pnpm web:build` first)
pnpm kbo web --base D:/kbo-base
```

`pnpm kbo` runs `cargo run -q -p cli --`. The Tauri desktop shell is under `apps/gui/` and calls the same Rust crates (`crates/base`, `crates/vault`, `crates/service`) directly through `Arc<service::AppState>`; there is no Node host sidecar.

## Commands

```text
kbo web        serve the local web UI and API on loopback        (Rust)
kbo init       create base.json and this device                  (Rust)
kbo join       register a device / replica                       (Rust)
kbo vaults     list available vaults                             (Rust)
kbo list       recent documents                                  (Rust)
kbo search     search titles and contents                        (Rust)
kbo read       read a document                                   (Rust)
kbo create     create a Markdown document (requires --allow-write) (Rust)
kbo sync       plan or apply vault sync (Git)                    (Rust)
kbo snapshot   create, list or restore encrypted snapshots       (Rust)
kbo secret     manage encrypted secrets (init/list/set/get/remove) (Rust)
kbo mcp        run the stdio MCP server (read-only by default)   (Rust)
```

## Snapshots

Snapshots use `crates/snapshot-crypto` for age passphrase encryption and `tar --zstd` for archives:

```bash
cargo build --release -p snapshot-crypto
```

The snapshot tests and `kbo snapshot` look for the helper on PATH or via `KBO_SNAPSHOT_CRYPTO`.

## Layout

```text
apps/gui/         Tauri 2 desktop shell (Rust, direct state; no Node sidecar)
apps/cli/         Rust CLI (clap)
crates/base/      base.json schema/store/doctor/BaseService/git/sync/snapshots
crates/vault/     document store, BaseDocumentStore, directory detection
crates/service/   AppState + base_call dispatch, HTTP server, MCP, AI, secrets, materials
crates/snapshot-crypto/  age snapshot helper
web/              setup, ai, reader, workspace, base pages + frontend lib
docs/             requirements, roadmap, distribution, theme plan
```

## Status

Pre-release. The Rust migration is complete: CLI, Tauri desktop shell, Base/Vault/Reader core, sync (Git), snapshots, secrets, materials, AI assistant, MCP and `kbo web` all run on Rust. The old TypeScript reference core has been removed. WebDAV/S3 sync providers, template installation and document write proposals remain future work.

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
