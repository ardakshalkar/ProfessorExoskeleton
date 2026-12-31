// The students' site in a browser, with an invented class and an invented Google:
//
//   node --experimental-strip-types test/sign-in-page.ts     # then open http://localhost:3101
//
// anna@uni.example has a made-up page and a second course with nothing in it
// yet; boris@uni.example has one course. "Google" is a page of ours that asks for no password.
// The assistant is on for anna's first course and answers with set words: no
// model is called. The database is in memory and goes when this stops.

import { call, fakeGoogle, initData, reply, words } from "./fakes.ts";
import { createPageAssistant } from "../src/page-assistant.ts";
import { demoCourse } from "./demo-course.ts";
import { setClassList } from "../src/sign-in.ts";
import { startWeb } from "../src/web.ts";
import { openDatabase } from "./fakes.ts";

const PORT = Number(process.env.PORT ?? 3101);
const pool = await openDatabase();
const RUN = "DEMO-2027-SPRING";
const people = ["anna", "boris"].map((name, i) => ({ student_id: `STUDENT-DEMO0${i + 1}`, email: `${name}@uni.example`, snapshot: demoCourse(RUN, `STUDENT-DEMO0${i + 1}`, Date.now()) }));
await setClassList(pool, { run_id: RUN, title: "Artificial Intelligence", people });
await setClassList(pool, { run_id: "DEMO-2027-FALL", title: "Data Structures", people: [{ ...people[0]!, snapshot: null }] });
// Telegram account 7 is anna's: the link is what Telegram opens for its button.
const TOKEN = "7:invented";
await pool.query("INSERT INTO app.page_links (channel, person, email) VALUES ('telegram', '7', 'anna@uni.example')");
await pool.query("UPDATE app.courses SET daily_questions = 10 WHERE run_id = $1", [RUN]);
const assistant = createPageAssistant({
  pool, modelId: "claude-opus-5-6", say: console.log, monthly: 2_500_000,
  model: async (params) => {
    await new Promise((done) => setTimeout(done, Number(process.env.THINKS ?? 1500)));
    if (!params.tools) return reply([words("Баллы сняты в двух частях: Code (5 из 6) и Report (3,5 из 4).\n\nПро Code преподаватель написал, что эвристика не сравнивается с нулевой, поэтому не видно, помогает ли она A*. Про Report причина не записана, её лучше спросить у преподавателя.\n\nДальше: запустите поиск с эвристикой и без неё и сравните число раскрытых узлов.")]);
    if ((params.tools[0] as any).name === "mark_options") {
      const [, asked] = /<questions>\n(.*)\n</.exec(String(params.messages[0]!.content))!;
      return reply([call("mark_options", { questions: JSON.parse(asked!).map((q: any) => ({ right: [q.options.findIndex((option: string) => option.startsWith("The path"))] })) })]);
    }
    const question = (n: number) => ({ question: `In case ${n}, a heuristic h never overestimates the real cost. What does that give A*?`, options: ["The path it finds first is a cheapest one", "It opens every node of the graph", "It needs no list of visited nodes", "It is always faster than breadth-first search"], right: 0, why: "An admissible h cannot hide a cheaper path behind a high estimate. It says nothing by itself about speed." });
    return reply([call("make_check", { questions: [1, 2, 3, 4, 5].map(question) })]);
  },
});
const google = await fakeGoogle({ accounts: ["anna@uni.example", "boris@uni.example", "stranger@uni.example"], port: PORT + 1 });
await startWeb({ pool, assistant, botToken: TOKEN, botName: "demo_bot", google: google.signIn, address: `http://localhost:${PORT}`, say: console.log }, PORT);
console.log(`students' site on http://localhost:${PORT}`);

for (const [who, id] of [["anna", 7], ["nobody yet", 8]] as const) console.log(`from Telegram, ${who}: http://localhost:${PORT}/telegram#tgWebAppData=${encodeURIComponent(initData(id, TOKEN, Date.now()))}&tgWebAppVersion=9.0&tgWebAppPlatform=android`);
