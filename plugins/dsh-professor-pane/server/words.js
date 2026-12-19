/**
 * The professor's word from chat, the harness's half (POL-5, E46).
 *
 * Reads the session feed. When a message of the professor's own enters a turn
 * of a root session standing in a course, it is read without a model
 * (`readWord`, @ainar/core/src/word.ts) and what it orders by name is kept as
 * a grant signed with this harness's press key, for that turn. The turn's end
 * takes it away.
 *
 * Not the professor's word, and never read:
 *
 *   - any message whose `source.kind` is not `user`: a plugin's, a tool's;
 *   - a child session's: a subagent's prompt is `kind: "user"` too, written
 *     by the assistant;
 *   - a message this harness made (`skip`): a card's outcome told to the
 *     session, and text relayed from Telegram, where the word is a tap on a
 *     card (decided 2026-12-19).
 *
 * Started once, from `index.js`; an edit here takes a harness restart.
 */

import { assessmentsOf } from "@ainar/core/src/bundle.ts";
import { Workspace, workspaceRootFor } from "@ainar/core/src/workspace.ts";
import { grantFromMessage, noteWord, readWordUsed, recordIndex, revokeGrant } from "@ainar/core/src/word.ts";

/** Every string in a tool result's blocks, however nested. */
const resultText = (value) => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(resultText).join("\n");
  if (value && typeof value === "object") {
    if (typeof value.text === "string") return value.text;
    if (value.content !== undefined) return resultText(value.content);
  }
  return "";
};

/** The text blocks of a message, joined. */
const textOf = (message) =>
  (message?.content ?? [])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");

/** The workspace's runs and its assessments' index, read when a message orders something. */
export const courseRecords = (root) => {
  const runs = [];
  const assessments = [];
  try {
    const workspace = new Workspace(root);
    for (const courseId of workspace.courseIds()) {
      const { bundle } = workspace.load(courseId);
      for (const run of bundle?.versions ?? []) {
        runs.push(String(run.course_version_id));
        assessments.push(...assessmentsOf(bundle, run.course_version_id));
      }
    }
  } catch {
    // A course that does not load names no records; ids written out still count.
  }
  return { runs, index: recordIndex(assessments) };
};

/**
 * @param deps.rootOf  (sessionId) => the course workspace the session stands in, or null
 * @param deps.isRoot  (sessionId) => whether it is a root session (not a subagent's)
 * @param deps.skip    a Set of message ids the harness made; read once and forgotten
 * @param deps.say     log line, never with the professor's words
 */
export const createWords = (deps) => {
  const say = deps.say ?? (() => {});
  const skip = deps.skip ?? new Set();
  const records = deps.records ?? courseRecords;

  const onSessionEvent = (session, event) => {
    if (!session || !event) return;
    if (event.type === "tool/result") {
      // A command run on a grant says so; the shell could not write the ledger itself.
      const used = readWordUsed(resultText(event.data?.message?.content));
      if (used) noteWord({ ...used, session: session.id, noted_by: "harness" });
      return;
    }
    if (event.type === "turn/end") {
      revokeGrant(session.id);
      return;
    }
    if (event.type !== "user/message") return;
    const message = event.data;
    if (!message || message.source?.kind !== "user") return;
    if (message.id && skip.delete(message.id)) {
      // A new turn's message, though not the professor's word: the last grant goes.
      revokeGrant(session.id);
      return;
    }
    if (!deps.isRoot(session.id)) return;
    const root = deps.rootOf(session.id);
    if (!root) return;
    try {
      let course = null;
      const granted = grantFromMessage({
        session: session.id,
        root,
        message: String(message.id ?? ""),
        text: textOf(message),
        get runs() {
          return (course ??= records(root)).runs;
        },
        index: () => (course ??= records(root)).index,
      });
      if (granted) say(`professor-pane: the professor's word from chat: ${granted.grant.actions.map((entry) => entry.id).join(", ")}`);
    } catch (error) {
      say(`professor-pane: the word from chat was not kept: ${String(error?.message ?? error)}`);
    }
  };

  return { onSessionEvent };
};

/** The folder holding courses/ that a session's sidebar workspace stands in. */
export const rootFromRegistry = (registry) => (sessionId) => {
  const workspace = registry?.list().find((entry) => entry.sessionIds.includes(sessionId));
  return workspace ? workspaceRootFor(workspace.path) : null;
};
