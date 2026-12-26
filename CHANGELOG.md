# Changelog

## [Unreleased]

### Changed

- Pi Sessions is discoverable in npm searches for Pi Roam plugins, alongside the existing Pi package listing.

## [0.26.1] - 2026-12-26

### Fixed

- Pi no longer warns at startup that Pi Sessions must declare `typebox` in `peerDependencies`. The package now takes TypeBox from Pi and carries the one schema library its Pi Roam plugin needs ([#118](https://github.com/thurstonsand/pi-sessions/issues/118), thanks [@ruttybob](https://github.com/ruttybob)).
- The [folder install](roam/README.md#install) for Pi Roam builds without npm works on a clean machine. It used to leave the plugin unable to build, and it downloaded all of Pi. It now downloads only `pi-sessions`.
- Installing in Pi Roam with `npm:pi-sessions` works when your npm registry blocks other packages. npm used to look up this package's development tools and fail if any was refused.

## [0.26.0] - 2026-12-22

### Added

- On a [single-user Pi Roam](roam/README.md), every agent can search and recall all indexed sessions and subagent conversations, including private ones. Main agents can launch sessions across projects from a briefing. Pi Sessions refreshes Roam titles using the TUI's auto-title settings.

## [0.25.2] - 2026-12-20

### Fixed

- `session_recall` can now find and read all of a long entry, such as a large tool result. Its reader used to cut every entry at 12,000 characters, even with `tool_output: "whole"`, and search only sees the first 500 characters of a tool result, so text deeper in one could be neither found nor read. The reader's tools now follow Pi's `grep` and `read`: `recall_grep` searches the full text of the session and returns entry ids and line numbers, `recall_read` shows one entry in full from any line, up to 2,000 lines or 50KB at a time, and `recall_skim` shows a range of entries with tool output shortened to previews ([#111](https://github.com/thurstonsand/pi-sessions/issues/111), thanks [@VladimirGVP](https://github.com/VladimirGVP)).

## [0.25.1] - 2026-12-09

### Fixed

- `session_recall` no longer overflows the context window on long sessions with many compactions or large opening prompts. Instead of inlining every span and compaction summary into turn 1, the reader starts with a compact overview and inspects spans on demand via `recall_map` ([#97](https://github.com/thurstonsand/pi-sessions/pull/97), thanks [@gpicron](https://github.com/gpicron)).
- `session_recall` now surfaces provider errors immediately instead of retrying three times into a generic fallback answer.

## [0.25.0] - 2026-12-03

- **Pi RPC mode and T3 Code** - `/title`, `/session-index`, and handoff children now work when Pi runs under an RPC host such as T3 Code.

### Added

- `/title` and `/session-index` work in Pi's RPC mode, such as Pi inside T3 Code. They ask through the host's select and confirm dialogs instead of the terminal panels, which RPC hosts cannot show. `/title` shows the last auto-title error in its first dialog, since there is no clipboard to copy it to.

### Changed

- Requires Pi `1.8.0` or later. Update Pi before updating pi-sessions.

### Fixed

- Standalone `session_recall` now includes the reader model's tokens and cost in the calling session's Pi usage totals, even when the reader needs another attempt or stops without an answer.
- On Pi 1.8.0, a handoff into another folder that has no Pi sessions yet creates its child instead of failing, and Herdr workers start in Git Bash panes on Windows.
- The title wizard, handoff panels, session picker, and index panel now follow Pi's configured selection keys. Their hints show the keys Pi will actually accept.
- In RPC mode, `/title folder` and `/title pi` ask which sessions to retitle before titling any, like the terminal wizard. They used to start retitling at once.
- A handoff session opened by an RPC host generates its draft and asks to start, edit, or put it in the editor. It used to report "Cancelled" at once and drop the handoff, because RPC mode never shows the loader it waited on.
- `/handoff` in RPC mode now says that the board needs Pi's terminal UI, instead of asking for interactive mode.
- A subagent whose worker exits as it starts, such as one whose `pi` command fails in the worker's shell, no longer leaves its parent waiting for a report that never comes. About two seconds after launch, without delaying the launch, the parent gets a message that the subagent exited before it started its task. `subagent_list` and the handoff board show it as interrupted instead of starting forever.

## [0.24.0] - 2026-11-22

### Changed

- Raised the minimum supported Pi version to `1.6.0`. Older versions are no longer supported.
- Message, handoff, recall, and session-list cards in the transcript reuse their rendered lines while they are unchanged, instead of re-wrapping the whole message body on every frame. While Pi streams a reply, pi-sessions' share of each frame drops by about 98% in sessions with long messages. A card still redraws when its content, expansion, width, or theme changes.

### Fixed

- The session index rebuild panel's cancel hint redraws and stays clickable on Pi 1.6.0.
- Collapsed search results and session receipts show the host Pi's configured expand shortcut, even when the extension has a separate copy of Pi installed.
- A peer message that arrives while an interactive session is mid-turn is no longer lost when that turn is aborted with Escape or `session_cancel_turn`. Pi drops it from the steering queue on abort; pi-sessions now delivers it again as soon as the aborted run settles, instead of at the next session start. ([#77](https://github.com/thurstonsand/pi-sessions/issues/77))
- Automatic retitling counts user turns that a compaction summarized, so it no longer waits extra turns after every compaction. ([#78](https://github.com/thurstonsand/pi-sessions/issues/78))

## [0.23.4] - 2026-11-17

### Changed

- Codemode scripts can call `subagent_launch`, so one script can start several subagents. `session_handoff` stays out of scripts, because a peer launched from a script would never appear on the handoff board.

### Fixed

- A handoff or subagent now starts its first turn only after every extension has finished starting, so that turn sees the tools that extensions such as codemode and MCP add at startup. It used to start while those were still being added, and providers that tie thinking to the exact tool list, such as Anthropic, could then reject the conversation.
- A handoff or subagent launched into a symlinked directory, such as `/tmp` on macOS, now starts with its prepared session. The child Pi resolved the symlink and looked for the session in a different directory, so it started an empty session instead.

## [0.23.3] - 2026-11-16

### Fixed

- Session messaging now works when `PI_CODING_AGENT_DIR` points away from `~/.pi/agent`, such as in a container where `~/.pi/agent` is missing or not writable ([#73](https://github.com/thurstonsand/pi-sessions/pull/73)). The broker used to put its socket under `~/.pi/agent` regardless; it now lives under the agent directory Pi reports, alongside the session index.

## [0.23.2] - 2026-11-15

### Changed

- Session index schema version 17. The index rebuilds itself on the next session start.

### Fixed

- A session with thousands of child sessions no longer makes indexing each new child hold the index's write lock for 30 seconds or more, which made other sessions fail with `database is locked` ([#70](https://github.com/thurstonsand/pi-sessions/issues/70)). The index no longer stores a row for every pair of related sessions; lineage is worked out from parent links when it is read, so indexing a session costs the same however large its family is.

## [0.23.1] - 2026-11-12

### Added

- `sessions.autoTitle.model: "session"` titles each session with its own model and never falls back to the hosted defaults ([#67](https://github.com/thurstonsand/pi-sessions/issues/67)).

### Changed

- `/title folder` and `/title pi` resolve the title model per stored session, so a stored session's last resort is its own model rather than the model of the session running the command.

### Fixed

- Without tmux and outside Herdr, such as in Git Bash on Windows, sessions no longer report `Subagent lifecycle failed: Failed to list windows with tmux: spawn tmux ENOENT` at every start and exit ([#69](https://github.com/thurstonsand/pi-sessions/issues/69)). Subagents are disabled there instead: `subagent_launch`, `subagent_list`, `subagent_send`, and `subagent_cancel` are hidden, and Pi shows one warning when it starts. Set `sessions.subagents.enable` to `false` to silence it.

## [0.23.0] - 2026-11-04

### Changed

- Model-facing tools and arguments are renamed for the call they make, all in snake_case, with no tool or argument aliases:
  - `session_reachable` → `session_list`, `session_ask` → `session_recall`, `session_cancel` → `session_cancel_turn`.
  - `session_handoff` and `subagent_launch`: `goal` → `briefing`, `requestResponse` → `report_back`, `thinkingLevel` → `thinking_level`.
  - `session_send_message` and `subagent_send`: `requestResponse` → `report_back`.
  - `submit_task_report`: `nextSteps` → `next_steps`.
  - Inside `session_recall`, the navigation agent's `session_search` and `session_read` are now `recall_search` and `recall_read`; `recall_read` takes `entry_id`, `to` (was `pathTarget`), and `tool_output: trimmed | whole` (was `body: preview | full`); `provide_results` and `create_handoff_context` take `relevant_files` and `open_questions`.
- The `sessions.ask` settings block is now `sessions.recall`.
- `session_recall`, `session_search`, `session_list`, `subagent_list`, `session_cancel_turn`, `subagent_cancel`, and `submit_task_report` show only their name on the tool call row. Pi 1.5 otherwise prints every argument there, repeating what the result already shows.
- Tool output the model reads is snake_case too: `session_list`/`subagent_list` sessions, `session_search` and `session_recall` results and structured content, and the launch receipt `session_handoff` and `subagent_launch` return.
- Persisted handoff, bootstrap, subagent ledger, report, and received-message entries record `briefing`, `reportBack`, and `next_steps`. Entries written by earlier releases are read with their old names, so existing subagents, pending bootstraps, reports, and the index's handoff briefings carry over.
- Session index schema version 16. The index rebuilds itself on the next session start.

## [0.22.1] - 2026-11-02

### Added

- Pi 1.5 shows pi-sessions' release notes after an update, including for git installs.

### Changed

- Node 26 is supported: `engines` is now `>=24`.
- Updated Pi development dependencies to 1.5.0.

## [0.22.0] - 2026-10-26

### Added

- Hosts may claim recall with `{ name, peers: true, recall: true }`. Pi-sessions then leaves `session_search` and `session_ask` to the host, while keeping its index and subagent tools. Recall tools register after host discovery, remain available from the first turn in standalone Pi, and stay suppressed across `/reload` in a hosted session. Peer-only host claims remain supported.

## [0.21.2] - 2026-10-26

### Fixed

- On Windows, `session_search`'s `repo` filter now matches. Repo roots were stored with backslashes and never compared equal to the query's path.

### Changed

- Session index schema version 15. The index rebuilds itself on the next session start; other Pi windows still on an older pi-sessions show a `/reload` warning until reloaded.

## [0.21.1] - 2026-10-25

### Fixed

- On Windows, running Pi in a Herdr pane no longer fails at session start with `connect ENOTSOCK`: pi-sessions now reaches Herdr over its named pipe ([#49](https://github.com/thurstonsand/pi-sessions/issues/49)). Subagents in Herdr now launch through the same shell as Pi's bash tool (Git Bash on Windows, or your `shellPath`) instead of `/bin/sh`.

## [0.21.0] - 2026-10-25

### Added

- **Herdr support.** When you run Pi in Herdr, subagents open in their own background tab in your workspace instead of a hidden tmux window. Herdr tracks each one as its own agent, so your session's status no longer gets stuck on "working" after launching a subagent ([#15](https://github.com/thurstonsand/pi-sessions/issues/15)). A finished subagent closes its tab on its own, unless you're looking at it. Directional handoffs open Herdr splits, and the handoff board's "copy observe" jumps to the subagent's tab. Inside Herdr, tmux is no longer needed for subagents.

### Changed

- If you run tmux inside Herdr, handoffs and subagents now open in Herdr instead of tmux.
- Updated Pi development dependencies to 1.4.0.

## [0.20.2] - 2026-10-21

### Fixed

- Reloading or starting a new session while the session index is still being built no longer crashes Pi or leaves a false "Session indexing failed" message with a retry delay. If a newer pi-sessions version takes over the index during that build, the older one now only asks you to `/reload`.

## [0.20.1] - 2026-10-21

### Fixed

- A message or subagent report that arrives while a session is compacting now starts a turn once the compaction finishes, instead of sitting unanswered; a subagent is no longer reminded or closed around it.
- An ambiguous model pattern in settings or an agent profile now names the matching providers and says to use `provider/model`, instead of pointing at Pi's `--provider` CLI flag.
- Launches, `session_ask`, and auto-titles no longer intermittently fail with no available models at the start of a session.
- The session index no longer drops turns while another session rebuilds or reconciles it, or after an older pi-sessions version switched it to WAL; a write blocked by a rebuild waits for it to finish. A rebuild now updates the existing index in place instead of replacing the file. 0.20.0 could also leave uncommitted rows in the index if a process was killed mid-write; that write is now rolled back.

## [0.20.0] - 2026-10-15

### Added

- **Agent profiles for subagents.** `subagent_launch` takes an optional `agent` naming a Markdown file in `~/.pi/agent/agents/`, in Claude Code's subagent format; move it with `sessions.subagents.agentsDir`. The profile's body follows the standard subagent instructions in the subagent's system prompt, its `model` and `thinkingLevel` apply unless the launch sets its own, and `tools` narrows the subagent's tools. The prompt guidelines list each profile with its description, and a missing or malformed profile fails the launch.

### Changed

- Pressing Escape in a subagent's pane pauses it. The child no longer gets a "submit_task_report now" reminder or closes on a second Escape; it stays open and still owes its parent a report. Prompting it again resumes the paused turn, and a report sent before the Escape still counts. `subagent_cancel` from the parent is unchanged.
- Updated Pi development dependencies to 1.3.0 and Renovate to 44.155.1.

## [0.19.0] - 2026-10-15

- **Peer coordination can be handed to a host** - An extension such as Agent Switchboard can take over the peer tools in its sessions, and subagents get their own `subagent_*` tools.

### Changed

- **Host API.** The channel is now `pi-sessions:hosts`, and it takes only `{ name, peers: true }`: a host that registers it owns peer coordination, and pi-sessions registers none of its peer tools in that session. `pi-sessions:hosts:v1`, with its `launch`, `listSessions`, and `wake`, and the external-host launch targets, are gone.
- **Peer and subagent tools are separate.** `session_reachable`, `session_send_message`, `session_cancel`, and `session_handoff` address user-facing sessions only; subagents have `subagent_list` (the old `branch` and `tree` scopes), `subagent_send`, `subagent_cancel`, and `subagent_launch` (the old `session_handoff` `launch: "subagent"`). Both sets come from one implementation over a session directory.
- `requestResponse` is required on `session_send_message`, `subagent_send`, `session_handoff`, and `subagent_launch`; the model decides each time instead of inheriting a default.
- Updated Pi development dependencies to 1.2.0.

### Added

- A `pi-sessions.lineage` custom entry, `{ parentSessionId, parentSessionFile? }`, names a session's parent when the transcript's first line, pi's session header, names none, so another extension can record lineage that the index keeps.

### Fixed

- A subagent's report could arrive marked recovered instead of live when the parent reconciled, by listing or messaging its subagents, between the child saving the report and sending it. A running child's report is left to its own send; recovery waits until the child stops.

## [0.18.1] - 2026-10-15

### Changed

- `sessions.autoTitle.tokenBudget` now defaults to 512 instead of 64, so models that reason before answering have room to produce a title without raising the setting by hand.

## [0.18.0] - 2026-10-14

### Fixed

- Auto-title requests now carry the titled session's id, so session-routed providers such as OpenCode Go accept them instead of rejecting every request with `400 MissingSessionID`. Bulk `/title` runs send each stored session's own id.

### Changed

- Updated Pi development dependencies to 1.1.0 and Renovate to 44.148.5.

## [0.17.0] - 2026-10-10

### Added

- A project's `.pi/settings.json` now overrides the `sessions` settings in `~/.pi/agent/settings.json`, merged the way pi merges its own settings: nested objects key by key, project values win.
- `sessions.handoff.deferred.enable` (default `true`) turns the `deferred` launch off. With `sessions.subagents.enable` also off, `session_handoff` offers only host and split launches.

## [0.16.0] - 2026-10-09

### Fixed

- Session indexes recover automatically and reconcile transcripts at startup, even with search disabled. Concurrent rebuilds coordinate, preserve unreadable databases, skip malformed transcripts, and back off after failures. `/session-index` can rebuild immediately.
- Older clients show a persistent `/reload` warning instead of using or downgrading newer index schemas.

### Changed

- Updated Pi development dependencies to 1.0.4 and Renovate to 44.138.0.

## [0.15.0] - 2026-10-08

- **Host extension API** - Other Pi extensions can now decide where handoff sessions run, and let messages wake their dormant sessions. See [Host extension API (v1)](README.md#host-extension-api-v1).

### Added

- External hosts can register over `pi-sessions:hosts:v1` to launch user-facing handoffs, list open sessions, and wake dormant sessions on message delivery. External hosts replace split launch targets; deferred launches and parent-owned subagents remain separate.

## [0.14.3] - 2026-10-08

### Fixed

- A dormant subagent woken by a message now always has `submit_task_report` available. Before, the message could start its turn before the session finished starting up, so the subagent couldn't answer with the report tool.

## [0.14.2] - 2026-10-08

### Fixed

- Subagent bookkeeping no longer fails when the tmux server is shutting down at the same moment, which tmux reports as `server exited unexpectedly` or `no current target`. A subagent launch that hits a dying server now starts a fresh one.
- Subagent lifecycle failures now show as a one-line error notice. Before, they could fill the screen with a stack trace, or crash pi when they came from a background poll.

## [0.14.1] - 2026-10-04

### Fixed

- Session indexing no longer records a file as changed when an `edit` or `write` called from inside another tool, such as a codemode script, failed.
- `session_reachable` is now marked read-only, like `session_search` and `session_ask`.

## [0.14.0] - 2026-09-30

### Added

- `session_search`, `session_ask`, and `session_reachable` now declare an `outputSchema` and return `structuredContent`, so codemode scripts receive typed data instead of text.

### Changed

- Raised the minimum supported Pi version to `0.99.1`. Older versions are no longer supported.
- `session_handoff` and `submit_task_report` are `model-only`; codemode scripts cannot call them.

### Fixed

- Session indexing now records file touches from tools called inside other tools, such as codemode scripts.
- Mouse-wheel navigation in the session picker, handoff board, and title wizard now follows Pi's `fullscreenWheelScrollLines` setting.

## [0.13.1] - 2026-09-28

### Fixed

- Adapted handoff instructions to Pi’s new system-prompt sections.

## [0.13.0] - 2026-09-28

### Added

- Added mouse controls to the session picker, handoff board, session index, handoff review, and title wizard. Keyboard controls remain available.
- Added `sessions.subagents.contextLimit` to compact subagent context above a configured token limit.

### Changed

- Subagents now can only use `submit_task_report` to report to their parent. `session_ask` now refuses running subagent sessions (`session_send_message` is the intended tool).
- Raised the minimum supported Pi version to `0.87.1`. Older versions are no longer supported.

### Fixed

- Subagent instructions now occupy a named system-prompt section so other extensions can change the prompt without pi-sessions restoring an earlier version.
- `session_search` now fills the requested result budget when some FTS matches are filtered out, while using less memory during indexing.
- Auto-title now sends one-off model calls through Pi's authenticated model registry.
- Fixed recovered subagent reports racing with child shutdown under Pi 0.87's deferred settled-turn handling.

## [0.12.1] - 2026-08-08

### Fixed

- `session_search`'s `sort` parameter now describes its accepted values, so agents stop inventing plausible-sounding orderings like `recency` and failing validation.

## [0.12.0] - 2026-08-04

- **Handoff model roster** - Handoffs now launch child sessions only on configured models.

### Added

- Added `sessions.handoff.roster`, listing the models a handoff may launch a child session on.

### Changed

- Changed the models a handoff may use when no roster is configured: it now follows pi's own `enabledModels` scoping, falling back to every authenticated model only when nothing is scoped.

## [0.11.2] - 2026-08-04

### Changed

- The handoff tool card only shows the resume command for deferred handoffs now. You can still copy the command from the `/handoff` pane.

### Fixed

- Subagents now start with `--approve` so they don't just hang forever waiting for user input to trust a folder.
- A handoff that fails to write its prompt now says why in the new session. It will retry on every startup until the first user message is sent.
- Handoff prompt generation now reports errors from the model provider.

## [0.11.1] - 2026-07-28

### Fixed

- Fixed a message referencing `session_search` when it should have been referencing `session_reachable`.

## [0.11.0] - 2026-07-28

- **Dependency-free install** - The session index moved to Node's built-in SQLite and the messaging broker ships pre-compiled, so pi-sessions now installs with no runtime dependencies and no native build step.

### Added

- Added `session_reachable` for listing the sessions the current session can address: `scope: "user"` for live user-facing sessions, `scope: "branch"` or `"tree"` for owned subagents. It ships with session messaging and needs no new toggle; when subagents are disabled the parameter disappears and the tool lists live sessions only.
- Added `sessions.autoTitle.tokenBudget` (default 64) for pointing auto-title at a model that reasons before answering, which otherwise spends the whole budget thinking and never reaches a title.
- Added `sessions.autoTitle.persistRuns` (default false), which records each title request as a standalone Pi session under `pi-sessions/session-auto-title/`, matching how session_ask and handoff already persist their runs.

### Changed

- `session_search` no longer accepts `live` or `relationScope`, and results no longer carry `state`, `depth`, `onActiveBranch`, or the `scope` totals block. Use `session_reachable` with the matching scope instead; `kind` still works. Search is now a pure index query.
- Changed the session index to use Node's built-in `node:sqlite` instead of better-sqlite3, removing the node-gyp compile that npm 12 blocks by default and that restricted registries could not satisfy. No reindex is required.
- Changed reachable-session discovery to exclude the current session and other sessions' subagents, and to read the subagent roster directly rather than intersecting it with the index, so a freshly launched worker shows up before the indexer catches it.
- Raised the minimum supported Pi version to 0.82.1 and made custom message renderers honor Pi's configured output padding; handoff kickoff, incoming message, and subagent report blocks no longer sit misaligned under a non-default `outputPad`.

### Fixed

- Fixed git installations never producing a messaging broker, which left session messaging and subagents unavailable. The compiled broker is committed to the repository, so it survives the `git clean` Pi runs on update, and it no longer loads TypeBox or anything else from `node_modules`.
- Fixed sibling subagents launched in the same turn racing to create their shared tmux session, where all but one failed with `duplicate session: pi-<id>` and only succeeded on a retry.
- Fixed handoff, session_ask, and auto-title dropping natively registered extension providers such as pi-claude-bridge, which made their models unresolvable in nested sessions.
- Fixed a full reindex aborting with `FOREIGN KEY constraint failed` when a session's parent transcript was not itself indexed.
- Fixed auto-title reporting "Model returned an empty title" when the model had actually exhausted its token budget; the failure now names the cause and points at `sessions.autoTitle.tokenBudget`.

### Removed

- Removed the undocumented `~/.pi/agent/pi-sessions/auto-title-debug.jsonl`, which mirrored whole conversation transcripts outside their session files and grew without bound. Nothing writes it anymore; delete any existing copy.

## [0.10.0] - 2026-07-26

### Added

- Added `sessions.handoff.model` and `sessions.handoff.thinkingLevel` settings for choosing the agent that builds handoff prompts.

### Fixed

- Fixed subagents shutting down while their own delegated children were still running, allowing nested delegation chains to wait for reports and complete normally.
- Fixed the session messaging broker failing to start from npm installations on Node.js 24 by packaging and consistently launching a compiled JavaScript broker.
- Fixed git installations never producing the compiled broker, which left session messaging and subagents unavailable; the compiled broker is now committed to the repository instead of built during installation.

## [0.9.0] - 2026-07-23

- **Background subagents** - Delegate work to detached tmux sessions with durable reports, follow-up messaging, cancellation, wake and recovery behavior, and lifecycle management from the handoff board.

### Added

- Added detached tmux subagents that report results to their parent, wake when messaged, recover missed reports, and can be cancelled or resumed after interruption.
- Added the `/handoff` board for inspecting and managing subagents and user-created child sessions.
- Added `session_cancel` for aborting another live session or stopping an owned subagent.
- Added `kind` and `relationScope` filters to `session_search` for finding user sessions or subagents globally, within the current branch, or across the session tree.
- Added model, thinking-level, and launch targeting to `session_handoff`, including deferred, tmux split, Ghostty split, and background subagent launches.
- Added durable handoff launch receipts, sent-message receipts, and model-visible handoff kickoff records.
- Added support for Pi's `max` thinking level and configurable auto-title thinking levels.

### Changed

- Changed `/handoff` to open the management board; launch new sessions through `session_handoff` instead.
- Renamed the `detached` launch target and related settings to `deferred`; use `launch: "deferred"` and `sessions.handoff.deferred.copyToClipboard`.
- Moved feature toggles from `sessions.features.<name>` to `sessions.<name>.enable`.
- Raised the minimum supported Pi version to `0.80.10` and consolidated package loading behind one composition-root extension; package users do not need to change their installation.
- Changed the session index schema to version 13; rebuild the index with `/session-index` after upgrading.

### Fixed

- Fixed `session_ask` cancellation leaving its nested agent running after the outer request was aborted.
- Fixed handoff children created for another working directory to use that project's default session directory, producing self-locating resume commands.

## [0.8.0] - 2026-07-08

### Added

- Added `sessions.autoTitle.timeoutSecs` setting to configure the auto-title request timeout; default stays 15s.

## [0.7.2] - 2026-07-08

### Changed

- Tightened the tool prompt copy for `session_ask`, `session_handoff`, `session_search`, and `session_send_message` so the injected agent guidance is terser and more consistent.

## [0.7.1] - 2026-07-06

### Fixed

- Fixed session messaging on the Bun-compiled Pi release binary, where starting Pi spawned an unbounded series of agent sessions instead of the messaging broker; the broker now launches once and messaging works under Bun.
- Fixed the detached broker failing to resolve `typebox` in `--omit=dev` installs by moving it to a runtime dependency.

## [0.7.0] - 2026-07-05

- **Reworked session search** - Boolean query parsing, BM25/recency-scored ranking, and evidence arrays replace ad hoc filtering and single-snippet matches.
- **Live session discovery** - `session_search` can now find currently running sessions with `live: true`, replacing the separate `session_list_live` tool.
- **`session_ask` session navigation** - A focused sub-agent reads a session in a loop, so `session_ask` even works on large sessions that cover many compactions.

### Added

- Added a boolean query parser/compiler for SQLite FTS5 with bounded BM25/recency-based ranking for `session_search`.
- Added query relaxation for unquoted multi-term searches so an absent adjacent term no longer voids the whole match.
- Added `live: true` to `session_search` for finding currently running sessions through the same index-backed search surface, filters, ranking, and lineage as historical recall.
- Added a navigation sub-agent for `session_ask` that searches and reads through sessions in bounded, paginated chunks instead of rendering whole session trees into one prompt.

### Changed

- Changed `session_search` results to expose `evidence` arrays for text snippets and file touches instead of `matchedFiles`.
- Changed current-session search to surface freshly indexed hook evidence as `relation:self`, so compacted/current-session recall works even when the index is correct but was previously hidden.
- Changed the session index schema from v8 to v12; run `/session-index` and rebuild after upgrading.
- Changed broker protocol frames to carry bare session ids instead of session metadata; kill any old broker process before using the new messaging client.
- Changed `session_send_message` incoming message receipts to enrich source/target/relation from the session index at delivery time instead of stale broker-registered metadata.

### Removed

- Removed `session_list_live`; use `session_search` with `live: true` instead.

## [0.6.0] - 2026-07-02

- **Live session messaging** - `session_send_message` and `session_list_live` let running Pi sessions coordinate directly, with incoming messages starting idle sessions or steering active ones.

### Added

- Added `session_list_live` and `session_send_message` pi tools for agent-to-agent coordination.
- Added `session_handoff.requestResponse` so child sessions can be asked to report back when complete.
- Added a local broker to handle the communication between pi instances.

### Changed

- Changed incoming messages to start idle sessions or steer active sessions.
- Raised the Node requirement to `>=24 <26`.

## [0.5.1] - 2026-06-25

### Changed

- Bumped Pi dependencies to `0.80.2`.

## [0.5.0] - 2026-06-18

- **Background session handoffs** - The `session_handoff` tool launches child sessions into a new Ghostty split while the current session keeps working, with a review countdown before the handoff prompt runs.

### Added

- Added the `session_handoff` tool for Ghostty/macOS background handoffs.
- Added `/handoff --identify` to refresh the Ghostty source pane used for background handoffs.
- Added optional target working directories for handoffs into related repos.

### Changed

- Changed tool-launched child sessions to collect context and show the handoff review countdown in the new split while the current session continues.

## [0.4.1] - 2026-06-12

### Changed

- Changed `/handoff` to use a read-only Pi extraction agent so generated handoff prompts can include relevant file context from the workspace.

## [0.4.0] - 2026-06-12

- **Reliable concurrent indexing** - Hook-maintained index writes now queue through immediate SQLite transactions with busy timeouts, and incremental sync skips unchanged sessions instead of re-indexing everything.

### Added

- Added incremental hook sync so unchanged sessions are skipped and appended session JSONL is indexed without rewriting existing rows.

### Changed

- Changed text search to use external-content FTS5 triggers so indexed text stays in lockstep with stored chunks.
- Reduced lineage refresh work to the affected session family during hook updates.
- Bumped the session index schema to version 8; rebuild the index with `/session-index` if needed.

### Fixed

- Fixed hook-maintained index writes under concurrent Pi processes by queueing writes with immediate SQLite transactions and connection-level busy timeouts.

## [0.3.2] - 2026-06-09

- **Bun-compatible session indexing** - The session index SQLite backend now runs under Bun while preserving Node support through `better-sqlite3`.

### Added

- Added Bun runtime support for the session index SQLite backend while preserving Node support through `better-sqlite3`.

### Changed

- Changed handoff draft generation to reuse the active session thinking level when the selected model supports reasoning.

### Fixed

- Fixed rebuilt index files to be self-contained by checkpointing WAL data before replacing the live index.
- Fixed package installation to be more tolerant when Husky is unavailable.

## [0.3.1] - 2026-06-04

### Added

- Added a repo-local npm release skill for future release workflow guidance.

### Changed

- Raised Pi peer/dev dependencies to `0.78.1`.

### Fixed

- Fixed TUI-only command panels to check Pi's explicit extension mode so RPC, JSON, and print modes do not enter custom TUI flows.

## [0.3.0] - 2026-05-31

- **Configurable auto-title prompt** - `sessions.autoTitle.prompt` lets you customize the generated title style, with titles now capped at 80 characters.

### Added

- Added `sessions.autoTitle.prompt` so users can customize generated title style.

### Changed

- Capped generated auto-titles at 80 characters.
- Raised Pi peer/dev dependencies to `0.78.1`.

### Fixed

- Fixed plain `/handoff` to wait for the old transcript to clear before the approved prompt starts.

## [0.2.2] - 2026-05-09

### Changed

- Migrated Pi peer/dev dependencies and imports from `@mariozechner/*` to `@earendil-works/*`.
- Migrated TypeBox imports from `@sinclair/typebox` to `typebox` for Pi 0.69+ compatibility.
- Added a Node engine range matching current `better-sqlite3` support and pinned local development to Node 24.
- Refreshed direct development dependencies and lockfile metadata.

## [0.2.1] - 2026-04-26

### Added

- Added bounded retries and a short SQLite busy timeout for hook-maintained index writes.

### Changed

- Changed plain `/handoff` to send the approved prompt through `withSession.sendUserMessage()` after switching into the fresh replacement session.
- Raised Pi package peer/dev dependencies to `0.70.2` for replacement-session context support.
- Updated settings loading to use the current Pi settings API.
