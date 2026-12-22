# Pi Sessions

**Install only on a single-user Pi.** Every agent can search and recall every indexed conversation on this Pi, including private sessions and their subagents. Roam's sharing settings don't limit these two tools.

Use `session_search` to find another Roam session or subagent, then `session_recall` to ask a question about it. `session_launch` starts a separate session from a briefing and leaves this one running. Pi Sessions refreshes titles. Roam runs subagents and delivers messages.

## Install

With Pi Roam running:

```sh
pi-roam plugin install npm:pi-sessions
```

Roam checks npm for updates daily and offers them on its Plugins page.

If you installed Roam with the pi.dev installer, that command fails with "npm isn't available to this Pi", because those builds include no npm. Install the package with your own npm, then give Roam its folder:

```sh
npm install --prefix ~/.pi/roam-plugins pi-sessions
pi-roam plugin install ~/.pi/roam-plugins/node_modules/pi-sessions
```

Keep the folder in place. To update, run `npm install --prefix ~/.pi/roam-plugins pi-sessions@latest`, then restart Roam with `pi-roam restart`.

To work on the plugin, run `npm ci` at the root of a checkout and `pi-roam plugin install "$PWD"`, then `pi-roam apply` after changing the code. `mise run check` type-checks it and runs `pi-roam plugin check`.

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

Pi Sessions replaces Roam's first-message name after the first answered turn. By default it refreshes the title every four answered turns after that (turns 5, 9, …). Only messages from a person in the main conversation count. A name you choose up front stays put. Renaming a session pauses automatic titles. Send `/title` or `/title this` to generate a title and resume refreshes. This takes a normal turn.

The worker reads `sessions.autoTitle` from the Pi agent's global `settings.json` (`PI_CODING_AGENT_DIR` or `~/.pi/agent`). It shares the TUI's `enable`, `refreshTurns`, `prompt`, `model`, `thinkingLevel`, `timeoutSecs` and `tokenBudget` settings. Project settings, debug run files and bulk title commands stay in the TUI.

Omit `model` to use the session model. With [Doppelclaude](https://github.com/thurstonsand/pi-doppelclaude/tree/main/packages/roam-doppelclaude) installed, `anthropic/claude-haiku-5-5` and `doppelclaude/claude-haiku-5-5` both use Haiku through Claude Code, even in an Opus session. Pi Sessions selects Doppelclaude by provider kind before looking up the model, so a matching Haiku listing from Zen or Radius never gets the call. You can also name an already loaded model by its Roam provider ID and model ID.

If the configured model is unavailable, Pi Sessions keeps the current name and logs the failure instead of switching providers or models. Look for `pi-sessions:` in the worker or server log. Title failures omit conversation text and model replies.
