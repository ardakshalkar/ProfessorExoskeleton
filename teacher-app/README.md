# The teachers' app

One Telegram bot for many teachers: classes, deadlines, reminders to students,
a morning digest, and an assistant each teacher has a token allowance for.
[`BACKLOG.md`](../BACKLOG.md) E48 says what it is for and what was decided.

It is a separate program from the harness, with its own database and its own
bot. It has no shell and reads no course files.

## Status

Tested against an in-memory PostgreSQL, a fake Telegram and a fake model.
**Not yet run against the real ones**, and not ready for real students' names
until APP-8 is answered.

## Set up

Needs Node 22 or later and PostgreSQL 14 or later.

1. `npm install` here, and in `../ainar-node` if that was not done.
2. Make an empty database for it. The login must be able to create a role, or
   someone who can must first run `CREATE ROLE ainar_app NOLOGIN` and
   `GRANT ainar_app TO` that login.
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

5. `npm run app -- init`, then `npm run app -- run`.
6. `npm run app -- invite 500000 "Name"` prints a link for one teacher.

## Tokens

One token is the price of one input token of Claude Opus 5.6 ($4 a million), so
500,000 a month is at most $2 a teacher. A token of the answer costs five. A
cheaper model spends fewer of them: Muse Glimmer 1.5 about a thirteenth.
Each call is reserved before it is made and charged at its real cost after.
`npm run app -- teachers` shows balances and `grant` adds to one.

## What leaves the server

- **To the model:** what a teacher writes to the assistant, and the titles,
  counts and deadlines of their classes. Not the names in `/students`, unless
  the teacher types one to the assistant. Claude Opus 5.6 needs the provider to
  keep requests for 30 days. A model on OpenRouter is asked only of hosts that
  say they do not keep or train on requests.
- **To Telegram:** everything the bot says, `/students` lists included.

## Tests

`npm test` and `npm run check`. They reach no network and no real database.
Because the in-memory PostgreSQL has one connection, two calls at the same
moment are not tested.
