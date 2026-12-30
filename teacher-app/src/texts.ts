/** The first `most` characters, never half of one: Telegram refuses a message with half an emoji. */
export const cut = (text: string, most: number): string => [...text].slice(0, most).join("");

/** Every word the app says, in one place (APP-10 adds languages here). */

export const HELP = [
  "Что я умею без токенов:",
  "/new Название — новый класс или группа",
  "/classes — ваши классы, выбрать текущий",
  "/students Имя Фамилия, … — добавить учеников; без имён — список",
  "/deadline 28.12 18:00 Эссе — добавить срок",
  "/deadlines — ближайшие сроки",
  "/code — код, по которому ученики входят в класс",
  "/requests — кто ждёт вашего подтверждения",
  "/post Текст — написать всем ученикам класса (сначала покажу вам)",
  "/to Имя: текст — написать одному ученику",
  "/remove Имя — убрать ученика",
  "/domain school.kz — вход по рабочей почте без подтверждения",
  "/helper 10 — ассистент для учеников, вопросов в день на каждого; /helper off",
  "/about Текст — что ассистент может рассказать ученикам о курсе",
  "/link — подключить общий чат учеников (не обязательно)",
  "/auto — напоминать ученикам о сроках самому или спрашивать вас",
  "/today — что важно сейчас",
  "/digest 8 — час утренней сводки, /digest off — без неё",
  "/zone Asia/Almaty — часовой пояс",
  "/balance — сколько токенов осталось",
  "/student — посмотреть на бота глазами ученика",
  "/forget — удалить аккаунт и все данные",
  "",
  "Всё остальное, что вы напишете, прочитает ассистент: это тратит токены. Он только предлагает: записать или отправить решаете вы, кнопкой.",
].join("\n");

