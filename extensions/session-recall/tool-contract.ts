import { arr, obj, opt, type Static, str } from "@earendil-works/pi-schema";

export const SESSION_RECALL_RELEVANT_FILE_SCHEMA = obj(
  {
    path: str(),
    reason: str(),
  },
  { open: true },
);

export const SESSION_RECALL_PROGRESS_DETAILS_SCHEMA = obj(
  {
    question: str({ minLength: 1 }),
    sessionId: str({ minLength: 1 }),
    sessionName: str(),
    sessionPath: str({ minLength: 1 }),
  },
  { open: true },
);

export const SESSION_RECALL_RESULT_DETAILS_SCHEMA = obj(
  {
    answer: str({ minLength: 1 }),
    debugSessionPath: opt(str({ minLength: 1 })),
    question: str({ minLength: 1 }),
    relevantFiles: arr(SESSION_RECALL_RELEVANT_FILE_SCHEMA),
    sessionId: str({ minLength: 1 }),
    sessionName: str(),
    sessionPath: str({ minLength: 1 }),
  },
  { open: true },
);

export const SESSION_RECALL_OUTPUT_SCHEMA = obj(
  {
    session_id: str(),
    session_name: str(),
    answer: str(),
    relevant_files: arr(SESSION_RECALL_RELEVANT_FILE_SCHEMA),
  },
  { open: true },
);

export type SessionRecallRelevantFile = Static<typeof SESSION_RECALL_RELEVANT_FILE_SCHEMA>;
export type SessionRecallProgressDetails = Static<typeof SESSION_RECALL_PROGRESS_DETAILS_SCHEMA>;
export type SessionRecallResultDetails = Static<typeof SESSION_RECALL_RESULT_DETAILS_SCHEMA>;
export type SessionRecallOutput = Static<typeof SESSION_RECALL_OUTPUT_SCHEMA>;
