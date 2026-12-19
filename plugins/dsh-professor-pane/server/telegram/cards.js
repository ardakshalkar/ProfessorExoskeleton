/**
 * Confirm cards: the professor's word, given from Telegram (TGC-4, E47).
 *
 * The road: the assistant runs a command the policy holds to the professor's
 * word (`grade decide`, `lms push --confirm`, …). The CLI refuses it and ends
 * its refusal with a request line (`wordRequestLine`, press.ts). The harness
 * reads that line out of the session's tool result and sends the professor a
 * card. A tap on Confirm runs the command, signed as a press, exactly as a
 * pane button would. A tap on Decline runs nothing. Either way the session is
 * told, so the assistant carries on.
 *
 * What makes the tap the professor's word, and not the assistant's:
 *
 *   - The harness writes the card, from the command and the CLI's own plan,
 *     never from the assistant's prose. The command is shown as it will run.
 *   - Only commands the policy names as the professor's word become a card
 *     (policy.ts, `level: "word"`). `--root` is the session's own workspace,
 *     whatever the request said.
 *   - The buttons carry a random nonce, not the command. A card lives in
 *     memory, is spent by its first tap, expires in 30 minutes, and does not
 *     survive a restart, so a tap Telegram delivers late finds nothing.
 *   - At the tap the plan is made again; if it changed, nothing runs and a new
 *     card shows the new plan.
 *   - Only the paired account's tap counts (control.js checks `from.id`).
 */

import { createHash, randomBytes } from "node:crypto";

import { actionForArgv } from "@ainar/core/src/policy.ts";
import { readWordRequest } from "@ainar/core/src/press.ts";

export const CARD_TTL_MS = 30 * 60_000;

const sha = (text) => createHash("sha256").update(text).digest("hex");

/** Every string in a tool result's blocks, however nested. */
export const resultText = (value) => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(resultText).join("\n");
  if (value && typeof value === "object") {
    if (typeof value.text === "string") return value.text;
    if (value.content !== undefined) return resultText(value.content);
  }
  return "";
};

const flagOf = (argv, name) => {
  const at = argv.indexOf(name);
  return at >= 0 ? (argv[at + 1] ?? null) : null;
};

/** What the command will do, in lines a professor reads on a phone. */
const describe = (argv) => {
  if (argv[0] === "grade" && argv[1] === "decide") {
    let marks = [];
    try {
      marks = JSON.parse(flagOf(argv, "--decisions") ?? "[]");
    } catch {
      return "Оценки в команде не читаются как JSON.";
    }
    if (!Array.isArray(marks)) return "Оценки в команде не список.";
    const lines = marks.slice(0, 15).map((mark) => `• ${mark.student} · ${mark.item}: ${mark.score}${mark.comment ? ` — ${mark.comment}` : ""}`);
    if (marks.length > 15) lines.push(`… и ещё ${marks.length - 15}`);
    return `${marks.length} оцен${marks.length === 1 ? "ка" : "ок"} в ${flagOf(argv, "--assessment") ?? "работе"}:\n${lines.join("\n")}`;
  }
  return null;
};

const shown = (argv) => {
  const line = `ainar ${argv.map((word) => (/\s/.test(word) ? JSON.stringify(word) : word)).join(" ")}`;
  return line.length > 600 ? `${line.slice(0, 600)} …` : line;
};

/**
 * @param deps.api       botApi()
 * @param deps.run       (argv, root, { press }) => Promise<{ ok, output }>, argv without --root
 * @param deps.rootOf    (sessionId) => the session's course workspace, or null
 * @param deps.tell      (sessionId, text) => send the session a message, as its next turn
 * @param deps.now       () => ms, for tests
 */
