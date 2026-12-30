---
name: ainar-records
description: How a record gets into an AINAR course — every record is written straight into the course file its collection belongs in, with its final identifier, marked `approval: draft` until the professor accepts it; which collections are the professor's own authoring; and what an agent may never write. Use before writing, drafting, approving or editing any YAML in a course workspace, and whenever a draft is refused.
stage: any
writes: drafts
---

# Getting a record into the course

This is the mechanism, for any course in any workspace. What belongs to one
course — where its CLI lives, what is already recorded, what is still missing —
is in that workspace's own `AGENTS.md`.

It is written down because it once cost twelve minutes: on 2026-09-06 a model
answered "may I write this directly, and if not, how do I draft it" by grepping
this project's own TypeScript seven times and reading six of its files. The
answer had been the same all along.

Since 2026-09-29 the answer is shorter. There is no drafts folder beside the
course, no `-DRAFT-` marker in an identifier, and no approve command. A draft is
a word in the record. The rule is stated once, in the header of
`ainar-node/src/approval.ts`.

## One path

**Write the record into the course, marked `approval: draft`.** Every
collection an agent may write goes into the file it belongs in, under
`courses/<COURSE>/`, with its real, final identifier. The list is
`AGENT_WRITABLE` in `ainar-node/src/approval.ts`, and where each one lands is
`RECORD_FILES` in `ainar-node/src/records-write.ts`:

    activities         activities/generated.yaml
    documents          documents/generated.yaml
    resources          resources/generated.yaml
    assessments        assessments/<ASSESSMENT_ID>/assessment.yaml
    items              assessments/<ASSESSMENT_ID>/items.yaml
    item_models        assessments/<ASSESSMENT_ID>/src/item-models.yaml
    submissions        records/submissions.yaml
    item_responses     records/item-responses.yaml
    evaluations        records/evaluations.yaml
    evidence           records/evidence.yaml
    concept_states     records/concept-states.yaml
    capability_states  records/capability-states.yaml
    signals            records/signals.yaml
    interventions      records/interventions.yaml
    feedback           records/feedback.yaml (through `ainar feedback draft`)
    events             records/events.yaml
    action_items       records/action-items.yaml

```yaml
assessments:
  - assessment_id: ASSESSMENT-HW-02
    course_version_id: CSS-4007-2026-FALL
    title: HW2 — Retrieval over the course corpus
    type: assignment
    weight: 0.04
    module_id: MODULE-04
    approval: draft
```

An assessment is a folder named by its id: the record, its items, its printed
papers at the top, `keys/` for answer keys, `starter/` for a homework's starter
repository, and everything that makes them under `src/`. An item filed in
another assessment's folder is refused (`assessment.folder_mismatch`).
`STORAGE.md` at the repository root has the whole layout.

Material files go straight into `courses/<COURSE>/materials/<MATERIAL>/`, and
their Document points there. Nothing is moved afterwards: the record you wrote
is the record, and accepting it changes one word.

Two collections say it with `status` instead of `approval`:

- **An evaluation** is written `status: suggested`, with the grade in
  `ai_suggestion`. It becomes a decision when a `professor_decision` — score,
  comment, `decided_by`, `decided_at` — is added **beside** the suggestion,
  never over it, and the status becomes `approved` or `overridden`.
  `ainar validate` refuses a decided grade without `decided_by` and
  `decided_at`.
- **An intervention** is written `status: proposed`, and stays that until the
  professor approves it (which needs `approved_by`).

**Writers upsert by id.** Writing a record whose id is already in the course
replaces it rather than adding a second one; a rebuild of the same material
keeps whatever approval it had. A record that already lives in a hand-authored
file is edited there, field by field, so its comments survive. That is also how
a change to an existing record works — a due date, a title: edit it
where it is and say what you changed. A weight or a block is the exception: it
goes through `ainar grading propose`.

**Ask when an assessment starts.** `opens_at` is the day students actually got
the task, and only the professor knows it. When you write or rewrite an
assessment that has no `opens_at`, ask for it before you finish — "When did (or
will) HW5 open?" — and write exactly the answer, in the run's offset. Never
derive it from the module's week, the other homeworks' pattern, the day you
are working or the due date, and never call a date "preserved" that was not in
the record before your edit. The same holds for `due_at`. On 2026-11-03 a
rewrite of HW5 wrote `opens_at` 19 October, which nobody had said; the outline
filed the homework under Week 8, and it had opened on 3 November.

**The professor's own authoring.** `concepts`, `modules`, `outcomes` are the
professor's description of what the course teaches, and nothing writes them on
anybody's behalf. Edit the YAML in `courses/` only when asked, and say what you
changed.

