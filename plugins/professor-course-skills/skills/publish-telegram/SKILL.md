---
name: publish-telegram
description: Prepare and, with the professor's explicit instruction, publish student-safe course announcements to the Telegram channel configured for a course run; also answer whether an assignment has a recorded deadline. Use when the user asks to announce, post, send or publish course information to Telegram, configure a course Telegram channel, or asks whether an assignment has a deadline. Building the course page students read is /course-page; sending an announcement from a workspace with the CLI, or publishing anything else students see, is /publish; accepting a grade is the professor's own edit to its evaluation record, never this skill's.
stage: teach
requires: [assessments]
produces: []
writes: none
---

> **Non-negotiables.** This skill proposes; a person decides.
>
> - Write into the course, where the record belongs — the file for its
>   collection under `courses/<COURSE>/`, with its real identifier — and mark
>   every record you write `approval: draft` (a grade: `status: suggested`).
>   Materials go in `materials/<MATERIAL>/`. Nothing is moved afterwards, and
>   nothing student-facing reads a draft.
> - **Claims come from the professor.** Never invent a learning outcome, a
>   rubric criterion or an assessment weight — write `TODO` and say what is
>   missing. Artefacts that serve an existing claim you may draft; that is the
>   job. Concepts and modules carry no `approval` and are live once written, so
>   only `/propose-concepts` and `/plan-term` write them, from material the
>   professor supplied and after they agreed to the shape.
> - **Never accept your own work,** and never `ainar lms push --target canvas-api`
>   or `--target sheets-api`. Do not write `approval: approved`, a
>   `professor_decision`, or an approved status: accepting a draft, or posting a
>   grade a student can see, is the one place a human enters. Say what is
>   waiting instead. The one exception is a draft named on a question card
>   when the professor presses Accept on it (`/ainar-records`, *Ask on a
>   card*); never a grade. `ainar publish … --confirm` publishes only what the
>   professor has accepted; only `/publish` runs it, and only on the
>   professor's explicit instruction in that request. The CLI checks that
>   word itself (POL-3): without it the command is refused, and the refusal
>   becomes a card for the professor.
> - **No student name, email or institutional number in any file,** including a
>   grading comment or a lesson brief. Write the identifier.
> - Before reporting anything: `bin/ainar validate <COURSE>`, and fix every error.
> - Never recompute by hand what a command does exactly — `score-items`,
>   `gradebook`, `extract-evidence`, `roll-up`, `calibration`, `lms plan`.
>
> These are the whole of it. Nothing outside this directory carries
> them, so treat them as the agreement itself rather than a summary of one.

# Publish a course announcement to Telegram

**Needs:** a modelled course to answer from. Actual publication additionally
needs the authenticated shared backend, a configured Telegram channel, and the
`integrations:publish` OAuth scope.

Telegram is student-facing. Prepare freely; publish only when the professor uses
an explicit publishing verb in the current request, such as “publish”, “post” or
“send”. “Draft”, “prepare”, “what would this look like?” and a deadline question
authorise a preview only. Show the exact final message before a separate
confirmation when the request leaves the wording or target ambiguous.

## Read the student-safe facts

Use `course_outline` for the run and match the assignment by exact
`assessment_id` first, then by an unambiguous title. It contains the facts safe
to announce: title, opening time, deadline, declared weight and student-facing
materials. Do not use `assessment_rubric` to compose a post; its payload may
carry answer keys and marking guidance.

For “does this assignment have a deadline?” answer directly:

- `due_at` present: “Yes — it is due <local date and time> (<run timezone>).”
- `due_at` absent or null: “No deadline is recorded for this assignment.” Do not
  shorten this to “there is no deadline”; the course record may be incomplete.
- a date without a time in `extensions.notion.soft_deadline`: call it a soft
  date, not the formal deadline, and say no submission time is recorded.
- multiple title matches: list the IDs and ask which one. Never guess.

An opening time is not a deadline. Preserve the run’s timezone and include the
offset when ambiguity matters.

## Compose the announcement

Default assignment-publication shape:

```text
📌 <Assignment title> is now available

<One student-facing sentence from the approved description, if present>
Due: <date, time, timezone | No deadline recorded>
Submission: <approved delivery/submission information, if present>
<student-facing URL, if recorded>
```

Keep Telegram messages at or below 4096 characters. Send plain text: do not
invent Markdown/HTML markup, links or hashtags. Never include an answer key,
correct-option marker, marking guidance, misconception notes, hidden tests,
student names, pseudonyms, grades or internal approval commentary. If the
requested text contains any of those, refuse to publish it and explain what must
be removed.

## Two ways to send it, and which one is here

There are two, and the difference is which machine holds the bot token.

**On a workspace with the CLI**, `/publish` sends it —
`bin/ainar publish telegram <RUN> --message-file <FILE>` for the plan, the same
with `--confirm` to send — and the token comes from the professor's own
connections registry. The composition rules on this page still govern what the
message says; that skill runs the send and reports what came back. Prefer it
when the CLI is there: it is the professor's own channel, on their own machine,
and it shows the channel's name before anything is sent.

**On the shared backend**, the `publish_telegram` tool is the only path, because
the token is the backend's and never this process's. That is the rest of this
section.

## Publish through the backend

Call `publish_telegram` first with `confirm: false` when the configured target is
not already known. This resolves the course-scoped channel and sends nothing.
Then report:

- the course run and configured channel;
- the exact message;
- whether the assignment has a formal deadline and the value used.

Call it with `confirm: true` only after explicit current-turn authorization:

```json
{
  "course_version_id": "CSS-4008-2026-FALL",
  "message": "…",
  "confirm": true
}
```

The backend, not the local process, owns `AINAR_TELEGRAM_BOT_TOKEN`. It checks
the signed-in professor’s run membership, the `integrations:publish` scope and
the configured channel before sending. Report the returned channel and Telegram
message ID. Never claim success from a prepared preview or retry an ambiguous
failure; show the failure and let the professor decide whether to retry.

## Channel setup

The professor creates a bot with BotFather, adds it to the channel as an
administrator with permission to post messages, and gives an administrator the
channel identifier (`@public_name` or the private `-100…` chat ID). The backend
administrator stores the bot token as `AINAR_TELEGRAM_BOT_TOKEN` and maps the
course run to the channel in `delivery.telegram_channels`. Never request, read,
echo or write the bot token in chat or repository files.

## Without the CLI

Read the files under `courses/<COURSE>/assessments/` and match `assessment_id`, `title`,
`opens_at` and `due_at`. You can answer the deadline question and prepare the
exact announcement. Without the authenticated backend, publication is
unavailable: say so plainly and do not suggest putting the bot token into a
local script.

`references/working-without-the-cli.md` carries the file layout and identifier
patterns. Read it before relying on files directly.

With the CLI but no backend, publication is available after all — see *Two ways
to send it*. What stays unavailable everywhere is putting a bot token into a
local script of your own; the registry holds the name of the variable, and
`ainar publish` reads it.

## Rules

- A recorded blank is not a fact. Say “not recorded”, never invent a deadline.
- Publishing requires an explicit verb in the current request; prior approval
  and “keep students updated” are not standing authorization.
- One tool call sends one message. Do not split, cross-post or retry without
  separate authorization.
- Telegram is for course announcements, never individual student information.
- Do not accept a draft (change `approval: draft`), change the assignment or
  repair missing metadata as part of publishing. An assessment still marked
  `approval: draft` is not announceable: say it is waiting for the professor
  and where its record is, and stop.
