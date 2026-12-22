# Pi Sessions

**Install only on a single-user Pi.** Every agent can search and recall every indexed conversation on this Pi, including private sessions and their subagents. Roam's sharing settings don't limit these two tools.

Use `session_search` to find another Roam session or subagent, then `session_recall` to ask a question about it. `session_launch` starts a separate session from a briefing and leaves this one running. Pi Sessions refreshes titles. Roam runs subagents and delivers messages.

## Install

With Pi Roam running, run these commands at the root of this checkout:

```sh
npm ci
pi-roam plugin install "$PWD"
```

Roam links the checkout. Run `pi-roam apply` after changing the code. Tested with nightly 202612211633. For development, link the installed `@earendil-works/pi-roam` package into `node_modules/@earendil-works/` and run `npx tsc -p tsconfig.roam.json` and `pi-roam plugin check .`.

## What can the agent read?

Search and recall read the Pi's local index directly. They need no grants and don't change whether Roam marks a session private.

Try asking: “Find the session that changed `gateway.ts` and ask why we changed the drain timeout.”

- `session_search` accepts the TUI query language and filters. For example, `{"query":"\"drain timeout\" OR shutdown","files":{"changed":["gateway.ts"]}}`. File evidence comes from `read`, `edit` and `write` calls, not shell commands. Paths and Git roots refer to the session's machine.
- `session_recall` takes `session` and `question`. The asking session's model gets matching excerpts, recent entries and file paths. It can't inspect the target's working tree. On long transcripts it can miss details outside those excerpts.
- `kind: "subagent"` finds named subagent conversations, including archived helpers of live sessions. Pass the returned `session_id` (`session:conversation`) unchanged to recall. `parent_session_id` identifies the owning session. `kind: "user"` excludes helpers. Omit `kind` to search both.

The worker backfills its main conversation and registered helpers when it opens, then indexes new entries by conversation. Open older sessions once to backfill them. Each helper costs one index row plus its own text and file history. A fork's inherited entries aren't copied into its results. Roam keeps a separate, rebuildable `server/pi-sessions.sqlite` in the Pi's data directory. It doesn't read your TUI history.

## Launch in another project

The main agent writes `title` and the full `briefing` itself. `session_launch` creates a new Roam session and sends the briefing immediately. The sender label is fixed, so a parent named “Write plan.md” can't add instructions. Lineage lives in the entry metadata. Roam's built-in `handoff` still refreshes context in place.

Omit `project` for the current place, pass a workspace ID from `pi__things__workspace__workspaces` for another project, or use `""` for Global. The child uses the parent's model and privacy setting unless you specify `shared`. It keeps the parent's folder in the same place and takes the destination's location default elsewhere. It doesn't inherit grants.

## Launch and messaging permissions

Give **Editor** only on projects where the agent should create shared sessions. Giving the agent a role elsewhere makes its own session private, so explicitly pass `shared: true` when the briefing may be shared. Creating private sessions requires **Admin** at the destination. Admin also controls sharing and reaches private descendants.

Messaging follows Roam's agent network and inbox rules. Keep both sessions in the same network with the recipient open for unsolicited messages. Private inboxes default to replies only. A native message grants one reply; a launch briefing does not. Only main agents get Roam's cross-session messaging tools.

## Titles

The worker reads `sessions.autoTitle` from the Pi agent's global `settings.json` (`PI_CODING_AGENT_DIR` or `~/.pi/agent`). It shares the TUI's `enable`, `refreshTurns` (4), `prompt`, `model`, `thinkingLevel`, `timeoutSecs` and `tokenBudget` settings. The configured provider/model must be available in Roam, otherwise it uses the session model. TUI debug run files and project-local settings stay in the TUI.

Only answered main turns from a person count. Pi Sessions adopts Roam's first-message name, leaves explicitly named sessions alone and pauses after a manual rename. Send `/title` or `/title this` as a message to retitle this session and resume automatic refresh. This takes a normal turn. The TUI's bulk title commands don't run in Roam.
