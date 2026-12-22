import {
  arr,
  bool,
  int,
  method,
  obj,
  oneOf,
  opt,
  Server,
  SessionId,
  type Static,
  str,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
  SESSION_SEARCH_OUTPUT_SCHEMA,
  SESSION_SEARCH_PARAMETERS,
} from "../extensions/session-search/tool-contract.ts";
import { sessions } from "./plugin.ts";

export const briefingEntry = sessions.id("briefing");
// Roam rejects TypeBox's non-enumerable metadata, including on nested schemas.
export const Search = structuredClone({ ...SESSION_SEARCH_PARAMETERS });
export const Recall = obj({ session: str({ min: 1 }), question: str({ min: 1 }) });
const handoffFields = {
  title: str({ min: 1, max: 200 }),
  project: opt(WorkspaceId),
  shared: opt(bool()),
  briefing: str({ min: 1, max: 32000 }),
};
export const Handoff = obj(handoffFields);
const Batch = obj({
  conversation: ConversationKey,
  subagent: opt(obj({ name: str(), main: ConversationKey })),
  after: int(),
  through: int(),
  cwd: str(),
  repo: opt(str()),
  entries: arr(
    obj({
      id: int(),
      timestamp: int(),
      role: oneOf("user", "assistant", "toolResult"),
      text: str(),
      parent: opt(SessionId),
      files: arr(obj({ path: str(), op: oneOf("read", "changed") })),
    }),
  ),
});
export type Batch = Static<typeof Batch>;
export const Memory = sessions.remote("memory", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({ session: SessionId }),
  methods: {
    cursor: method(obj({ conversation: ConversationKey, upper: int(), subagent: bool() }), int()),
    append: method(Batch, int()),
    search: method(Search, structuredClone({ ...SESSION_SEARCH_OUTPUT_SCHEMA })),
    read: method(Recall, obj({ name: str(), text: str(), files: arr(str()) })),
    launch: method(
      obj({
        ...handoffFields,
        model: opt(ModelChoice),
        location: opt(Location),
      }),
      SessionId,
    ),
  },
});
