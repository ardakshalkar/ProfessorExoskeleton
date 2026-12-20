/**
 * POL-1: the assistant's policy as data (src/policy.ts), and the one question
 * every surface asks of it.
 *
 *     node --experimental-strip-types --test test/policy.test.ts
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";

import { ACTIONS, TRIGGER_EVENTS, actionById, actionForArgv, actionForMcp, mayRun } from "../src/policy.ts";
import { TOOLS } from "../src/tools/index.ts";
import { TELEGRAM_TOOL } from "../src/mcp/telegram-tool.ts";

test("every action has one id", () => {
  assert.equal(new Set(ACTIONS.map(({ id }) => id)).size, ACTIONS.length);
});

test("every CLI entry's own command line is that entry", () => {
  for (const action of ACTIONS) {
    if (!action.cli) continue;
    const argv = [...action.cli.command, "RUN-1", ...(action.cli.flags ?? [])];
    assert.equal(actionForArgv(argv)?.id, action.id, argv.join(" "));
  }
});

test("a command line is read as the CLI reads it, flags before the command included", () => {
  assert.equal(actionForArgv(["--root", "/w", "grade", "decide", "RUN-1"])?.id, "grade.decide");
  assert.equal(actionForArgv(["--json", "lms", "push", "RUN-1", "--confirm"])?.id, "lms.push");
  // A plan is not a send.
  assert.equal(actionForArgv(["lms", "push", "RUN-1"]), null);
  // `scans assign` is the professor's; the other scan steps are the assistant's.
  assert.equal(actionForArgv(["scans", "assign", "RUN-1"])?.id, "scans.assign");
  assert.equal(actionForArgv(["scans", "plan", "RUN-1", "--assessment", "ASSESSMENT-1"])?.id, "scans.sort");
});

test("every trigger names a known event, and a trigger on the professor's word only prepares", () => {
  for (const action of ACTIONS) {
    if (!action.trigger) continue;
    const on = action.trigger.on as Record<string, unknown>;
    const kinds = Object.keys(on).filter((key) => key in TRIGGER_EVENTS);
    assert.equal(kinds.length, 1, `${action.id}: one kind of trigger`);
    const kind = kinds[0] as keyof typeof TRIGGER_EVENTS;
    assert.ok((TRIGGER_EVENTS[kind] as readonly string[]).includes(on[kind] as string), `${action.id}: ${String(on[kind])}`);
    assert.notEqual(action.level, "never", `${action.id}: nothing starts what is never the assistant's`);
    if (action.level === "word") assert.equal(action.trigger.then, "prepares", `${action.id}: the word stays the professor's`);
  }
});

test("POL-9's triggers are all in the data", () => {
  const on = (id: string) => actionById(id)?.trigger?.on;
  assert.deepEqual(on("materials.draft"), { before: "session", days: 7 });
  assert.deepEqual(on("assessment.draft"), { before: "assessment", days: 14 });
  assert.deepEqual(on("submissions.pull"), { after: "deadline" });
  assert.deepEqual(on("marks.suggest"), { after: "answers.read" });
  assert.deepEqual(on("defence.sample"), { after: "homework.closes" });
  assert.deepEqual(on("defence.invite"), { after: "defence.sampled" });
  assert.deepEqual(on("reminder.deadline"), { before: "deadline", hours: [48, 24] });
  assert.deepEqual(on("propose.change"), { after: "class.misled" });
});

test("every MCP tool is in the policy, and Telegram's confirm is the send", () => {
  for (const tool of [...TOOLS, TELEGRAM_TOOL]) {
    assert.ok(actionForMcp(tool.name, {}), `${tool.name} is placed in policy.ts`);
  }
  assert.equal(actionForMcp("publish_telegram", { confirm: true })?.id, "publish");
  assert.equal(actionForMcp("publish_telegram", { confirm: false })?.id, "telegram.preview");
  assert.equal(actionForMcp("publish_telegram", { confirm: "true" })?.id, "telegram.preview");
  // POL-3: an MCP call carries no word, so the send is refused and the preview is not.
  assert.equal(mayRun(actionForMcp("publish_telegram", { confirm: true })!, null).ok, false);
  assert.equal(mayRun(actionForMcp("publish_telegram", { confirm: false })!, null).ok, true);
  assert.equal(actionForMcp("no_such_tool", {}), null);
});

test("the MCP server asks the policy: a tool it does not name is refused as a tool error", async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { createAinarMcpServer } = await import("../src/mcp/server.ts");
  const { Workspace } = await import("../src/workspace.ts");
  const server = createAinarMcpServer(new Workspace(process.cwd()));
  const client = new Client({ name: "pol1", version: "0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  try {
    const refused = (await client.callTool({ name: "approve", arguments: {} })) as { isError?: boolean; content: { text: string }[] };
    assert.equal(refused.isError, true);
    assert.match(refused.content[0]!.text, /not in the assistant's policy/);
  } finally {
    await client.close();
    await server.close();
  }
});

test("mayRun refuses what code holds today, and only that", () => {
  const decide = actionById("grade.decide")!;
  assert.equal(mayRun(decide, null).ok, false);
  assert.equal(mayRun(decide, "press").ok, true);
  for (const action of ACTIONS.filter(({ level }) => level === "never")) {
    assert.equal(mayRun(action, "press").ok, false, action.id);
  }
  // POL-3: publishing is the professor's word too, from a press or a grant.
  assert.equal(mayRun(actionById("publish")!, null).ok, false);
  assert.equal(mayRun(actionById("publish")!, "grant").ok, true);
  // A rubric is accepted on a press only: chat names no rubric.
  assert.equal(mayRun(actionById("rubric.accept")!, "grant").ok, false);
  assert.equal(mayRun(actionById("rubric.accept")!, "press").ok, true);
  assert.equal(mayRun(actionById("course.read")!, null).ok, true);
});

test("POL-3: every word-level action with a command is held by the CLI, not by prompt", () => {
  for (const action of ACTIONS.filter(({ level, cli }) => level === "word" && cli)) {
    assert.notEqual(action.enforced, "prompt", action.id);
  }
});

test("POL-12: taking students off the class list is a press; reading it from Canvas is not", () => {
  const RUN = "CSS-4008-2026-FALL";
  assert.equal(actionForArgv(["roster", "drop", RUN, "--student", "STUDENT-A"])?.id, "roster.remove");
  assert.equal(actionForArgv(["roster", "sync", "--run", RUN, "--drop-absent"])?.id, "roster.drop_absent");
  assert.equal(actionForArgv(["roster", "unadd", RUN, "--student", "STUDENT-A"])?.id, "roster.unadd");
  for (const id of ["roster.remove", "roster.drop_absent", "roster.unadd"]) {
    assert.equal(mayRun(actionById(id)!, "agent").ok, false, `${id} without a press`);
    assert.equal(mayRun(actionById(id)!, "press").ok, true, `${id} on a press`);
  }
  assert.equal(actionForArgv(["roster", "sync", "--run", RUN]), null);
  assert.equal(actionForArgv(["roster", "sync", "--run", RUN, "--unattended"]), null);
});