**Facts, not proposals.** Submissions pulled from Canvas by
`lms import-submissions` are what students handed in. They are written straight
to `records/submissions.yaml` as `SUB-<student>-<assessment>` with no
`approval` field.

**The professor's word on a defence.** Whether a student defended a homework
orally is a field on that submission, `defence: defended | not_defended`
(absent: not held yet, or not asked). When the professor *tells you* in chat —
"STUDENT-3BCIXS defended HW2", "HW4: STUDENT-X did not defend" — record it
with the CLI, never by hand:

```bash
<cli> defence mark <RUN> --assessment <ASSESSMENT_ID> --student <STUDENT_ID> --outcome defended|not_defended|clear --root "<workspace>"
```

The defence can also be checked **against the homework's own rubric**, and
that changes the grade. Per criterion the professor says `confirmed` (the
written mark stands), `partly` (half of it, or the points they name) or
`not_confirmed` (0, or the points they name). That is a grade, so it is not
yours to run: `defence mark --criterion` refuses an assistant's shell, as
`grade decide` does. The professor presses *Check against the rubric* in the
Students view; a line typed at a terminal is refused, theirs included. Name the
criteria for them from `<cli> rubric <A>`; "partly on the second one, 1 point" is
`--criterion <that id> --outcome partly --score 1`:

```bash
<cli> defence mark <RUN> --assessment <A> --student <S> --criterion <CRIT>[,<CRIT>…] --outcome confirmed|partly|not_confirmed|clear [--score N] --root "<workspace>"
```

It writes the evaluation's `professor_decision` with `defence:` set and
`decided_via: defence`; the written mark goes into `extensions.history`, and
`clear` restores it. The grade sheet's sync leaves such a mark alone.

A student who **forked and showed the professor** without handing in through
Canvas has no link to defend from. When the professor gives you the fork:

```bash
<cli> defence fork <RUN> --assessment <A> --student <S> --url https://github.com/OWNER/REPO --root "<workspace>"
```

It puts the link on their submission, or files one under the id the grade
sheet uses (so the sheet adopts it). With no hand-in time, a defence clones the
fork as it is now. The pane does the same from *Fork link* / *Add a fork*.

Several students: one command each. Resolve "HW2" to its `ASSESSMENT-…` id
from the run's assessments. Students are named by their `STUDENT-…` code; a
real name is not yours to look up (`roster whois` is private), so if the
professor gives a name, ask for the code — or point them to the Students view
in the pane, where each homework has **Defended / Not defended** buttons that
write the same field. This is recording what the professor said, not deciding:
never set it on your own reading of a defence session or a transcript.

## Where it came from

**Every draft says which skill wrote it, on which model, from what.** The block
is defined once, in `templates/provenance.yaml` beside this file, and every
skill that drafts a record points there — reach it as
`../ainar-records/templates/provenance.yaml` from that skill's own directory.
Five fields: `produced_by` the skill (`/design-assessment`), `workflow_version`
the `version:` in that skill's front matter, `model_id` the model this session
runs on as the session names it (left out if it does not say — never guessed),
`input_refs` the identifiers the draft rests on, `created_at` now in the run's
offset. It goes on the record as `provenance`, on an evaluation inside
`ai_suggestion`, and on a Document as `generated_by`.

A year later "why is this rubric like that" is answered by it, so do not leave
it off a draft because the draft is small. A command that writes drafts for you
(`defence grade`) takes `--by <model>` and `--workflow-version <version>` and
writes the block itself.

## What the field means

- **Always write `approval: draft`.** A record typed by hand, with no
  provenance, is the professor's own and needs no field. Yours carries
  provenance, and since 2026-12-18 a record of yours with no `approval` is
  held as a draft and fails `validate` (`approval.unmarked`). A forgotten field
  no longer publishes your work, but it does stop the course from validating.
- **Derived records are accepted as written.** Evidence from
  `extract-evidence` and capability states from `roll-up` follow from decisions
  the professor already made, so they need no acceptance. Evidence *you* infer
  from reading work is a judgement, and is a draft like anything else.
- **The professor accepts** by changing the word to `approved` (for a grade, by
  adding the `professor_decision`), and **rejects** by deleting the record. The
  change is visible in a diff.
- **Everything student-facing reads accepted records only** — the course page,
  the gradebook, extract-evidence, the roll-up, the LMS push. A draft is in the
  course but nobody downstream sees it. `ainar publish` lists the drafts it left
  out, and refuses a homework or Canvas publication of an assessment still
  marked draft.

## A change to an accepted record (POL-8)

An accepted record is the professor's word, and students may be reading it.
Do not edit it in place, and do not mark it `approval: draft` to edit it: that
takes it out of everything students see until it is accepted again. Propose
the change beside it instead:

```bash
bin/ainar propose RUN COLLECTION ID --set FIELD=VALUE --why "…" [--prompted-by "…"] [--by MODEL]
```

