# DEV.md

## Setup

```sh
mise trust && mise bootstrap
```

## Commands

```sh
mise run lint
mise run format
mise run typecheck
mise run test
mise run build:broker
mise run check      # full verification gate
mise run smoke      # isolated real Pi/tmux integration; see SMOKE.md
mise run bench      # repeatable indexing/search/hook measurements; see SMOKE.md
mise run release X.Y.Z  # cut a release from a green main; see docs/release.md
```

Single test file:

```sh
mise run test -- test/session-search.extract.test.ts
```

Pi loads extension code directly from TypeScript source. Only the detached messaging broker is compiled, by `build:broker`, and committed to repo in `dist/`.

## Code Style

- All extension registration (`pi.on`, `pi.register*`) should exist only in `install.ts` files. Implementations should be in sibling modules.
- Ensure runtime type safety with a schema: `@earendil-works/pi-schema` through `extensions/shared/schema.ts` in any module `roam/` reaches, TypeBox through `extensions/shared/typebox.ts` in modules only Pi loads. Pi supplies TypeBox and Roam doesn't. pi-schema objects are closed unless you pass `{ open: true }`
- Do not change production types to make tests easier; mock the real type instead.
- Treat the SQLite index as a read-layer cache; anything durable must be stored within the session file directly
- Never be afraid to break backwards compatibility if it serves to better solve the current goal
- Name tools and args for the call you want the model to make; the name outweighs its description. snake_case for both.

## Gotchas

- Wrap multi-step writes in `db.transaction(fn)` which enforces immediate — a deferred read-then-write transaction fails with `SQLITE_BUSY` on the snapshot upgrade
- SQLite is accessed via each runtime's built-in driver: `bun:sqlite` under bun, `node:sqlite` otherwise
- Open the session index through `withSessionIndex`. Rebuild a valid index by replacing its contents in place, in one transaction, so open connections stay on the live file; rename a new file in only when the index is missing or corrupt. Leave `.lock.sqlite` on disk, since SQLite releases its lock when a process exits. Before changing locking, rebuilds, or journal mode, read the comments in `extensions/shared/session-index/recovery.ts` and `sqlite.ts`.
- use `.ts` extensions for repo-local imports
- the broker runs under raw Node with no `node_modules` beside it; nothing in its import graph may import a package, TypeBox included
- pi tracks `main` for git installs, so every commit must carry a `dist/` that matches its source; the pre-commit hook rejects a stale one

## Project structure

Each feature is a directory under `extensions/`, entered through its `install.ts`. Shared code, including the session index, is in `extensions/shared/`. `extensions/pi-sessions.ts` is the composition root: it owns feature toggles, dependency wiring, and the only `session_start` and `session_shutdown` subscriptions. `roam/` is the Pi Roam plugin; see `roam/README.md`.