export const T = {
  invited: "Ученик? Отправьте код класса, который дал учитель, например BCDF2345.\nУчитель? Откройте ссылку-приглашение или отправьте: /start КОД",
  wrongCode: "Этот код не подходит или уже использован.",
  welcome: (name: string) =>
    [
      `Здравствуйте, ${name}! Я помогаю вести классы: сроки, напоминания, сообщения ученикам.`,
      "",
      "Что хранится на сервере: названия классов, имена учеников, которые вы введёте или под которыми они войдут, сроки и месяц переписки с ассистентом. Сообщения ассистенту обрабатывает внешняя модель ИИ — не пишите в них личные данные учеников. Удалить всё: /forget",
      "",
      "Начните с /new Название класса",
      "",
      HELP,
    ].join("\n"),
  already: "Вы уже зарегистрированы. /help — что я умею.",
  busy: "Я ещё отвечаю на предыдущие сообщения. Повторите чуть позже.",
  failed: "Не получилось. Попробуйте ещё раз.",
  noClass: "Сначала создайте класс: /new Название",
  unknown: "Такой команды нет. /help — список.",
  tooLong: "Слишком длинно.",
  needTitle: "Напишите название: /new 7А алгебра",
  classMade: (title: string) => `Класс «${title}» создан и выбран.\nУченики: /students Имя, Имя\nСрок: /deadline 28.12 18:00 Эссе\nВход для учеников: /code`,
  chosen: (title: string) => `Текущий класс: «${title}».`,
  classes: "Ваши классы. Нажмите, чтобы выбрать:",
  classLine: (c: { title: string; students: number; joined: number; group_chat: string | null }, current: boolean) =>
    `${current ? "▸ " : "• "}${c.title} — учеников: ${c.students}, вошли: ${c.joined}${c.group_chat ? ", чат подключён" : ""}`,
  noStudents: (title: string) => `В «${title}» пока нет учеников. Добавить: /students Имя, Имя`,
  studentsAdded: (title: string, added: number, given: number) =>
    `«${title}»: добавлено ${added}${given > added ? `, уже были: ${given - added}` : ""}.`,
  deadlineHow: "Так: /deadline 28.12 18:00 Эссе. Без времени — до 23:59.",
  past: "Этот срок уже прошёл.",
  deadlineAdded: (cls: string, title: string, due: string) => `«${cls}»: «${title}» — ${due}.`,
  noDeadlines: "Ближайших сроков нет. Добавить: /deadline 28.12 18:00 Эссе",
  drop: (title: string) => cut(`✕ ${title}`, 40),
  dropped: (title: string) => `Срок «${title}» удалён.`,
  link: (title: string, url: string) =>
    `Откройте ссылку и выберите чат учеников «${title}» (от своего имени, не анонимно). Ссылка действует час:\n${url}`,
  linked: (title: string) => `Чат учеников «${title}» подключён. Сообщения и напоминания пойдут и туда, и лично вошедшим. О сроках спрошу вас перед каждым напоминанием; /auto — напоминать самому.`,
  linkedMute: (title: string, why: string) =>
    `Чат «${title}» подключён, но написать туда я не могу: ${why}. Разрешите боту отправлять сообщения в этом чате.`,
  hello: "Здравствуйте! Здесь будут сообщения учителя и напоминания о сроках.",
  nobody: (title: string) => `В «${title}» пока некому писать. Вход для учеников: /code`,
  postHow: "Напишите текст: /post Завтра принесите тетради",
  postPlan: (cls: { title: string; joined: number; group_chat: string | null }, text: string) =>
    `Отправить в «${cls.title}» (${[cls.joined ? `лично: ${cls.joined}` : "", cls.group_chat ? "общий чат" : ""].filter(Boolean).join(", ")})?\n\n${text}`,
  posted: (title: string) => `Отправлено в «${title}».`,
  /** What became of a message, once every copy was tried. */
  delivered: (batch: { class_title: string; done: string }, copies: { state: string; error: string | null; member_id: string | null; name: string | null }[]): string => {
    const failed = copies.filter((copy) => copy.state !== "sent");
    if (!failed.length) return copies.length ? batch.done : `В «${batch.class_title}» отправлять было уже некому.`;
    if (copies.length === 1) return `В «${batch.class_title}» не отправлено${copies[0]!.name ? ` (${copies[0]!.name})` : ""}: ${copies[0]!.error}. Сам повторять не буду.`;
    const lines = failed.slice(0, 40).map((copy) => `• ${copy.name ?? "общий чат"}: ${copy.error}`);
    return [`${batch.done}\n\nДошло: ${copies.length - failed.length} из ${copies.length}. Не дошло:`, ...lines, "Сам повторять не буду."].join("\n");
  },
  fateUnknown: "неизвестно, дошло ли: сервер остановился во время отправки",
  tooLate: "не успел вовремя",
  outdated: "срок или настройка напоминаний изменились",
  closedChat: "закрыл(а) чат с ботом",
  toStudent: (title: string, text: string) => `«${title}»\n${text}`,

  code: (title: string, code: string, url: string) =>
    `Вход в «${title}»\nКод: ${code}\nСсылка: ${url}\n\nУченик открывает ссылку или пишет код этому боту и называет себя. Вы подтверждаете: /requests. Имя ученик вводит сам, поэтому сверяйте.`,
  codeByMail: (domain: string) => `С почтой @${domain} ученики входят без подтверждения.`,
  codeClosed: (title: string) => `Вход в «${title}» закрыт. Кто уже вошёл, остаётся.`,
  newCode: "Новый код",
  closeCode: "Закрыть вход",
  openCode: "Открыть вход",
  requests: "Ждут подтверждения. Нажмите ✓, только если знаете, что это он или она:",
  request: (r: { name: string; class_title: string; twice: boolean; unknown: boolean }) =>
    `• ${r.name} — «${r.class_title}»${r.twice ? " ⚠ под этим именем уже кто-то вошёл" : r.unknown ? " (нет в вашем списке)" : ""}`,
  more: (n: number) => `…и ещё ${n}.`,
  noRequests: "Никто не ждёт подтверждения.",
  cameByMail: "Вошли по рабочей почте:",
  byMail: (m: { name: string; email: string; class_title: string }) => `• ${m.name} (${m.email}) — «${m.class_title}»`,
  accept: (name: string) => cut(`✓ ${name}`, 30),
  refuse: "✕",
  acceptAll: (n: number) => `✓ Принять всех (${n})`,
  accepted: (names: string[]) => (names.length ? `Приняты: ${names.join(", ")}.` : "Они уже приняты или ушли."),
  refusedOne: (name: string) => `${name}: не принято.`,

  toHow: "Так: /to Анна Ким: не забудьте сдать эссе",
  whichOne: (names: string[]) => (names.length ? `Кому именно? ${names.join(", ")}` : "Такого ученика среди вошедших нет. Список: /students"),
  writePlan: (name: string, text: string) => `Отправить ученику ${name}?\n\n${text}`,
  written: (name: string) => `Отправлено: ${name}.`,
  fromTeacher: (text: string) => `Сообщение учителя:\n${text}`,
  answerTo: (question: string, text: string) => `Ответ учителя на вопрос «${cut(question, 200)}»:\n${text}`,
  question: (name: string, title: string, text: string) => `Вопрос от ученика ${name} («${title}»):\n${text}`,
  answer: "Ответить",
  answerNow: (name: string) => `Напишите ответ следующим сообщением, я покажу его перед отправкой ученику ${name}. Передумали: /cancel, а написать позже можно через /to`,
  removeHow: "Так: /remove Анна Ким",
  removePlan: (name: string, title: string) => `Убрать ${name} из «${title}»? Сообщения приходить перестанут, переписка с ассистентом удалится.`,
  removed: (name: string) => `Убран(а): ${name}. Чтобы не войти снова по старому коду, смените его: /code`,

  domainHow: (title: string, domain: string | null) =>
    `${domain ? `Сейчас в «${title}» входят по почте @${domain}.` : `Вход по почте в «${title}» выключен.`}\nВключить: /domain school.kz, выключить: /domain off`,
  domainPublic: "На этом домене почту может завести кто угодно, поэтому она ничего не подтверждает. Нужен домен школы или университета.",
  domainOn: (title: string, domain: string) =>
    `«${title}»: ученик с почтой @${domain} входит сразу, без вашего подтверждения. Почта доказывает, что он из организации, а не что он из вашего класса: код давайте только своим.`,
  domainOff: (title: string) => `«${title}»: вход по почте выключен, вы подтверждаете каждого.`,
  noMail: "Этот сервер пока не умеет отправлять почту. Вход по коду с вашим подтверждением работает.",

  helperPlan: (title: string, limit: number) =>
    `Включить ассистента для учеников «${title}», до ${limit} вопросов в день каждому?\n\nОн объясняет, а не решает за них. Тратит ваши токены, но пятую часть месячных оставляет вам. Вопросы учеников обрабатывает внешняя модель ИИ: если они несовершеннолетние, сначала договоритесь со школой и родителями. Их переписку вы не увидите, только количество.`,
  helperOn: (title: string, limit: number) => `«${title}»: ассистент для учеников включён, до ${limit} вопросов в день. О курсе он знает то, что вы напишете в /about.`,
  helperOff: (title: string) => `«${title}»: ассистент для учеников выключен.`,
  helperState: (title: string, limit: number | null, use: { questions: number; students: number }, tokens: number) =>
    [
      limit ? `«${title}»: ассистент включён, до ${limit} вопросов в день. Выключить: /helper off` : `«${title}»: ассистент для учеников выключен. Включить: /helper 10`,
      `За неделю: вопросов ${use.questions}, учеников ${use.students}.`,
      `Все ваши ученики за месяц: ${count(tokens)} токенов.`,
    ].join("\n"),
  helperHow: "Вопросов в день на ученика, от 1 до 100: /helper 10. Выключить: /helper off",
  about: (title: string, about: string | null) =>
    about ? `Что ассистент знает о «${title}»:\n\n${about}\n\nЗаменить: /about Текст, стереть: /about off` : `О «${title}» ассистент знает только название и сроки. Расскажите о темах и правилах оценивания: /about Текст`,
  aboutSet: (title: string) => `Записано. Ученики «${title}» могут об этом спрашивать ассистента.`,
  aboutOff: (title: string) => `Стёрто: ассистент знает о «${title}» только название и сроки.`,

  asStudent: "Теперь вы видите бота как ученик. Вернуться: /teacher",
  asTeacher: "Вы снова учитель.",
  notStudent: "Вы ещё не вошли ни в один класс как ученик. Откройте ссылку из /code.",
  autoPlan: (title: string, on: boolean) =>
    on
      ? `Напоминать ученикам «${title}» о каждом сроке за 48 и 24 часа без вопросов к вам?`
      : `Перестать напоминать самому и снова спрашивать вас («${title}»)?`,
  autoDone: (title: string, on: boolean) => (on ? `«${title}»: буду напоминать сам и сообщать вам.` : `«${title}»: буду спрашивать.`),
  reminder: "Напоминание: срок сдачи «{title}» — {due}.",
  reminded: (title: string, text: string) => `Напомнил ученикам «${title}»:\n${text}`,
  changed: "Срок с тех пор изменился или прошёл, поэтому ничего не отправлено.",
  digestOff: "Утренней сводки не будет. /today покажет то же самое.",
  digestAt: (hour: number) => `Сводка — в ${hour}:00, и только если есть новое.`,
  digestHow: "Час от 0 до 23 или off: /digest 8",
  zoneHow: "Например: /zone Asia/Almaty",
  zoneSet: (zone: string, now: string) => `Часовой пояс ${zone}. У вас сейчас ${now}.`,
  balance: (balance: number, monthly: number) =>
    `Осталось токенов: ${count(Math.max(0, balance))}.\nПервого числа остаток пополняется до ${count(monthly)}. Команды из /help токенов не тратят.`,
  low: (balance: number) => `Токенов осталось мало: ${count(Math.max(0, balance))}.`,
  empty: "Токены закончились, поэтому ассистент не ответит. Команды (/help), напоминания и сводка работают как раньше.",
  forgetPlan: "Удалить аккаунт, классы, учеников, сроки и переписку? Вернуть будет нельзя.",
  forgotten: "Всё удалено.",
  yes: "Да",
  no: "Нет",
  save: "Записать",
  send: "Отправить",
  remove: "Удалить",
  cancelled: "Хорошо, не делаю.",
  stale: "Эта кнопка уже не действует.",
  digest: "Доброе утро! Новое:",
  today: "Сейчас важно:",
  quiet: "На ближайшую неделю сроков нет.",
  closed: (cls: string, title: string) => `• «${title}» (${cls}): срок прошёл, можно собирать работы`,
  soon: (cls: string, title: string, due: string) => `• «${title}» (${cls}): скоро, ${due}`,
  week: (cls: string, title: string, due: string) => `• «${title}» (${cls}): на этой неделе, ${due}`,
  plan: (title: string) => cut(`План подготовки: ${title}`, 60),
  planPrompt: (cls: string, title: string, due: string) =>
    `Составь короткий план подготовки класса «${cls}» к «${title}» (срок: ${due}): что сделать на уроках и что напомнить ученикам.`,
  cut: "\n\n(Ответ оборван: он вышел слишком длинным.)",
  refused: "На это ассистент не отвечает.",
  noAnswer: "Ассистент сейчас недоступен. Токены за это не списаны.",
  propose: {
    add_class: (title: string) => `Создать класс «${title}»?`,
    add_students: (cls: string, names: string[]) => `Добавить в «${cls}» (${names.length}):\n${names.join("\n")}`,
    add_deadline: (cls: string, title: string, due: string) => `Добавить срок в «${cls}»?\n«${title}» — ${due}`,
    move_deadline: (cls: string, title: string, was: string, due: string) => `Перенести «${title}» (${cls})?\n${was} → ${due}`,
    drop_deadline: (cls: string, title: string) => `Удалить срок «${title}» (${cls})?`,
  },
  moved: (title: string, due: string) => `«${title}» перенесён: ${due}.`,
};

