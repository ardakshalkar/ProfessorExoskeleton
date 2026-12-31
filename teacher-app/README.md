# The teachers' app

One Telegram bot for many teachers and their students. A teacher gets classes,
deadlines, a morning digest and an assistant with a token allowance. A student
joins with a class code and gets deadlines, reminders and the teacher's
messages in private, can ask the teacher, and, where the teacher turned it on,
can ask an assistant that explains and does not do the homework.
[`BACKLOG.md`](../BACKLOG.md) E48 says what it is for and what was decided.

It is a separate program from the harness, with its own database and its own
bot. It has no shell and reads no course files.

## Status

The teacher's commands and assistant have run on real Telegram with invented
data. So have joining by code, a question and its answer, and the
students' assistant. The digest, a linked group, the standing order and joining
by email have only run against fakes. **Not ready for real students** until APP-8 is answered.

## Set up

Needs Node 22 or later and PostgreSQL 14 or later.

1. `npm install` here, and in `../ainar-node` if that was not done.
2. Make an empty database for it. The login must be able to create a role, or
   someone who can must first run `CREATE ROLE ainar_app NOLOGIN`, the same for
   `ainar_student` and `ainar_page`, and `GRANT ainar_app, ainar_student,
   ainar_page TO` that login.
3. Make a new bot with @BotFather. Not the harness's bot: Telegram gives a
   bot's messages to one program only.
4. Set the environment:

   | | |
   |---|---|
   | `TEACHER_APP_DATABASE_URL` | The app's database. `DATABASE_URL` is never used: that is the course mirror. |
   | `TEACHER_APP_BOT_TOKEN` | The new bot's token. |
   | `ant auth login` or `ANTHROPIC_API_KEY` | For the model. The `ant` CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart |
   | `TEACHER_APP_MODEL` | Optional; `claude-opus-5-6` unless set. A name with a slash, such as `meta/muse-glimmer-1.5`, goes through OpenRouter. A model needs its price in `src/allowance.ts`. |
   | `OPENROUTER_API_KEY` | Instead of the Claude login, for a model on OpenRouter. |
   | `TEACHER_APP_SMTP_URL` | Optional: `smtps://user:password@host:465`. Without it students join by code and the teacher's yes only. |
   | `TEACHER_APP_MAIL_FROM` | The sender's address; needed with the line above. |
   | `TEACHER_APP_WEB_URL` | Optional: the address students open for their own page, `https://my.uni.kz`. Needs the two lines below. |
   | `TEACHER_APP_GOOGLE_ID` | The Google client's ID: students sign in with Google. |
   | `TEACHER_APP_GOOGLE_SECRET` | Its secret. Google shows it once. |
   | `TEACHER_APP_PAGE_TOKENS` | Optional; 2500000 unless set, about $10. What the assistant on the students' pages may spend for one course in a calendar month. |
   | `TEACHER_APP_WEB_PORT` | Optional; 3100 unless set. It listens on this machine only, so a proxy in front must do HTTPS. |

5. `npm run app -- init`, then `npm run app -- run`.
6. `npm run app -- invite 500000 "Name"` prints a link for one teacher.

After an update, run `init` again before `run`: it adds what is new and keeps
what is there. If the login may not create roles, create the missing ones first
(step 2).

## How students get in

The teacher sends `/code` and shows the class the code or the link. A student
types their own name, which proves nothing, so they wait until the teacher
accepts them. With `/domain uni.kz` a code sent to an address on that domain
takes the place of the teacher's yes. It proves the student belongs to the
organisation, not to the class.

A teacher can open their own class link to see the student's side; `/teacher`
goes back.

## A student's own page

Separate from the classes above (BACKLOG E49).
A student presses *Sign in with Google* and stays signed in for 30 days. The
course's class list decides who may: the address of the Google account must be
on it, and nobody can add themselves. So the list needs, for each student, an
address that is a Google account.

Then they see their own page: Home, My work, My marks and Course, in English or
Russian, as the professor previews it. With several courses there is a list
first. The database itself shows a signed-in address only its own rows. The
page says how old its data is; work whose date has passed since the last send
reads "Not recorded yet", because nobody here knows whether it was handed in.

**From Telegram.** With `TEACHER_APP_WEB_URL` on https the bot knows `/page`
(link to it: `https://t.me/BOT?start=page`). The first time its button leads to
Google in the phone's browser, since Google refuses to open inside Telegram,
and the page there has a link back that ties this Telegram account; it works
once, for ten minutes. After that the button opens the same page inside
Telegram, signed in. Telegram signs who opened it, and the server checks that
with the bot's token. One Telegram account to an address: the newest replaces
the one before it. *Отвязать* under the button, `/forget`, or leaving the class
list ends it at once. The link goes from the browser to the chat and never the
other way: a sign-in link sent from somebody else's chat would otherwise give
that person the student's marks.

**The Google client.** Once, at https://console.cloud.google.com, in any
Google account:

1. Make a project, then open *Google Auth Platform* and fill in *Branding*: the
   app's name and an email for questions.
