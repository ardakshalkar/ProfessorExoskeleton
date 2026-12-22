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
  "/link — подключить чат учеников",
  "/post Текст — написать ученикам (сначала покажу вам)",
  "/auto — напоминать ученикам о сроках самому или спрашивать вас",
  "/today — что важно сейчас",
  "/digest 8 — час утренней сводки, /digest off — без неё",
  "/zone Asia/Almaty — часовой пояс",
  "/balance — сколько токенов осталось",
  "/forget — удалить аккаунт и все данные",
  "",
  "Всё остальное, что вы напишете, прочитает ассистент: это тратит токены. Он только предлагает: записать или отправить решаете вы, кнопкой.",
].join("\n");

export const T = {
  invited: "Здесь можно работать по приглашению. Откройте ссылку, которую вам дали, или отправьте: /start КОД",
  wrongCode: "Этот код не подходит или уже использован.",
  welcome: (name: string) =>
    [
      `Здравствуйте, ${name}! Я помогаю вести классы: сроки, напоминания, сообщения ученикам.`,
      "",
      "Что хранится на сервере: названия классов, имена учеников, которые вы введёте, сроки и месяц переписки с ассистентом. Сообщения ассистенту обрабатывает внешняя модель ИИ — не пишите в них личные данные учеников. Удалить всё: /forget",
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
  classMade: (title: string) => `Класс «${title}» создан и выбран.\nУченики: /students Имя, Имя\nСрок: /deadline 28.12 18:00 Эссе\nЧат учеников: /link`,
  chosen: (title: string) => `Текущий класс: «${title}».`,
  classes: "Ваши классы. Нажмите, чтобы выбрать:",
  classLine: (c: { title: string; students: number; group_chat: string | null }, current: boolean) =>
    `${current ? "▸ " : "• "}${c.title} — учеников: ${c.students}${c.group_chat ? ", чат подключён" : ""}`,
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
  linked: (title: string) => `Чат учеников «${title}» подключён. О сроках спрошу вас перед каждым напоминанием; /auto — напоминать самому.`,
  linkedMute: (title: string, why: string) =>
    `Чат «${title}» подключён, но написать туда я не могу: ${why}. Разрешите боту отправлять сообщения в этом чате.`,
  hello: "Здравствуйте! Здесь будут сообщения учителя и напоминания о сроках.",
  noGroup: (title: string) => `У «${title}» не подключён чат учеников: /link`,
  postHow: "Напишите текст: /post Завтра принесите тетради",
  postPlan: (title: string, text: string) => `Отправить в чат «${title}»?\n\n${text}`,
  posted: (title: string) => `Отправлено в «${title}».`,
  notPosted: (title: string, why: string) => `В «${title}» не отправлено: ${why}. Сам повторять не буду.`,
  autoPlan: (title: string, on: boolean) =>
    on
      ? `Напоминать ученикам «${title}» о каждом сроке за 48 и 24 часа без вопросов к вам?`
      : `Перестать напоминать самому и снова спрашивать вас («${title}»)?`,
  autoDone: (title: string, on: boolean) => (on ? `«${title}»: буду напоминать сам и сообщать вам.` : `«${title}»: буду спрашивать.`),
  reminder: "Напоминание: срок сдачи «{title}» — {due}.",
  reminded: (title: string, text: string) => `Напомнил ученикам «${title}»:\n${text}`,
  unsure: (title: string, text: string) =>
    `Не знаю, дошло ли напоминание до «${title}»: сервер остановился во время отправки. Проверьте чат. Повторять не буду.\n${text}`,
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

export const count = (n: number): string => new Intl.NumberFormat("ru-RU").format(n);