export const createCards = (deps) => {
  const { api, run, rootOf, tell } = deps;
  const now = deps.now ?? Date.now;
  const cards = new Map(); // nonce -> card
  const seen = new Set(); // sessionId:callId, so a result read twice is one card

  /** The plan the card shows: the CLI's own, for a command that has one. */
  const plan = async (argv, root) => {
    const told = describe(argv);
    if (told) return told;
    if (!argv.includes("--confirm")) return "Плана у этой команды нет; выполнится ровно то, что написано выше.";
    const result = await run(argv.filter((word) => word !== "--confirm"), root, { press: false });
    return (result.output || (result.ok ? "План пуст." : "План не получился.")).slice(-2500);
  };

  const send = async (chatId, card, heading) => {
    const text = [heading, `Сессия: ${card.label}`, "", shown(card.argv), "", card.plan].join("\n");
    await api.send(chatId, text, [
      [
        { text: "✅ Подтвердить", data: `ok:${card.nonce}` },
        { text: "✖ Отклонить", data: `no:${card.nonce}` },
      ],
    ]);
  };

  const make = async (chatId, base) => {
    const card = { ...base, nonce: randomBytes(9).toString("base64url"), expires: now() + CARD_TTL_MS, spent: false };
    card.plan = await plan(card.argv, card.root);
    card.digest = sha(JSON.stringify([card.argv, card.plan]));
    cards.set(card.nonce, card);
    return card;
  };

  /** A tool result from a session: a card if it carries a request the policy holds to the professor's word. */
  const fromResult = async (chatId, session, label, event) => {
    const text = resultText(event.data?.message?.content);
    const argv = readWordRequest(text);
    if (!argv) return;
    const key = `${session.id}:${event.data?.message?.content?.[0]?.toolCallId ?? event.seq}`;
    if (seen.has(key)) return;
    seen.add(key);
    const action = actionForArgv(argv);
    if (!action || action.level !== "word") return;
    const root = rootOf(session.id);
    if (!root) {
      await api.send(chatId, `Ассистент просит ваше слово (${action.title}), но его сессия не в папке курса; карточку не сделать.`);
      return;
    }
    const card = await make(chatId, { argv, root, sessionId: session.id, label, title: action.title });
    await send(chatId, card, `🔏 Ассистент просит ваше слово: ${action.title}`);
  };

  /** A tap. Returns true when the data was a card's. */
  const onTap = async (chatId, data, messageId) => {
    const [kind, nonce] = String(data).split(":");
    if (kind !== "ok" && kind !== "no") return false;
    const card = cards.get(nonce);
    await api.clearButtons(chatId, messageId);
    if (!card || card.spent || now() > card.expires) {
      await api.send(chatId, "Эта карточка уже не действует. Попросите ассистента повторить.");
      return true;
    }
    card.spent = true;
    cards.delete(nonce);
    const line = shown(card.argv);
    if (kind === "no") {
      await api.send(chatId, `Отклонено. Ничего не выполнено.`);
      await tell(card.sessionId, `[Профессор отклонил в Telegram: ${line}]\nНичего не выполнено.`);
      return true;
    }
    const fresh = await plan(card.argv, card.root);
    if (sha(JSON.stringify([card.argv, fresh])) !== card.digest) {
      const again = await make(chatId, { argv: card.argv, root: card.root, sessionId: card.sessionId, label: card.label, title: card.title, onDone: card.onDone, stillWanted: card.stillWanted });
      await send(chatId, again, "⚠ План изменился с тех пор, как я спросил. Ничего не выполнено. Новый план:");
      return true;
    }
    if (card.stillWanted && !card.stillWanted()) {
      await api.send(chatId, `Уже сделано другим путём (из панели). Ничего не выполнено: ${card.title}`);
      return true;
    }
    const result = await run(card.argv, card.root, { press: true });
    // The schedule's card (a reminder) notes that it went (scheduler.js).
    if (card.onDone) await Promise.resolve(card.onDone(result)).catch(() => {});
    const output = (result.output || "").slice(-1500);
    await api.send(chatId, `${result.ok ? "✅ Выполнено" : "❌ Не получилось"}: ${card.title}\n\n${output}`);
    await tell(card.sessionId, `[Профессор подтвердил в Telegram: ${line}]\n${result.ok ? "Выполнено." : "Не получилось."}\n${output}`);
    return true;
  };

  return { fromResult, onTap, cards, make, send };
};