2. *Audience*: *External*, then *Publish app*. *Internal* fits only when every
   student's address is in the same Google organization as yours.
3. *Clients* → *Create client* → *Web application*. Under *Authorized redirect
   URIs* put `https://my.uni.kz/sign-in/google/done`, with your own address; to
   try it on this machine, `http://localhost:3100/sign-in/google/done`.
4. Copy the client ID and the secret into the two settings above.

It asks Google for the address only, so Google does not need to review it.

Only `/telegram` has a script, and loads Telegram's own from telegram.org.

The courses come from the professor's harness, one way: nothing here can reach
back to it.

1. Here: `npm run app -- harness NAME` prints a key, once. Run again for the
   same name, it prints a new one and the old one stops working.
2. On the professor's machine:
   `ainar connections add student-pages --type student-pages --base-url https://my.uni.kz`,
   then paste the key in the pane, Integrations → Credentials.
3. In the pane, **Publish → Students' own pages**: check, then send. It sends a
   pseudonym, an address and the student's snapshot for each, no names, and
   replaces the whole course. The same window takes the course off again.

Each harness sees and replaces only the courses it sent. Both ends must be of
the same version of the snapshot; if not, the server refuses and says so.

**The assistant.** Off until the professor turns it on for a course: in the
same window, **Study assistant**, with a number of questions a day for each
student (`ainar my-course assistant`). Then the page has two more places:

- *Ask the assistant*: about their marks, deadlines and the topics. Why points
  were lost it knows only from the feedback the professor accepted; without
  one it says that no reason is written. It does not do graded work, predict a
  grade or say why a mark takes time.
- *Check yourself*: the student says how well they know a topic, answers up to
  five questions on it and compares. The model solves its own questions a
  second time without the key, and those where it disagrees are dropped. The answers are compared here, not by the
  model. It changes no mark and the professor does not see it.

A question or check that got no answer is not counted. A student can erase
theirs; questions go after 30 days by themselves, and checks when the student
leaves the class or the course is taken off. The professor sees how many were
asked and by how many students, never the words or who.

To try signing in without a harness, `npm run app -- class-list FILE.json` puts
in a list alone: `{"run_id", "title", "people": [{"student_id", "email"}]}`.
Whoever is not on a new list is signed out at once.

To look at all of it with an invented class and an invented Google:
`node --experimental-strip-types test/sign-in-page.ts`.

## Tokens

One token is the price of one input token of Claude Opus 5.6 ($4 a million), so
500,000 a month is at most $2 a teacher. A token of the answer costs five. A
cheaper model spends fewer of them: Muse Glimmer 1.5 about a thirteenth.
Each call is reserved before it is made and charged at its real cost after.

Students' questions are paid by their teacher. Each class has a daily limit per
student, and a fifth of the monthly amount stays for the teacher.
`npm run app -- teachers` shows balances and `grant` adds to one.

The assistant on the students' pages has its own amount for each course
(`TEACHER_APP_PAGE_TOKENS`), because those courses belong to a harness and not
to a teacher here. Whoever runs the server pays for it.

## What leaves the server

- **To the model:** what a teacher writes to the assistant, and the titles,
  counts and deadlines of their classes. Not the names in `/students`, unless
  the teacher types one to the assistant. Claude Opus 5.6 needs the provider to
  keep requests for 30 days. A model on OpenRouter is asked only of hosts that
  say they do not keep or train on requests.
- **To the model, from students:** what a student writes to the assistant, the
  class's title and deadlines, and the teacher's `/about`. The app adds no name.
  Off until the teacher turns it on.
- **To the model, from a student's own page:** when a student asks, their words,
  marks, accepted feedback, deadlines and the course plan; for a check, the
  topic alone. Not their name, address or pseudonym, and nothing about others.
  Off until the professor turns it on.
- **To the mail server:** a student's address and a six-digit code, when they
  join a class in the bot by email.
- **To Google:** that somebody signs in here. It tells this server their address.
- **To Telegram:** everything the bot says, `/students` lists included; and, for
  a page opened from it, the address it is tied to. The marks themselves go
  from this server to the student's Telegram app, not through the bot.

A teacher sees how many questions students asked the assistant, not the words.
Whoever runs the database can read them; they are erased after a month.

## Tests

`npm test` and `npm run check`. They reach no network and no real database.
Because the in-memory PostgreSQL has one connection, two calls at the same
moment are not tested there.

`node --experimental-strip-types test/ask-model.ts SETTINGS.env` asks the real
model hard questions as an invented student and prints the answers for a person
to read. It costs a cent or two with the cheap model. Run it when the model or
the instructions change.

`npm run rehearse` is for that, for the students' pages: sixty invented students
at once on a real PostgreSQL that it makes in a temporary folder and removes,
with a mail server that takes three connections at a time. It needs
PostgreSQL's programs on this machine (`PG_BIN` if they are not found), no
password, and about 20 seconds. Run it before a class is let in.