export const STUDENT_HELP = (title: string, limit: number | null, page = false): string =>
  [
    `Вы в классе «${title}». Сюда придут сообщения учителя и напоминания о сроках.`,
    "",
    "/deadlines — ближайшие сроки",
    "/ask Вопрос — спросить учителя",
    "/classes — ваши классы",
    ...(page ? ["/page — ваша страница курса: оценки, работы, сроки"] : []),
    "/start КОД — войти ещё в один класс",
    "/leave — выйти из класса",
    "/forget — выйти отовсюду и стереть переписку",
    "",
    limit
      ? `Всё остальное, что вы напишете, прочитает ассистент: он объясняет темы, но задания за вас не делает. До ${limit} вопросов в день. Ваши слова обрабатывает внешняя модель ИИ, учитель их не видит. Не пишите личного. Он может ошибаться.`
      : "Ассистент в этом классе выключен.",
  ].join("\n");

/** What a student reads, and only they. */
export const S = {
  hello: (title: string) =>
    `Вход в класс «${title}».\n\nУчитель увидит ваше имя и вопросы, которые вы отправите ему через /ask. На сервере хранятся имя, ваш номер в мессенджере и, если вы её укажете, рабочая почта. Стереть: /forget\n\nНапишите имя и фамилию, как в списке класса. Передумали: /cancel`,
  askName: "Напишите имя и фамилию, как в списке класса. Передумали: /cancel",
  askMail: (domain: string) => `Напишите вашу почту на @${domain}, я пришлю туда код. Нет такой почты: /skip, тогда вас подтвердит учитель.`,
  askCode: (email: string) => `Код отправлен на ${email}. Напишите его сюда, он действует 15 минут. Письма нет: проверьте спам, напишите адрес ещё раз или /skip`,
  wrongMailCode: "Код не подошёл или устарел. Напишите адрес ещё раз, чтобы получить новый, или /skip",
  enoughMails: "На сегодня писем достаточно. Нажмите /skip, и вас подтвердит учитель.",
  mailFailed: "Письмо отправить не получилось. Попробуйте адрес ещё раз или /skip",
  mailTaken: "С этой почтой в класс уже вошли. Если это не вы, скажите учителю. Другая почта или /skip",
  mailSubject: "Код для входа в класс",
  mail: (code: string) => `Ваш код: ${code}\n\nНапишите его боту в мессенджере. Он действует 15 минут. Если вы не входили в класс, ничего не делайте и никому не сообщайте код.`,
  noSuchClass: "Такого кода нет или вход в класс закрыт. Проверьте код у учителя.",
  tooManyCodes: "Слишком много неверных кодов. Попробуйте через час.",
  full: "Слишком много людей ждут подтверждения. Скажите учителю.",
  waiting: (title: string) => `Готово. Учитель класса «${title}» должен вас подтвердить, я напишу.`,
  refused: (title: string) => `Учитель не подтвердил вход в «${title}». Если это ошибка, скажите ему; попробовать снова можно завтра.`,
  joined: (title: string, helper = false): string =>
    `Вы в классе «${title}». Сюда придут сообщения учителя и напоминания о сроках. Что ещё можно: /help${helper ? `\n\n${S.helperOn}` : ""}`,
  already: (title: string) => `Вы уже в классе «${title}». /help — что можно.`,
  stopped: "Хорошо, вход отменён.",
  noDeadlines: (title: string) => `В «${title}» ближайших сроков нет.`,
  askHow: "Так: /ask Можно сдать эссе в среду?",
  asked: (title: string) => `Вопрос отправлен учителю («${title}»). Ответ придёт сюда.`,
  notAsked: "Не получилось передать вопрос. Попробуйте позже.",
  enoughQuestions: "На сегодня вопросов учителю достаточно. Продолжим завтра.",
  classes: (title: string) => `Сейчас мы говорим о «${title}». Ваши классы:`,
  leave: "Выйти",
  leavePlan: (title: string) => `Выйти из «${title}»? Сообщения приходить перестанут, переписка с ассистентом сотрётся. Имя в списке учителя останется.`,
  left: (title: string) => `Вы вышли из «${title}».`,
  forgetPlan: "Выйти из всех классов и стереть вашу переписку и привязку к мессенджеру? Имя в списке учителя останется, его удаляет учитель.",
  forgotten:
    "Готово: вы вышли из всех классов, переписка и вопросы стёрты. До недели хранится только то, что не даёт обойти ограничения: счётчик вопросов, отказ учителя (без имени) и до суток адрес, на который уходил код.",
  askSkip: "Вход по почте выключен. Нажмите /skip, и вас подтвердит учитель. Передумали: /cancel",
  noWords: "Ответ не получился. Спросите иначе или короче.",
  removed: (title: string) => `Учитель убрал вас из класса «${title}».`,
  noHelper: "Ассистент в этом классе выключен. Спросить учителя: /ask Вопрос. Что ещё можно: /help",
  enoughToday: (limit: number) => `На сегодня всё: в этом классе ${limit} вопросов ассистенту в день. Спросить учителя: /ask Вопрос`,
  helperAway: "Ассистент сейчас недоступен, вопрос не засчитан. Спросить учителя: /ask Вопрос",
  helperOn: "В классе включён ассистент: просто напишите вопрос. Он объясняет, но задания за вас не делает. Ваши слова обрабатывает внешняя модель ИИ, не пишите личного. Подробнее: /help",
};

