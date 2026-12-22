import { join } from "node:path";
import {
  allow,
  constant,
  contribute,
  defineFacet,
  deny,
  forbidden,
  sessionOf,
  until,
  untilAborted,
  Workspace,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { briefingEntry, Memory } from "./contract.ts";
import { append, cursor, openMemory, recordId, remove, search, transcript } from "./index.ts";
import { sessions } from "./plugin.ts";

type OpenIndex = () => ReturnType<typeof openMemory>;
const Database = sessions.registry<OpenIndex, OpenIndex | undefined>("database", { version: 1 });
export default defineFacet((host) => {
  host.serve(Database, { compose: (table) => table[0]?.value });
  contribute(host, sessions.id("index"), (self) => {
    const runtime = self.registry(ServerRuntime);
    const db = self.open(
      async () => openMemory(join(runtime.value.dataDir, "server", "pi-sessions.sqlite")),
      (db) => db.close(),
    );
    self.contribute(Database, () => db.value);
    self.contribute(SessionRemoved, async (session) => remove(db.value, session));
  });
  host.serve(
    Memory,
    (_params, _principal, { session: from }, scope) => {
      const runtime = scope.registry(ServerRuntime);
      const index = scope.registry(Database);
      const db = () => {
        if (!index.value) throw new Error("Session index unavailable");
        return index.value();
      };
      const here = scope.get(Workspace, { workspace: from });
      scope.onLive(async (ctx) => {
        await until(index, (open) => open !== undefined, ctx);
        const names = await here.info.watch(ctx);
        const update = (name: string) =>
          db()
            .prepare("UPDATE sessions SET session_name=? WHERE session_id=? AND session_name<>?")
            .run(name, from, name);
        try {
          update(names.value.name);
          names.start(async (change) => {
            if (change.kind === "value") update(change.value.name);
          });
          await untilAborted(ctx);
        } finally {
          await names.stop();
        }
      });
      return {
        cursor: async ({ conversation, upper, subagent }) =>
          cursor(db(), recordId(from, conversation, subagent), conversation, upper),
        append: async (batch) => append(db(), from, here.info.value.name, batch),
        search: async (params) => search(db(), from, params),
        read: async ({ session, question }) => transcript(db(), session, question),
        launch: async ({ title, project, shared, briefing, location, model }, ctx) => {
          const info = here.info.value;
          if (!info.present || info.parent === null) throw forbidden("Session unavailable");
          const workspace = project ?? info.parent;
          const place = await ctx.get(Workspace, { workspace });
          if (!place.makeWorkspace) throw forbidden("Cannot create sessions here");
          const made = await place.makeWorkspace(
            {
              kind: SessionWorkspace.name,
              name: title,
              input: {
                shared: shared ?? !info.private,
                ...(model ? { model } : {}),
                ...(location && workspace === info.parent
                  ? { location: { kind: "folder", location } }
                  : {}),
              },
            },
            ctx,
          );
          const session = sessionOf(made.workspace);
          await runtime.value.host.root(async (root) => {
            const control = await root.get(SessionControl, { session });
            await control.send(
              {
                author: { kind: "plugin", plugin: sessions.name, name: "Session briefing" },
                text: briefing,
                entry: { kind: briefingEntry, data: from },
                requestId: `handoff:${session}`,
              },
              root,
            );
          }, ctx);
          return session;
        },
      };
    },
    {
      admit: (_, principal) =>
        constant(
          principal.kind === "worker"
            ? allow({ session: principal.session })
            : deny("Session workers only"),
        ),
    },
  );
});