It is kept on the record under `extensions.proposals`, checked like a write
(the record must still parse and the course must not gain an error), and
nothing student-facing carries it. `--set` writes text; numbers, booleans and lists go through `--set-json FIELD=JSON`. A weight or a block is `ainar grading propose`; a topic's week is Planning; an answer key, options, points or a rubric of work that has results is not proposed at all. The professor accepts or rejects it in the
pane (Today · Proposed changes); an Accept is theirs alone. Never write
`extensions.proposals` by hand, and never apply a proposal yourself. Any
collection with an identifier that is about teaching takes one — the
professor's own topics, concepts and outcomes included — but not marks,
people, hand-ins or events. Words the professor gave you for the exact change
are theirs, and the change is made as they said (`/revise` §4).

## Checking what you wrote

```bash
<cli> validate <COURSE> --root "<workspace>"
<cli> drafts <RUN> --root "<workspace>"
```

`validate` checks drafts in place, with everything else. A refusal is the
record's fault, not the command's: read the field it named. The warning
`approval.depends_on_draft` means an approved record rests on one still marked
draft — an approved assessment whose items or brief are drafts, say — and the
professor should accept the dependency or hold the record back.

`ainar drafts [RUN]` lists what is waiting, per collection, and `ainar inbox`
carries it as `drafts_awaiting_approval` whenever there is any. Say plainly what
you wrote, into which files, and that it is waiting for the professor.

## Who accepts

**Not you.** Never write `approval: approved`, a `professor_decision`, or an
approved status (`approved`, `overridden`, an approved intervention) — not on
your own work, not on anyone's. Accepting is the professor's act, and the only
thing that makes a proposal a record. The one fact of this kind that reaches the
course through you is whether a student defended (`defence mark --outcome
defended|not_defended`), when the professor has just told you in their own
words — you are typing their word, not deciding, and you never infer it. The
commands that decide, hold, curve or send a grade (`grade decide`, `defence mark
--criterion`, `curve`, `integrity open|decide`, `lms push --confirm`, `sync run
--confirm`) refuse to run from your shell: give the professor the press or the
line to type. An older skill that says to run
`ainar approve` is out of date: the command is gone and only prints a message
saying so.

**Ask on a card.** When you have written drafts, end the turn with
`ask_user_question` — the drafts named in the question, the recommended option
first with "(Recommended)", typically *Accept*, *Change it* and *Leave as
draft*. A press on *Accept* is the professor's decision in that turn, the same
as telling you in words: change `approval: draft` to accepted on exactly the
records the question named, in the form accepted records in that file already
use, with the professor's user id and the time. Nothing else that turn becomes
accepted. Grades are outside this (`grade decide`, the Grade view), and so is
anything that leaves the machine — a card can ask about those, never carry them
out. *Leave as draft*, Skip or closing the card leaves the drafts where they
are.

What is also not yours, and was never yours, is anything that **leaves the
machine** — `lms push`, Canvas, Moodle, Telegram, Supabase — unless the
professor has explicitly told you to send that thing. `ainar publish … --confirm`
publishes only what the professor has already accepted, and only `/publish`
runs it. A record can be undone; a grade in front of a student cannot be
recalled.

## When a command waits for the professor's word

A command that decides or sends a grade, accepts a rubric, or publishes or
sends anything to students (`ainar policy` lists them) refuses your shell with
exit 3. That refusal is also a request: the harness reads it
and, if the professor has linked Telegram, sends them a card with the exact
command and its plan. Their tap on **Confirm** runs it as a pane press would;
**Decline** runs nothing. Either way your session gets a message beginning
`[Профессор подтвердил в Telegram: …]` or `[Профессор отклонил в Telegram: …]`.

- Run it when the professor asked for it, or to propose it, saying so in one
  line: the card is the question, and nothing happens until they tap. Run it
  once, exactly as it should run; do not retry it or look for another way round.
- Pass the payload inline (`--decisions '[…]'`), never on stdin (`-`): a
  command reading stdin cannot become a card.
- Until the message comes, carry on with other work or wait. If the professor
  has not linked Telegram, the same command is a press in the pane.
- In DSH, the professor's own message can be the word for publishing and
  sending (POL-5, POL-3): «опубликуй страницу курса», «выложи репозиторий
  HW3», «опубликуй задание HW3 в Canvas», «отправь оценки по HW3 в Canvas».
  The harness reads it without a model, for that turn, and the CLI then runs
  exactly what it named — the action, the target and each assessment. A
  question, a condition, a "не", a quote or a long message grants nothing, and
  neither does Telegram free text. Deciding a mark, a curve, an integrity
  case or accepting a rubric is never granted from chat: that stays a press
  or a card. In Claude Code no message is the word yet (POL-13).
