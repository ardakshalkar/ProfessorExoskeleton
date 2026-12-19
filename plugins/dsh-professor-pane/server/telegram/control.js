/**
 * The professor's chat with the harness over Telegram (TGC, E47).
 *
 * What it does:
 *
 *   - **Answers one person.** The bot is bound to one Telegram account by a
 *     code the pane shows (`/start CODE`), and from then on reads only that
 *     account's private chat. Everything else — another person, a group, the
 *     course channel the same bot may post to — is ignored without a reply,
 *     so a stranger learns nothing, not even that the bot is alive.
 *   - **Carries a message into a session.** Text the professor sends goes to
 *     the open assistant session exactly as text typed into it does: a user
 *     message, queued as its next turn. A skill (`/prepare-lesson …`) is text
 *     too. When that turn ends, its last answer comes back.
 *   - **Says when a session is waiting.** A session that stops for an
 *     approval or asks a question says so here, whichever window it was
 *     started from — the stall nobody sees is the one this was built for.
 *
   - **Takes the professor's word on a card** (cards.js): a command the CLI
 *     refused the assistant comes as a card with Confirm and Decline.
 *
 * What it does not do, said plainly: answer a DSH approval from Telegram. The
 * approval seam wants one answerer per deployment, and the browser is it; the
 * message names the session and says to answer it there.
 *
 * Pure of Telegram and of dsh: everything it touches comes in through
 * `deps`, so the tests drive it with fakes.
 */

import { randomBytes } from "node:crypto";

import { createCards } from "./cards.js";

/** The commands the bot keeps for itself. Any other `/word` is a skill, and goes to the session. */
const OWN = new Set(["start", "help", "sessions", "use", "stop", "status"]);

const HELP = [
  "Пишите как в окне сессии: сообщение уходит ассистенту, ответ придёт сюда.",
  "Навык тоже можно: /prepare-lesson неделя 5",
  "",
  "/sessions — открытые сессии, выбрать, с какой говорить",
  "/status — с какой сессией вы сейчас говорите и чем она занята",
  "/stop — остановить текущий ход ассистента",
  "",
  "Если сессия ждёт одобрения или задаёт вопрос, я напишу. Отвечать на одобрение — в DSH.",
].join("\n");

/** The text blocks of an assistant message, joined. */
const textOf = (message) =>
  (message?.content ?? [])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();

/** A session's latest title, from its own log. */
export const titleOf = (session) => {
  const events = session?.events ?? [];
  for (let at = events.length - 1; at >= 0; at -= 1) {
    if (events[at]?.type === "session/title") return events[at].data?.title ?? null;
  }
  return null;
};

/** When a session last did anything. */
const lastActive = (session) => {
  const events = session?.events ?? [];
  return events.length ? Number(events[events.length - 1].time ?? 0) : 0;
};

const short = (id) => String(id).slice(0, 8);

/**
 * @param deps.api           botApi(): send, typing, answer, clearButtons
 * @param deps.owner         { read(): {id, name}|null, write(owner), clear() }
 * @param deps.pairing       { take(code): boolean } — a code the pane showed, once
 * @param deps.agents        () => live root agents the professor can talk to
 * @param deps.placeOf       (sessionId) => the workspace folder's name, or null
 * @param deps.userMessage   (text) => a dsh user message (createUserMessage)
 * @param deps.noticeMessage (text) => the harness's own notice to a session (a plugin source)
 * @param deps.say           log line, never with a token or a student's words
 */
