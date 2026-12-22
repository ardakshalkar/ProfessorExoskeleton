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
   someone who can must first run `CREATE ROLE ainar_app NOLOGIN`,
   `CREATE ROLE ainar_student NOLOGIN` and `GRANT ainar_app, ainar_student TO`
   that login.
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

5. `npm run app -- init`, then `npm run app -- run`.
6. `npm run app -- invite 500000 "Name"` prints a link for one teacher.

After an update, run `init` again before `run`: it adds what is new and keeps
what is there. If the login may not create roles, create `ainar_student` first
(step 2).

## How students get in

The teacher sends `/code` and shows the class the code or the link. A student
types their own name, which proves nothing, so they wait until the teacher
accepts them. With `/domain uni.kz` a code sent to an address on that domain
takes the place of the teacher's yes. It proves the student belongs to the
organisation, not to the class.

A teacher can open their own class link to see the student's side; `/teacher`
goes back.

## Tokens

One token is the price of one input token of Claude Opus 5.6 ($4 a million), so
500,000 a month is at most $2 a teacher. A token of the answer costs five. A
cheaper model spends fewer of them: Muse Glimmer 1.5 about a thirteenth.
Each call is reserved before it is made and charged at its real cost after.

Students' questions are paid by their teacher. Each class has a daily limit per
student, and a fifth of the monthly amount stays for the teacher.
`npm run app -- teachers` shows balances and `grant` adds to one.

## What leaves the server

- **To the model:** what a teacher writes to the assistant, and the titles,
  counts and deadlines of their classes. Not the names in `/students`, unless
  the teacher types one to the assistant. Claude Opus 5.6 needs the provider to
  keep requests for 30 days. A model on OpenRouter is asked only of hosts that
  say they do not keep or train on requests.
- **To the model, from students:** what a student writes to the assistant, the
  class's title and deadlines, and the teacher's `/about`. The app adds no name.
  Off until the teacher turns it on.
- **To the mail server:** a student's address and a six-digit code.
- **To Telegram:** everything the bot says, `/students` lists included.

A teacher sees how many questions students asked the assistant, not the words.
Whoever runs the database can read them; they are erased after a month.

## Tests

`npm test` and `npm run check`. They reach no network and no real database.
Because the in-memory PostgreSQL has one connection, two calls at the same
moment are not tested.