/** Opening one's own page from the messenger (page-link.ts). */
export const P = {
  invited: "Студент университета? Ваша страница с оценками и сроками: /page",
  open: "Открыть мою страницу",
  untie: "Отвязать",
  tied: (email: string) => `Ваша страница курса: оценки, работы, сроки. Этот аккаунт привязан к ${email}. Отвяжите его, если телефоном пользуется кто-то ещё.`,
  askMail: "Напишите почту, которая есть у университета. Я пришлю туда код, это нужно один раз. Передумали: /cancel",
  askCode:
    "Если этот адрес есть в списке группы, туда отправлен код из шести цифр. Напишите его сюда, он действует 15 минут.\n\nПисьма нет: проверьте спам или напишите адрес ещё раз (не больше шести писем в день). Если не приходит, спросите преподавателя, какая почта в списке. Передумали: /cancel",
  wrong: "Код не подошёл или устарел. После пяти попыток нужен новый: напишите адрес ещё раз. Передумали: /cancel",
  done: (email: string) => `Готово, аккаунт привязан к ${email}. Теперь страница открывается отсюда без кода. Открыть её позже: /page`,
  untied: "Отвязано: отсюда страница больше не откроется. Привязать снова: /page",
  stopped: "Хорошо, не привязываю.",
  subject: "Код для привязки мессенджера",
  letter: (code: string) =>
    `Ваш код: ${code}\n\nНапишите его боту в том чате, где вы его запросили. Он действует 15 минут. Аккаунт, который пришлёт этот код, будет видеть ваши оценки. Если вы его не запрашивали, ничего не делайте и никому не сообщайте код.`,
};

export const count = (n: number): string => new Intl.NumberFormat("ru-RU").format(n);