export const createControl = (deps) => {
  const { api, owner, pairing, agents, placeOf, userMessage } = deps;
  const say = deps.say ?? (() => {});
  /** Send a session a message as its next turn: the outcome of a card. */
  const tell = async (sessionId, text) => {
    const agent = agents().find((candidate) => candidate.id === sessionId);
    // A notice from the harness, not the professor's message (POL-5).
    if (agent) agent.followup((deps.noticeMessage ?? userMessage)(text));
  };
  const cards = deps.run && deps.rootOf ? createCards({ api, run: deps.run, rootOf: deps.rootOf, tell, now: deps.now }) : null;
  /**
   * Per session: the ids of the messages sent from Telegram not yet seen
   * entering a turn, whether the turn in flight carries one, and what that
   * turn last said. The reply belongs to the turn its message entered — not
   * to whatever turn ends next — so the feed's own `user/message` decides.
   */
  const watched = new Map();
  /** The session the last message went to, so a change of target is said aloud. */
  let lastTarget = null;
  /** The session the professor chose, by id; else the most recently active. */
  let chosen = null;
  /** Session picks offered on a card: nonce -> session id, so callback data carries no id. */
  const picks = new Map();

  const watch = (id) => {
    if (!watched.has(id)) watched.set(id, { relayed: new Set(), fromTelegram: false, lastText: "", asked: new Set(), chatId: null });
    return watched.get(id);
  };

  const live = () =>
    agents()
      .filter((agent) => agent?.session)
      .sort((a, b) => lastActive(b.session) - lastActive(a.session));

  const current = () => {
    const all = live();
    return all.find((agent) => agent.id === chosen) ?? all[0] ?? null;
  };

  const label = (agent) => {
    const title = titleOf(agent.session) ?? "без названия";
    const place = placeOf(agent.id);
    return `${title}${place ? ` · ${place}` : ""}`;
  };

  const ownerId = () => owner.read()?.id ?? null;

  const reply = (chatId, text, buttons = null) =>
    api.send(chatId, text, buttons).catch((error) => say(`telegram: could not send: ${error.message}`));

  // ---------------------------------------------------------------- commands

  const pair = async (chatId, from, code) => {
    if (!code || !pairing.take(code)) {
      // Not the owner and not a valid code: the same silence as any stranger.
      if (ownerId() === from.id) await reply(chatId, "Этот код уже не действует. Новый — в панели: Integrations → Accounts → Telegram.");
      return;
    }
    const was = owner.read();
    if (was && was.id !== from.id) {
      await reply(chatId, "Бот уже привязан к другому аккаунту. Сначала отвяжите его в панели.");
      return;
    }
    const name = [from.first_name, from.last_name].filter(Boolean).join(" ") || from.username || String(from.id);
    owner.write({ id: from.id, name, username: from.username ?? null, paired_at: new Date().toISOString() });
    say(`telegram: bound to one account`);
    await reply(chatId, `Готово, ${name}. Теперь этот бот отвечает только вам.\n\n${HELP}`);
  };

  const listSessions = async (chatId) => {
    const all = live();
    if (!all.length) return reply(chatId, "Открытых сессий нет. Откройте сессию в DSH, и она появится здесь.");
    const now = current();
    picks.clear();
    const buttons = all.slice(0, 8).map((agent) => {
      const nonce = Math.random().toString(36).slice(2, 10);
      picks.set(nonce, agent.id);
      return [{ text: `${agent.id === now?.id ? "● " : ""}${label(agent)}`.slice(0, 60), data: `use:${nonce}` }];
    });
    return reply(chatId, "С какой сессией говорить?", buttons);
  };

  const use = async (chatId, id) => {
    const agent = live().find((candidate) => candidate.id === id);
    if (!agent) return reply(chatId, "Этой сессии больше нет. /sessions покажет открытые.");
    chosen = agent.id;
    lastTarget = agent.id;
    return reply(chatId, `Теперь говорю с «${label(agent)}».`);
  };

  const status = async (chatId) => {
    const agent = current();
    if (!agent) return reply(chatId, "Открытых сессий нет.");
    const busy = agent.status === "running" ? "работает над ходом" : "свободна";
    return reply(chatId, `Сессия «${label(agent)}» (${short(agent.id)}): ${busy}.`);
  };

  const stop = async (chatId) => {
    const agent = current();
    if (!agent) return reply(chatId, "Открытых сессий нет.");
    if (agent.status !== "running") return reply(chatId, "Сессия ничего не делает, останавливать нечего.");
    agent.cancel?.("stopped from Telegram", { keepInbox: true });
    return reply(chatId, "Остановил текущий ход. Очередь сообщений сохранена.");
  };

  const relay = async (chatId, text) => {
    const agent = current();
    if (!agent) return reply(chatId, "Открытых сессий нет. Откройте сессию в DSH, и пишите снова.");
    // Sticky from here: the next message goes to the same session, even if
    // another one becomes more recently active in between.
    chosen = agent.id;
    const busy = agent.status === "running"; // before followup, which may start the turn
    const message = userMessage(text);
    const state = watch(agent.id);
    if (message?.id) state.relayed.add(message.id);
    state.chatId = chatId;
    agent.followup(message);
    const notes = [];
    if (agent.id !== lastTarget) notes.push(`→ «${label(agent)}»`);
    lastTarget = agent.id;
    if (busy) notes.push("ассистент ещё занят прошлым ходом; ваше сообщение в очереди");
    if (notes.length) await reply(chatId, notes.join("\n"));
    await api.typing(chatId);
  };

  // ---------------------------------------------------------------- updates

  const handleUpdate = async (update) => {
    const query = update?.callback_query;
    if (query) {
      if (!query.from || query.from.id !== ownerId()) return;
      const data = String(query.data ?? "");
      if (cards && /^(ok|no):/.test(data)) {
        await api.answer(query.id);
        await cards.onTap(query.message?.chat?.id ?? query.from.id, data, query.message?.message_id);
        return;
      }
      if (data.startsWith("go:")) {
        await api.answer(query.id);
        if (query.message) await api.clearButtons(query.message.chat.id, query.message.message_id);
        await prepare(query.message?.chat?.id ?? query.from.id, data.slice(3));
        return;
      }
      if (data.startsWith("use:")) {
        const id = picks.get(data.slice(4));
        await api.answer(query.id);
        if (query.message) await api.clearButtons(query.message.chat.id, query.message.message_id);
        if (id) await use(query.message?.chat?.id ?? query.from.id, id);
        return;
      }
      await api.answer(query.id, "Эта кнопка устарела.");
      return;
    }

    const message = update?.message;
    if (!message || message.chat?.type !== "private" || !message.from) return;
    const chatId = message.chat.id;
    const text = typeof message.text === "string" ? message.text.trim() : "";
    const command = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text);

    if (command && command[1].toLowerCase() === "start") return pair(chatId, message.from, (command[2] ?? "").trim());
    if (message.from.id !== ownerId()) return;

    if (!text) return reply(chatId, "Пока я понимаю только текст.");
    if (command && OWN.has(command[1].toLowerCase())) {
      const [name, rest] = [command[1].toLowerCase(), (command[2] ?? "").trim()];
      if (name === "help") return reply(chatId, HELP);
      if (name === "sessions") return listSessions(chatId);
      if (name === "use") return use(chatId, live().find((agent) => agent.id.startsWith(rest))?.id ?? "");
      if (name === "status") return status(chatId);
      if (name === "stop") return stop(chatId);
    }
    return relay(chatId, text);
  };

  // ---------------------------------------------------------------- sessions

  /** The feed's events this reads; every other one (each streamed token) returns at once. */
  const HANDLED = new Set(["turn/start", "user/message", "assistant/message", "step/start", "turn/end", "approval/asked", "tool/call", "tool/result"]);

  const onSessionEvent = async (session, event) => {
    if (!event || !HANDLED.has(event.type) || !session) return;
    const chatId = ownerId();
    if (!chatId) return;
    const state = watch(session.id);
    const name = () => titleOf(session) ?? short(session.id);

    if (event.type === "tool/result") {
      if (cards) await cards.fromResult(chatId, session, `${name()}${placeOf(session.id) ? ` · ${placeOf(session.id)}` : ""}`, event);
      return;
    }
    if (event.type === "turn/start") {
      state.fromTelegram = false;
      state.lastText = "";
      return;
    }
    if (event.type === "user/message") {
      const id = event.data?.id;
      if (id && state.relayed.delete(id)) state.fromTelegram = true;
      return;
    }
    if (event.type === "assistant/message") {
      if (!state.fromTelegram) return;
      const said = textOf(event.data?.message);
      if (said) state.lastText = said;
      return;
    }
    if (event.type === "step/start") {
      if (state.fromTelegram) await api.typing(state.chatId ?? chatId);
      return;
    }
    if (event.type === "turn/end") {
      if (!state.fromTelegram) return;
      state.fromTelegram = false;
      const kind = event.data?.reason?.kind ?? event.data?.reason ?? "completed";
      const said = state.lastText;
      state.lastText = "";
      const note = kind === "completed" ? "" : `\n\n(ход закончился: ${typeof kind === "string" ? kind : "не завершён"})`;
      await reply(state.chatId ?? chatId, (said || "Ход завершён, ассистент ничего не написал.") + note);
      return;
    }
    if (event.type === "approval/asked") {
      const id = event.data?.id;
      if (id && state.asked.has(id)) return;
      if (id) state.asked.add(id);
      const why = event.data?.reason ? `: ${event.data.reason}` : "";
      await reply(
        chatId,
        `⏸ Сессия «${name()}» ждёт вашего одобрения (${event.data?.toolName ?? "инструмент"}${why}).\n` +
          "Ответить можно только в окне DSH: пока вы не ответите, она стоит.",
      );
      return;
    }
    if (event.type === "tool/call" && /ask.?user|user.?question/i.test(String(event.data?.name ?? ""))) {
      let questions = [];
      try {
        const args = JSON.parse(event.data.arguments ?? "{}");
        questions = (args.questions ?? [args]).map((q) => q.question ?? q.text ?? "").filter(Boolean);
      } catch {
        questions = [];
      }
      await reply(
        chatId,
        `❓ Сессия «${name()}» задаёт вопрос${questions.length ? ":\n" + questions.map((q) => "• " + q).join("\n") : "."}\n` +
          "Ответьте в окне DSH.",
      );
    }
  };

  // ---------------------------------------------------------------- the schedule (POL-9)

  /** Proposals offered with "Prepare": nonce -> { root, prompt, title, expires }. */
  const offers = new Map();
  const OFFER_TTL_MS = 7 * 86_400_000;
  const nowMs = deps.now ?? Date.now;

  /** Tell the professor something, if Telegram is linked. */
  const notify = async (text) => {
    const id = ownerId();
    if (id) await reply(id, text);
  };

  /** A command the professor's word sends (a reminder), as a card with Confirm. */
  const offerCommand = async ({ argv, root, title, onDone, stillWanted }) => {
    const id = ownerId();
    if (!id || !cards) return;
    const card = await cards.make(id, { argv, root, sessionId: null, label: "расписание курса", title, onDone, stillWanted });
    await cards.send(id, card, `⏰ ${title}?`);
  };

  /**
   * The assistant's work a date proposes: "Prepare" puts the prompt into the
   * course's open session. Decided 2026-12-19: nothing starts a session by
   * itself. The prompt goes in as a harness-made message (`userMessage`), so
   * POL-5 never reads it as the professor's order.
   */
  const offerPrompt = async ({ root, run, title, detail, prompt }) => {
    const id = ownerId();
    if (!id) return;
    const nonce = randomBytes(9).toString("base64url");
    offers.set(nonce, { root, prompt, title, expires: nowMs() + OFFER_TTL_MS });
    await reply(
      id,
      `💡 ${title}\n${detail}\n\nКурс ${run}. «Подготовить» отправит в открытую сессию этого курса:\n${prompt}`,
      [[{ text: "Подготовить", data: `go:${nonce}` }]],
    );
  };

  const prepare = async (chatId, nonce) => {
    const offer = offers.get(nonce);
    offers.delete(nonce);
    if (!offer || nowMs() > offer.expires) return reply(chatId, "Это предложение уже не действует. Оно есть в панели, Today.");
    const here = live().filter((agent) => deps.rootOf?.(agent.id) === offer.root);
    const agent = here.find((candidate) => candidate.id === chosen) ?? here[0];
    if (!agent) return reply(chatId, "Нет открытой сессии этого курса. Откройте её в DSH и нажмите Prepare в панели (Today).");
    chosen = agent.id;
    return relay(chatId, offer.prompt);
  };

  return { handleUpdate, onSessionEvent, current, help: HELP, notify, offerCommand, offerPrompt };
};
