# Backlog

[`FUTURE.md`](FUTURE.md) argues the direction. This is the same thirteen aspects
cut into work items, so they can be ordered, cut, or handed to somebody — plus
`E14` onwards, which arrived after that document was written and have no
section in it yet. `E25` holds the items first dictated in chat.

Nothing here is scheduled. The ranks are a proposal to argue with, not a plan.

**Sizes.** `S` — hours, one sitting. `M` — a day to three. `L` — a week or
more. `XL` — multi-week, and probably wants splitting before it is started.

**Reading a line.** `ID` · what it is · `size` · what it waits on. A task with
`decision` instead of a size is not work — it is an answer somebody has to give,
and it usually costs an hour and unblocks a week.

**Epic ranks** are my suggestion and are explained under
[Suggested order](#suggested-order) at the end. Prioritising by cutting is more
useful here than prioritising by sorting: there is more written down below than
is worth building.

---

## E3 · Token usage — [§3](FUTURE.md#3-token-usage-measure-then-cut)

> **Rank 1.** Nothing measures this today, so every claim anyone makes about it
> — including every claim in `FUTURE.md` — is unfalsifiable. Cheap to start.

- [ ] **TOK-1** Per-run token accounting: attribute a run's tokens to skill
      prompt, tool results, course record, and conversation. `M` · depends: —
- [ ] **TOK-2** Baseline the five commonest flows (open a session, prepare a
      lesson, grade a batch, draft an assessment, build a page) and check the
      numbers in. `S` · depends: TOK-1
- [ ] **TOK-3** `SKILL.md` diet across both trees — the file is the decision
      procedure, everything else moves to `references/`. Forty files, largest
      3,400 words; do it per tree, not per file. `M` · depends: TOK-2.
      Not only a cost question: a 2026 harness study found that generated
      context files *lowered* task success and raised cost by more than 20%.
      Write the procedure by hand and keep it short.
- [ ] **TOK-4** Field projection on the read tools — a `fields` argument on the
      sixteen tools in `ainar-node/src/tools/index.ts`. `M` · depends: —
- [ ] **TOK-5** Summary-with-drill-down for `gradebook`, `class_progress` and
      `student`, so one concept does not serialize every student. `M` ·
      depends: TOK-4
- [ ] **TOK-6** Record digest per run, and a prompt-cache key derived from it,
      so a second question about an unchanged course does not re-send it. `M` ·
      depends: —
- [ ] **TOK-7** Replace the persona's unconditional `validate` + `inbox` at
      session start with a digest check that re-sweeps only on change. `S` ·
      depends: TOK-6
- [ ] **TOK-8** Model routing policy: extraction and classification off the
      drafting model. Write the policy first, wire it second. `M` · depends:
      TOK-2
- [ ] **TOK-9** A check that fails when a skill asks the model to compute
      something `ainar` already computes. Speculative — may not be expressible.
      `M` · depends: TOK-3

## E9 · Provenance on drafts — [§9](FUTURE.md#9-trust-provenance-on-every-draft)

> **Rank 2.** Cheap now, expensive to backfill, and both E6 and E8 are dead
> without it. The single highest-leverage small thing on this page.

- [x] **PRV-1** Provenance block on the draft schema: model, skill and version,
      evidence identifiers cited, timestamp. `ainar-node/src/approval.ts` holds
      the draft contract (`AGENT_WRITABLE`). `S` · depends: —
      Done 2026-11-01: the block already existed as `Provenance`
      (`produced_by` = skill, `workflow_version`, `model_id`, `input_refs` =
      evidence cited, `created_at`) on evidence, student states, signals,
      action items, an evaluation's `ai_suggestion` and a document's
      `generated_by`. It is now `provenance` on the eight draftable kinds that
      had none — activities, resources, assessments, items, item models, item
      responses, interventions, events — in the zod model and in the vendored
      JSON Schemas. `provenanceOf(collection, record)` in `approval.ts` reads
      all three spellings. `test/provenance.test.ts` fails if a draftable
      collection or its vendored schema goes without it. Not here: the SQL
      tables of those eight have no `provenance` column, so `ainar db` drops it
      (with PRV-3), and nothing writes it yet (PRV-2).
- [x] **PRV-2** Skills write it. One shared template line rather than forty
      bespoke ones. `M` · depends: PRV-1
      Done 2026-11-01: the block is defined once, in
      `ainar-records/templates/provenance.yaml`, with a section in that
      skill's SKILL.md. `ainar-records` because it is the one skill every
      host loads beside the others — `~/.claude/skills/` flat in Claude Code,
      `plugins/professor-course-skills/skills/` in DSH — so
      `../ainar-records/templates/provenance.yaml` resolves from every course
      skill in both, and it already owns how a draft is written. The nine
      skills that draft (`writes: drafts` with something in `produces`) —
      action-inbox, defend-submission, design-assessment, find-gaps,
      grade-batch, grade-submission, import-assessment, make-materials,
      plan-term — carry one identical non-negotiable pointing there, and the
      ten bespoke blocks in their examples and templates (`produced_by:
      x-skill`, `model_id: claude-opus-5`, `workflow_version:
      claude-code/prototype`) are one pointer line each, keeping only what
      that skill cites. `workflow_version` is a new `version:` in each
      skill's front matter, calendar-style (`2026.11.1`), bumped by hand when
      what the skill drafts changes: the skills run from a copy that is not a
      git checkout, so nothing commit-derived is readable where they run.
      `model_id` is the session's own model as the session names it, left
      out when it does not — never a provider assumed or remembered.
      `produced_by` is `/<skill>`. The one CLI writer driven by a skill's
      judgement, `defence grade`, takes `--workflow-version` beside its
      `--by` and now says `/defend-submission`. `test/skill-provenance.test.ts`
      fills the template and loads it on every draftable collection the sample
      course has (failing if a skill produces one it lacks), and fails if a
      drafting skill lacks a version or the pointer, passes a different
      `--workflow-version`, or spells its own block again. Not here:
      `scans record` and `import-paper` write item responses and imported
      items without the model's name (the transcript's `read_by` is in
      `extensions.scan`); the slides skills under `professor-skills/` write a
      deck's front-matter `generated_by: <skill>` string, not a course record;
      nothing yet checks that `version:` was bumped when a skill changed.
- [x] **PRV-3** It stays on the record when the professor accepts it and when a
      writer rebuilds it, rather than being dropped — `ainar-node/src/records-write.ts`,
      around `upsertRecords` and `writeRecords`, which already keep `approval`
      on a rebuild. `M` · depends: PRV-1
      Done 2026-12-18: `rebuilt()` in records-write.ts, used by both the file
      upsert and `store/course.ts`'s in-memory one, keeps `provenance` or
      `generated_by` when a rebuild brings none, and takes the new one when
      it does. The in-place edit of a hand-authored file already kept it, and a
      test now pins that. Accepting never touched it. The eight SQL tables that
      lacked the column have `ADD COLUMN IF NOT EXISTS provenance JSONB`, and
      sqlgen emits it only when there is one, so the golden import is unchanged.
      The Postgres mirror reads back from its JSONB read model, so it never
      dropped it. A database made before these columns existed would have
      refused every send, so the mirror now runs the schema's `ADD COLUMN IF
      NOT EXISTS` lines once before its first send (`additiveColumns()` in
      sqlgen.ts). This was checked on `ainar_store_test`, which lacked the
      column and now has it.
- [ ] **PRV-4** A validator check: an accepted record either carries provenance
      or is marked professor-authored. Nothing anonymous. `S` · depends: PRV-3

## E4 · The record — [§4](FUTURE.md#4-the-record-readiness-history-a-real-backing-store)

> **Rank 3.** `readiness` is the best-specified task in this document: the exact
> output is already checked in, and porting it turns a red fixture green.

- [x] **REC-1** Port `readiness` into `ainar-node/src/inbox.ts`. The shape is
      fully pinned by
      `workspace/golden/CSS-4008/2026-FALL/action_inbox.json:103` — `checklist`,
      `by_importance`, `next_step`, `phase`, `stages`, `reminders`,
      `has_student_work`, each item carrying `importance`, `timing`, `kind` and
      the `next` skill to run. `M` · depends: —
      Done 2026-11-01: ported rung for rung from `ProfessorHarness/ainar/inbox.py`;
      the block is deep-equal to Python's fixture. It reads the whole run even
      when the inbox is narrowed to a group. `test/readiness.test.ts` pins what
      the fixture does not reach: before the term, no date, a `TODO` outcome, a
      missing weight.
- [x] **REC-2** `npm run golden` green on `action_inbox.json`. `S` · depends:
      REC-1
      Done 2026-11-01: with `readiness` in place the only difference left was
      the assessments' `criteria` and `items` (PROVENANCE.md), so the fixture
      was regenerated with them.
- [x] **REC-3** Settle `course_outline.json`: the code is ahead of the fixture
      by four deliberate additions now — `description`, `github` and
      `instructions_document_id` on an assessment, and `gaps` on every week and
      in `totals` since UI-0 — so regenerate it once and say so in the commit,
      rather than leaving a golden file that disagrees. Regenerating makes it
      the Node port's own output rather than Python's, which is the trade this
      item is for taking. `S` · depends: —
      Done 2026-11-01: regenerated, with the five gradebook fixtures, which
      were red on an assessment's `component` (the grading scheme). Every
      difference was listed first: all of them were added fields, plus the
      rewritten `placement` sentence. `npm run golden` is 23/23.
- [ ] **REC-4** Multi-term comparison — the same concept, the same assessment,
      two offerings, what moved. `L` · depends: REC-5, REC-6
- [ ] **REC-5** Read path into `archive/<TERM>/` so a retired term is
      comparable without being unarchived. `M` · depends: —
- [ ] **REC-6** Record versioning, so two offerings written a year apart can be
      compared without one of them being wrong. `M` · depends: —
- [ ] **REC-7** Decide whether Postgres becomes the backing store or stays an
      export target. Today it is an optional route in `src/store/postgres.ts`
      and the answer is implied rather than taken. `decision` · blocks: INT-8

## E1 · Interface: two modes — [§1](FUTURE.md#1-interface-two-modes-not-one-column)

> **Rank 4.** The biggest item here and the one most likely to decide whether
> anyone else uses this. The first three tasks are worth doing even if course
> mode never happens. The concept these are cut from:
> [`COURSE-MODE.md`](plugins/dsh-professor-pane/COURSE-MODE.md), which answers
> UI-5 by argument (reuse the widget documents) and adds one task the list
> below does not have — the Gaps overlay, worth building in the 300px column
> before any of this.

- [x] **UI-0** Gaps as an overlay on Week by week, in the column as it is:
      `weeks[].gaps` computed in `ainar-node/src/outline.ts`, the Checklist's
      four questions drawn as the colour of each week rather than as a page of
      their own. Useful before course mode exists, and the step that proves
      whether the merge makes a week legible. `M` · depends: —
      Landed with `sections.gaps` as the one opt-*in* section flag, so the
      public page draws none of it; the Checklist's Slides column now reads the
      same field instead of answering the question twice. `test/outline.test.ts`
      is new, and the two halves — the page draws none, a view that asks gets
      them — are pinned in `page.test.ts` and `widgets.test.ts`.
- [x] **UI-1** Spec the context packet: for every pane button, what the press
      should carry — run, view, sub-view, selected record. This is a table, not
      code, and it is the task the rest depends on. `S` · depends: —
      Done 2026-11-01:
      [`CONTEXT-PACKET.md`](plugins/dsh-professor-pane/CONTEXT-PACKET.md).
      There are 55 controls that reach the session, one row each. The presses
      that start work through a route are listed in eleven families; they need
      no packet. The packet
      is `{ prompt, context }`. Always present: `run`, `place` (the place
      `placeNow()` already builds, in `shared/route.js`'s words), `layer`,
      `names` and `intent`. Per control: `subject`, `related`, `gap`, `step`
      and `seen`. Gaps found: no press carries the place, which today reaches
      only the URL. Records on screen are sent by title (concepts), by first
      of several (a week's modules), or not at all (the Grade window's
      question, Upload's assessment). The week's asks are written three times
      and have already drifted: the widget's Prepare has no module, and the
      dates prompt names a directory nobody searches. Seven open questions,
      the first being where UI-3 reads the packet.
- [ ] **UI-2** Widen the pane→session envelope to the packet in
      [`CONTEXT-PACKET.md`](plugins/dsh-professor-pane/CONTEXT-PACKET.md).
      Today `sendFollowUpMessage` in `plugins/dsh-professor-pane/server/page.js`
      (and the served pages' `data-ask`) posts `{source, kind:'ask', prompt}`,
      one string, and `ask` in `client/main.js` queues it as the turn. Add a
      `context` object beside the prompt and carry it through to `ask`. `M` ·
      depends: UI-1
- [ ] **UI-3** Turn the packet into the turn's opening context on the harness
      side, so a press stops producing a prompt the agent must interpret from
      nothing. `M` · depends: UI-2
- [ ] **UI-4** Verify the persona's "do not open with two sweeps when the turn
      carries a specific request" rule actually fires on a pane press. It is
      written in `agent.cordis.yml` and may never have been exercised. `S` ·
      depends: UI-3
- [ ] **UI-5** Decide whether course mode reuses the widget documents or needs
      a second renderer. A spike against one view, not a discussion.
      `decision` · depends: —
- [ ] **UI-6** Layout state — `chat` or `course` — persisted per workspace.
      First UI state in this project that outlives a session. `M` · depends:
      UI-5
- [ ] **UI-7** Course mode: outline, students and progress as the full-width
      page. `L` · depends: UI-6
- [ ] **UI-8** Chat as a button opening over the course, the way `MaterialModal`
      opens a deck over the harness. `M` · depends: UI-7
- [ ] **UI-9** Addressable views, so switching mode keeps your place. `M` ·
      depends: UI-7
- [ ] **UI-10** Second pass on `lib/client.js` — 4,171 lines before a second
      layout lands on it. Not a rewrite; a read and a list. `S` · depends: UI-5

## E13 · Privacy on screen — [§13](FUTURE.md#13-privacy-under-observation)

> **Rank 5, but ships inside E1.** Separated here only so it is visible; as a
> follow-up change nobody does it.

- [ ] **PRI-1** Presentation toggle that pseudonymizes every view that names a
      student. `M` · depends: UI-7
- [ ] **PRI-2** Default toward it when the window is large or the session is
      new. `S` · depends: PRI-1
- [ ] **PRI-3** Audit which outputs carry real names today — dashboards, reports,
      LMS exports — and check the list against what the toggle covers. `S` ·
      depends: —

## E6 · Grading and calibration — [§6](FUTURE.md#6-grading-calibration-and-the-line-that-does-not-move)

> **Rank 6.** GRD-1 needs no new data and answers the question a professor asks
> before trusting any of this.

- [ ] **GRD-1** Agreement report over already-approved evaluations: per
      criterion, how did the suggestion compare to the decision, with the
      disagreements listed rather than averaged. `M` · depends: —
- [ ] **GRD-2** Confidence calibration — does a confidence of 0.8 mean eight in
      ten? Until this exists the number is decoration. `M` · depends: GRD-1
- [x] **GRD-3** Test the invariant directly: no path in any interface can
      approve an evaluation or push a grade. Cheap, and it is the constraint
      everything else is checked against. `S` · depends: —
      Done 2026-11-01: one test per road, in
      `ainar-node/test/invariant.test.ts` and
      `plugins/dsh-professor-pane/test/invariant.test.mjs`. What holds today:
      the MCP tools are the sixteen readers, pinned by name, and calling every
      one changes no file in the workspace (`approve` is refused by the
      server); `defence grade --from` writes the model's JSON as `suggested`
      and leaves a decided criterion alone; the validator refuses an approved
      evaluation with no decision, `decided_by` or `decided_at`; `lms push
      --target canvas-api` posts nothing without `--confirm`; the callers that
      hand evaluations to `writeRecords` are pinned (`grade decide`, `defence
      mark`, `defence grade`, the grade-sheet sync). In the pane: no job kind
      decides or sends (`startKind` refuses `SEND_KINDS` and anything not in
      `KINDS`, and every kind runs `scans` or `defence batch`); `scan_pile`
      runs a scans step and nothing else; `/api/record` edits no evaluation
      and no `approval` or `status`; only `routes/grade.js` and
      `routes/defence.js` spawn a deciding command, POST only; every Canvas
      send is behind the body's `confirm: true`. Two holes were found. The
      pane's is closed (2026-11-01): `/api/grade/*` writes,
      `/api/defence/mark`, `/api/canvas/marks`, `/api/canvas/resolve`,
      `/api/roads`, `/api/syncs/action`, `/api/reports/make|send`, and (found
      with GRD-6) `/api/grade/curve` and `/api/grade/integrity` now ask
      `notFromThePane` before reading the body, the page presses them through
      `pressWork` with the per-start token, and a test sends each one a
      curl-shaped, a cross-site and a stale-token POST. (`/api/jobs/token`
      already refused curl; a local process that forges the browser's headers
      is beyond any loopback check, and the comment in the test says so.)
      The CLI's is GRD-6.
- [x] **GRD-6** The CLI tells the professor's word from the assistant's. GRD-3
      found that `grade decide`, `defence mark --criterion`, `lms push
      --confirm` and `sync run --confirm` were held by the skills' words alone,
      and that a file write could set `status: approved` with a stamp of its
      own. `M` · depends: GRD-3
      Options weighed, 2026-11-01: (a) a terminal check alone — fails, DSH
      runs its shell in a pseudo-terminal; (b) refuse when an assistant
      shell's mark is set (`DSH_SHELL` on every DSH command, `CLAUDECODE`,
      `AI_AGENT`, …) — cheap, but a mark can be unset; (c) the harness signs
      what it spawns with a key only it holds — unforgeable without the key,
      and needs the pane for every non-terminal decision; (d) a typed
      confirmation — breaks the pane's spawns and scripts; (e) a seal on each
      decision — the CLI would need a key the assistant can read too.
      Done 2026-11-01 as (b)+(c), in `ainar-node/src/press.ts`: a deciding
      command runs from a terminal with no assistant mark, or with a press
      the harness signed (Ed25519, key in memory, public half under
      `~/.ainar/press/`, bound to argv, stdin hash and five minutes; a sync's
      press covers the command it hands its work to). Guarded: `grade
      decide`, `defence mark --criterion`, `curve`, `integrity open|decide`,
      `lms push|send-reports --confirm`, `sync run --confirm`, `decisions
      adopt`. Whether a student defended (`defence mark --outcome`) stays a
      fact the assistant may note on the professor's word. For the file
      write, a ledger instead of a seal: each decision a command writes is
      noted in `~/.ainar/decisions/<COURSE>.jsonl`, and `ainar decisions audit
      RUN` names any decided evaluation the ledger does not know (`adopt`
      notes what is decided now, once per machine). Under DSH's sandbox the
      assistant can write neither `~/.ainar/press` nor the ledger without the
      professor approving that write; elsewhere, getting past it is a
      deliberate act — unsetting a mark and faking a terminal, or planting a
      key — and the module says so. Tests: `test/press.test.ts`, and the
      invariant test runs each guarded command from DSH's, Claude Code's and
      an unmarked shell. Left: nothing runs `decisions audit` on its own yet —
      the inbox or the Grade view could show its count.
- [ ] **GRD-4** Second-grader mode. `L` · depends: GRD-1
- [ ] **GRD-5** Comparison against last year's distribution. `M` · depends:
      REC-4

## E8 · Evaluating the assistant — [§8](FUTURE.md#8-evaluating-the-assistant-not-just-the-read-layer)

> **Rank 7.** EVA-1 is a few hours of work whose payoff arrives in six months.
> That is exactly why it should be done now rather than when the payoff is
> wanted.
>
> **Re-ranked 2026-12-18: rank 1.** The one trial where AI feedback clearly
> helped (Michigan, CHI 2026) ran on exactly this shape: the TA adopts, edits
> or discards each draft. It reported agreement with the AI's judgements as
> its metric. EVA-1 and EVA-2 are that metric for this harness, and E42 needs
> them. See [RESEARCH-2026-12](docs/RESEARCH-2026-12.md).

- [x] **EVA-1** Record the outcome at the moment the professor accepts: accepted
      unchanged, accepted edited, rejected (the draft deleted) — with the
      draft's provenance beside it. `M` ·
      depends: PRV-3
      Done 2026-12-18, but derived rather than recorded: there is no moment of
      acceptance, because the professor changes a word, often by hand
      (approval.ts). `ainar-node/src/acceptance.ts`. An evaluation answers for
      itself: the decided score against the suggested one, counted back to the
      first decision. Every other draft is noted by the pane's long-lived
      process the first time it parses it (`openCourseStore` with
      `observeDrafts`), as a digest in `~/.ainar/drafts/<COURSE>.jsonl`,
      keyed by id and `provenance.created_at`. Later, the record is
      `unchanged` or `edited` against that first sighting, or `rejected` when
      its id is gone. One accepted before the pane ever showed it is
      `accepted`, with edits unknown, and is never counted as unchanged. The CLI
      never writes the ledger, because from a sandboxed session that write
      would stop for an approval.
- [x] **EVA-2** `ainar acceptance` — the rate per skill over a term. `S` ·
      depends: EVA-1
      Done 2026-12-18: `ainar acceptance RUN`, per skill and collection.
      **What the first run of CSS-4007 showed:** all 2,636 decided suggestions
      were taken with Accept all, and not one was edited. That says the
      professor did not object, not that they agreed. So bulk accepts are
      counted in `unchanged_in_bulk` and kept out of the rate, and CSS-4007
      has no rate yet. Two follow-ups: EVA-7, and the `produced_by` spellings
      (`grade-batch-skill`, `/grade-batch`, `claude-code (grade-scans, …)`),
      which split one skill into several rows. PRV-2's `/<skill>` form applies
      only from 2026-11 on.
- [x] **EVA-7** A spot check before Accept all: the Grade view draws a small
      random sample of the suggestions (seeded and recorded, as SMP-1 is), and
      asks the professor to look at those one by one before the rest are taken
      in bulk. Those few give the rate that Accept all cannot, and they are
      the cheapest honest measure of the grader there is. `M` · depends: EVA-2
      Done 2026-12-22. Decided that day: the suggestion is **hidden** until the
      professor has marked, and the check **can be skipped, on record**.
      - `ainar-node/src/spot-check.ts`. The first Accept all draws ten answers
        across the assessment (one in four of a small pool). The seed, the pool
        and the picks are in `spot-check.yaml` beside `groups.yaml`. A draw is
        never re-rolled; answers suggested later get a small draw of their own.
      - The gate is in `decideGrades`, so the CLI holds it too. The page is
        never sent a waiting answer's suggestion (`blinded`).
      - Those marks are `decided_via: sample`. `ainar acceptance` gives them as
        `spot_checked`, `spot_agreed` and `spot_rate`, and reads the first
        mark even if it was changed after the reveal.
      - A group's Accept and a bulk re-mark no longer count as looked at one by
        one, and a list of several marks is never recorded as `one`.
      - Not covered: a group's Accept is not gated before a draw, so an exam
        accepted group by group gets no check. EXM-3 (the range, the
        boundaries, the bulk-accepted groups) is still open.
- [ ] **EVA-3** Golden fixtures for the drafting skills, on the model of the
      validator's 98 mutations. Speculative: it is not obvious what a correct
      draft even is. `L` · depends: EVA-2
- [ ] **EVA-4** Run a term without touching it, then read it. Not a task — a
      deliberate wait, written down so it is not mistaken for neglect. `—` ·
      depends: EVA-2
- [ ] **EVA-5** Read the transcripts behind the number. Each month, sample
      five sessions per drafting skill and read them end to end, noting where
      the skill went wrong and the acceptance rate did not show it. A short
      note in `docs/`, not a dashboard. `S` per month · depends: EVA-2
- [ ] **EVA-6** Harness regressions, not model ones. Add scripted tests for
      what breaks long sessions: resuming a queued job after the harness
      restarts, a draft surviving an interrupted turn, an approval refused
      halfway, and a fresh session picking up a half-finished batch. These sit
      beside the store-mirror and page tests. `M` · depends: —

## E5 · Teaching material — [§5](FUTURE.md#5-teaching-material-the-professors-own-template)

> **Rank 8.** The salvage is a known list against a known target, so it is the
> lowest-risk work here. Templates are not.

- [ ] **MAT-1** Salvage the five checks the renderer lacks: alt text, flat
      sibling figure path, unused figure, missing required visual, emphasis
      inside a list. `M` · depends: —
- [ ] **MAT-2** Salvage the thirty teaching beats. `M` · depends: —
- [ ] **MAT-3** Salvage the seven craft references. `S` · depends: —
- [ ] **MAT-4** Confirm the excluded list stayed excluded — no
      `plan.yaml`-as-contract, no `source.ts`, and not the old `toPdf` that
      ignores the exit code. `S` · depends: MAT-1
- [ ] **MAT-5** Render through a template the professor brings from their
      faculty. `L` · depends: MAT-4
- [ ] **MAT-6** Smoke test against two or three real faculty templates, because
      one template proves nothing about the next. `M` · depends: MAT-5

## E11 · Install and CI — [§11](FUTURE.md#11-installation-the-professor-is-not-a-developer)

> **Rank 9 — but INS-1 is rank 1.** CI is not a phase; it is the thing that
> makes every other result mean something. There is no `.github/` today.

- [x] **INS-1** CI on Linux and Windows running `npm test` in both packages.
      Every green result so far is one machine. `M` · depends: —
      Done 2026-11-01: `.github/workflows/test.yml` runs all three suites
      (ainar-node, root, pane) on ubuntu-latest and windows-latest, Node 22.x;
      first green run 41289451347 (903 / 111 / 63 on both). Linux showed a hang
      Windows never did: a recursive `fs.watch` keeps a test file's process
      alive, so `YamlCourseStore` gained `close()` and every `npm test` passes
      `--test-force-exit`. Still to do: INS-2 (golden and validator checks),
      INS-3 (an install without `--legacy-peer-deps`), INS-4 (one install, not two).
- [x] **INS-2** `npm run check` green, including the golden half. `S` ·
      depends: REC-2, REC-3, INS-1
      Done 2026-11-01: green here (golden 23/23, validator 99/99 mutations), and
      `golden` and `validator` are steps of their own in the CI workflow, on
      both systems.
- [ ] **INS-3** Install without `--legacy-peer-deps`. The flag is not optional
      today: without it npm spends eight-plus minutes and a gigabyte and does
      not converge. Probably means pinning or vendoring the peer graph. `L` ·
      depends: INS-1
- [ ] **INS-4** Remove the manual second `npm install`. `M` · depends: INS-3
- [ ] **INS-5** Rename `bin/sample`, a leftover from what this repository
      started as. Touches the README, `deploy/`, and muscle memory. `S` ·
      depends: —
- [ ] **INS-6** An install a professor can follow without reading a paragraph
      about npm's peer resolver. `M` · depends: INS-4

## E2 · Integrations — [§2](FUTURE.md#2-integrations-one-shape-applied-outward)

> **Rank 10.** Deliberately low. Each of these is real work justified by a real
> user, and none of it is justified by a hypothetical one — except INT-1, which
> is cheap and stops the shape being rediscovered.

- [ ] **INT-1** Write the contract down: `plan` is read-only and free, `diff` is
      three-way against a recorded ledger, `push` needs `--confirm` and never
      runs from an agent turn, drift is reported and left alone. `S` ·
      depends: —
- [ ] **INT-2** Lift the ledger and drift machinery out of `src/lms/ledger.ts`
      into something a second integration can use. `M` · depends: INT-1 ·
      done together with MOD-2 (E33), the adapter interface it belongs to
- [ ] **INT-3** Decide what a meeting is to a calendar consumer — one event per
      meeting, per week, or per deadline. `decision` · depends: —
- [ ] **INT-4** Calendar feed: the term plan already holds real dates and
      nothing reads them. Small enough that the contract is what gets tested.
      `M` · depends: INT-2, INT-3
- [ ] **INT-5** Credentials audit in one place — what this run is wired to and
      what it is not. The pane's Integrations tab already shows part of it. `S`
      · depends: —
- [ ] **INT-6** Canvas live write-back behind `--confirm`, drift reported. `L` ·
      depends: INT-2
- [ ] **INT-7** Moodle equivalent. `L` · depends: INT-6
- [ ] **INT-8** GitHub Classroom against `workspace/homework/<slug>/`, with a
      roster join that cannot leak names. `M` · depends: INT-2
- [ ] **INT-9** Supabase/Postgres mirror as a supported route. The first place
      student data lives off the machine, so it waits on a decision rather than
      on work. `L` · depends: REC-7, STU-1

## E12 · Language and institutional fit — [§12](FUTURE.md#12-language-and-institutional-fit)

> **Rank 11.** The two audits are cheap and are worth doing early even if
> nothing follows them, because the answer is probably "in more places than
> expected" and that changes the estimate.

- [x] **LNG-1** Audit where a language is assumed — skills, templates, deck
      grammars, the persona. Done 2026-10-15 (read-only). 14 places, almost all
      hard-wired. The pane's English UI (about 25k lines, no i18n layer) is the
      largest. Others that matter:
      - the persona has no rule for what language to reply in;
      - `<html lang="en">` is hard-coded on the course page, the dashboard and
        the student screen;
      - deck text-fit is tuned for Latin letters, so Cyrillic overflow is
        under-estimated (`slides/deck.ts`);
      - Russian and Kazakh word lists are hard-wired in `roster`, `paper-import`,
        `scans`, `recordings`, `lms/command`, `grading-policy`, `scan-read` and
        `defence`. They work for en/ru/kk and silently fail for any fourth
        language.

      `vendor/datalayer/preferences/defaults.yaml` `language.default` is the
      only language key, and only the pane reads it.
      Row-level audit: `C:\Users\Ardak Shalkar\AppData\Roaming\Claude\side-session-notes\local_489dbda1-e970-4b6a-b7d0-53646899f573\lng-1-2-audit.md` (52 rows: language 14, timezone 9, grading 13,
      institution 9, credits/term 7). LNG-1's rows are L1-L14; MOD-1 closed none
      of them (L2 only gained a neutral `locale.timezone` sibling; UI i18n L7 is LNG-3).
- [x] **LNG-2** Audit where a grading scale, credit system or marking convention
      is assumed. Done 2026-10-15 (read-only). It found 37 places: 9 timezone, 13
      grading, 9 institution, 7 credits/term. There are no letter grades, GPA or
      pass marks anywhere, so a "scale" would be new work rather than a refactor.
      The hard-wired ones that cost most:
      - `records-write.ts:101,111`: falls back to `Asia/Almaty`, and to +05:00
        when `Intl` fails;
      - `PRESETS` and the type-to-block `WORK` routing (`grading-policy.ts`);
      - final detection by title words, in English and Russian
        (`grading-policy.ts:180`);
      - exactly two periods, split at the first midterm (`boundaryOf`);
      - plan-term seeds 30/30/40 midterm shells and writes a "Narxoz policy"
        note into the record;
      - the `narxoz.instructure.com` hint (`lms/canvas-api.ts:192`);
      - course ids and term ids fixed to `XXX-0000` and
        `YYYY-FALL|SPRING|SUMMER|WINTER`;
      - "6 credits" with no credit system;
      - a 15-week term offered as the default.

      The "professor" preference layer is read from four different paths, and
      the run layer's documented path is not the one the code reads
      (`server/preferences.js:148`).
      Same audit (timezone 9, grading 13, institution 9, credits/term 7). MOD-1
      has closed T1, T2, T5, T6, G1, G3, G6, G7 and G4 partly (the boundary rule,
      not the two-period shape). Open: T3, T4, T7-T9, G2, G5, G8-G13, I1-I9, C1-C7.
- [x] **LNG-6** Date arithmetic in UTC. `grading-policy.ts:194`, `bundle.ts:292`,
      `outline.ts:44` and `validate.ts:1004` compare dates in UTC rather than in
      the run's timezone, so a date can land in the wrong week or period by up
      to a day at a term boundary. This is a correctness bug, not a
      configuration gap, and can be fixed before MOD-1. `S` · depends: —
      Done 2026-11-01. Two bugs, not one. The term's midpoint (the grading
      halves) was built from UTC midnights; and every reader took a stamp's day
      off its text, which is the day in whatever offset it was written in —
      `2026-09-07T20:00:00Z` is the 8th in Almaty. Date-only arithmetic between
      two plain dates was always right and is unchanged. New `src/dates.ts`
      holds `localDate`, `startOfDay` and the zone offset (moved from
      `records-write.ts`, which re-exports it). Fixed in grading-policy, the
      outline's weeks, the context's active assessments, validate's run window
      and teaching week, the inbox's status and readiness, the exam paper's
      printed due date, the syllabus table and the impact note; `validate`'s
      opens-after-due now compares instants, not text. `test/dates.test.ts`.
      Left: the Canvas assignment listing (`lms/command.ts`, Canvas's own
      data), `slides/context.ts` `moduleOnDate` (its model has no timezone),
      and the pane's `today.js`, which should read the inbox's `status` rather
      than slice `due_at` itself.
- [ ] **LNG-3** Workspace-level locale and scale configuration. `M` · depends:
      LNG-1, LNG-2 · the code side is spelled out in MOD-1 (E33)
- [ ] **LNG-4** Material generation honours it without being asked each time.
      `M` · depends: LNG-3
- [ ] **LNG-5** Produce the example course's materials in Russian and in Kazakh
      as the test. `M` · depends: LNG-4

## E10 · Deployment — [§10](FUTURE.md#10-deployment-more-than-one-professor)

> **Rank 12.** Waits for a second professor who actually wants an account.
> DEP-1 is worth doing before that, because the writing-down is the deliverable.

- [ ] **DEP-1** Stand it up for two accounts on one machine and write down what
      broke. `M` · depends: —
- [ ] **DEP-2** Fix what DEP-1 finds. Unsizable until it exists. `?` ·
      depends: DEP-1
- [ ] **DEP-3** Document the identity-provider contract the institution has to
      satisfy, since that half is theirs. `S` · depends: DEP-1
- [ ] **DEP-4** Exercise the trust fence against a second user's workspace —
      the failure mode must be a refused login, not another person's gradebook.
      `M` · depends: DEP-1

## E7 · Students — [§7](FUTURE.md#7-students-the-axis-that-is-empty-on-purpose)

> **Rank: unranked, and first.** Not because it is urgent but because it is a
> decision, it costs an hour, and it gates two other epics. Leaving it open is
> itself a choice, just not a recorded one.

- [x] **STU-1** Decided 2026-12-30: yes, their own record and a built-in
      assistant on it (E49). The evidence below still sets the order.
      Was: write the one-page position: student-facing or not. If yes,
      read-only first, and what the professor controls. `decision` · blocks:
      INT-9, PRI scope, and how much E2 is worth.
      *Evidence, 2026-12-18:* the largest university trial so far (Liu et al.,
      Maryland, 2,379 students) gave sections a course-integrated tutor. Final
      grades fell by 0.37 SD and LMS participation by 0.90 SD, and the losses
      were worse for first-generation students. If the answer is "yes", it
      should be "yes, to *seeing* their own record" (E16, E21, E38's
      own-past view), not "yes, to a tutor".
      See [RESEARCH-2026-12](docs/RESEARCH-2026-12.md).
- [ ] **STU-2** Read-only student view spec. `M` · depends: STU-1
- [ ] **STU-3** Consent and data-boundary note — the boundary does not have to
      exist today because nothing leaves the machine, and that stops being true
      the moment this does. `M` · depends: STU-1
- [x] **STU-4** The course as one file for a student's own assistant. Asked for
      and built 2026-12-29: `ainar page` writes `study.md` beside the page and
      links to it (`ainar-node/src/study.ts`). It is built from the page's own
      payload and cleared materials, so it needed no answer to STU-1. PDFs and
      decks held back from the page are not in it. `S` · depends: —
- [ ] **STU-5** The personal one: a student's own accepted marks and feedback,
      what they have shown they know and what to revise next, reviewed by the
      professor and sent to that student alone. No name or student id inside,
      and it says that uploading it shares the results with the company that
      runs their assistant. `M` · depends: STU-1, STU-3, FBK-1, FBK-2
- [ ] **STU-6** A live connection, so the student's assistant asks the course
      directly. Needs student sign-in, a server that stays on, and access rules
      the staff-only MCP server does not have. Only if students ask. `L` ·
      depends: STU-5

## E14 · Quizzes can be multi-variant — no `FUTURE.md` section yet

> **Rank: unranked, and deliberately outside the order below.** Written down
> because this gap sits between two halves that each already look as though they
> handle it, which is how a gap survives a review.
>
> The record already has the question family: `ItemModel` carries
> `scenario_variables`, `difficulty_features` and `allowed_item_types`, every
> `AssessmentItem` can name an `item_model_id`, and
> [`workspace/courses/CSS-4008/item-models/`](workspace/courses/CSS-4008/item-models/)
> has a worked one. The prose skills already have a variant policy —
> `design-exam` §5 specifies families and variants, `make-exam` §6 forbids
> generating them by paraphrase, and its `references/quality-checks.md` lists
> what makes two of them equivalent.
>
> Everything *between* those two halves is missing. Nothing instantiates a model
> into items — `scenario_variables` is stored, exported, written to SQL and read
> by no code. Nothing in the model says which variant a student sat.
> `bin/exam-paper.ts` prints exactly one paper per assessment, and
> `ainar score-items` compares a response to exactly one key. So a professor can
> today *describe* a four-variant quiz in the record and still print one paper
> from it.

- [ ] **VAR-1** Decide what a variant IS in the record: a sibling assessment, a
      `variant` field on `AssessmentItem`, or a grouping over the existing
      `item_model_id`. Everything below changes shape with the answer, and
      guessing it is how a schema acquires two ways to say the same thing.
      `decision` · blocks: VAR-2 … VAR-6
- [ ] **VAR-2** Instantiate an `ItemModel` into items: bind the scenario
      variables, apply one `difficulty_features` profile, emit numbered items as
      records marked `approval: draft`, through the same schema and writer
      (`writeRecords`) every other generator uses. `M` · depends: VAR-1
- [ ] **VAR-3** Variant identity on the paper and on the submission, so a script
      can be marked against the key it was actually sat under. Without this the
      rest of the epic is a way to print papers nobody can grade. `M` ·
      depends: VAR-1
- [x] **VAR-4** `exam-paper.ts --variants N` — N student papers per assessment,
      each carrying its variant where a marker will look for it, and still
      carrying no key. `S` · depends: VAR-3
      *Done 2026-10-04 as `ainar paper render` (and `exam-paper.ts`), on
      `import-paper`'s convention rather than a count: one paper per
      `extensions.variant` found on the items, shared items on every paper,
      `Variant X` leading the header, `--variant V` for one. Rendered in process
      — the spawned renderer needed a pipe a DSH sandbox refuses. The pane's
      chip opens every version in one overlay, tabs or side by side.*
- [ ] **VAR-5** `score-items` against a per-variant key, including the
      misconception tally, which is only meaningful per variant. `M` ·
      depends: VAR-3
- [ ] **VAR-6** An equivalence report rather than a promise: per variant, the
      concepts, cognitive levels, marks and item types it covers, with the
      differences listed rather than averaged. `make-exam` asks a person to
      assert equivalence; most of what it asks is computable from the record.
      `M` · depends: VAR-2
- [ ] **VAR-7** Feed `bin/export-exam-lms.ts` from the record. It requires
      `correctOptions` on every choice question and `exam-paper.ts` strips the
      key on purpose, so nothing in this repository produces JSON it will accept
      — the only files with that field are its own tests. Either a keyed export
      that is explicitly not the student paper, or say in the README that the
      exporter is fed by hand. `S` · depends: —

## E15 · The to-do list: what each thing is owed, and what is done — no `FUTURE.md` section yet

> **Rank: unranked.** Asked for on 2026-09-30. The system works out what to do,
> checks what has been done, and the professor sees both in the UI.
>
> Every piece of work in a course has a lifecycle. An assignment goes: drafted →
> accepted → published (course page, Telegram, Canvas) → deadline passes →
> submissions in → graded (every evaluation decided) → grades synced to the LMS
> → feedback returned. Today each of those facts is recorded somewhere — the
> `approval` word, the publication ledger (`Publication` in
> `ainar-node/src/lms/ledger.ts`), the deadline on the assessment, the
> evaluations' `status` beside `professor_decision`, the LMS ledger for a grade
> push — but nothing reads them in a row. So "did I post homework 3 to Telegram,
> and has it been graded?" means reading five places.
>
> **The design choice that matters: ticks are computed, not typed.** A list the
> professor ticks by hand is one more place to be wrong. A list computed from the
> record cannot drift from it: "published to Telegram" is ticked because the
> ledger has the post, with its date. Only the few steps nothing can see
> ("announced in lecture") get a hand tick, stored as the professor's own fact
> with a date.
>
> **The line holds.** The list may say "graded: 12 of 30 decided" and point at
> `/grade-batch`. It never ticks "graded" itself, because accepting is the
> professor's edit. Push steps (Canvas, Telegram) show the command and are never
> run from the list.
>
> **Nearest kin:** REC-1. `readiness` already answers "what to build next" for
> the course's *structure* (outcomes, concepts, weeks, materials), and its
> vocabulary (`importance`, `timing: due_now | soon | overdue`, `next` skill) is
> what this should speak. Its `reminders` array is empty in every fixture and may
> be where some of this goes. The grade-sync step connects to grading by the
> professor (history, and sync behind `--confirm`).

- [ ] **TODO-1** Write the lifecycles down as a table: for each kind of item
      (assessment, a week's material, an announcement, the run itself), its
      steps; which steps apply given the run's wiring (no Telegram channel means
      no Telegram step); and the evidence that ticks each one. A table, not
      code, and the rest depends on it. `S` · depends: —
- [ ] **TODO-2** `ainar todo <run>`: for each item, every step as `done` /
      `due` / `overdue` / `blocked` / `n/a`, each `done` with its evidence (which
      ledger entry, which record, when). Read-only and deterministic, with no
      model turn. `M` · depends: TODO-1, and share vocabulary with REC-1
- [ ] **TODO-3** Done, then changed: a step reopens when what it recorded has
      moved on, for example an assignment posted to Telegram whose deadline was
      edited afterwards. `publish update` and `src/freshness.ts` already compare
      against the ledger; reuse them. `M` · depends: TODO-2
- [ ] **TODO-4** Hand ticks for steps nothing can see: a record the professor
      writes (what, when, an optional note), with no drafted half. `S` ·
      depends: TODO-1
- [ ] **TODO-5** The pane view: the list per run, grouped by item or by date,
      each open step carrying the button that moves it forward (the skill or
      command). A press should carry the item, which is UI-1's context packet.
      `M` · depends: TODO-2, UI-1
- [ ] **TODO-6** A `todo` MCP tool, and `/action-inbox` reads it instead of
      working the same answer out again. `S` · depends: TODO-2
- [ ] **TODO-7** Items that should exist and don't ("the plan says an
      assignment every fortnight; weeks 9–10 have none"). That belongs to
      `readiness`. Decide whether it goes into REC-1 or into this list, and
      don't build it in both. `decision` · depends: —

> **Added 2026-09-30: something that already happened, postponing, and
> cancelling.** A quiz is often held on paper in class, or a homework is
> collected outside the system, and none of it leaves a trace the list can see.
> Without that trace the list would nag about a quiz that was sat last Tuesday.
> This applies to every kind of item (quiz, homework, lab, midterm), not only
> quizzes. Two buttons belong on every open item as well: **Postpone** and
> **Cancel**.
>
> What is in the record today: `Assessment` has `opens_at` and `due_at` and no
> state at all, so it cannot say "held on 24 Sep" or "cancelled".
> `ActionItem` (`ainar-node/src/model/harness.ts`) has `pending | in_progress |
> done | dismissed` and no postponed. Its default `available_actions` still
> offers `approve`, which predates approval-is-a-field and should go.
>
> A postpone or a cancel is not a small edit, because of what hangs off it.
> Postponing moves `due_at`, and anything already published with the old date
> is now wrong. That is TODO-3's job, and the list should say "re-announce on
> Telegram" rather than stay quiet. Cancelling an assessment that carries weight
> breaks the grading policy's sum, so the button has to ask where the weight
> goes (spread over the rest, onto one other assessment, or excused), and the
> validator has to agree afterwards. Both are the professor's own decisions, so
> they are professor-authored with no draft stage. Both stay on the record as
> history, with the old date or the old state, when, and an optional reason,
> the way grade changes are kept.

- [ ] **TODO-8** A held state on an assessment: `held_at`, how it was held
      (`in_class | paper | outside_system | lms`), and an optional note. Once
      set, the steps up to "sat" read as done, and the list moves on to "collect
      or scan submissions" (`/grade-scans`) and "grade". `S` · depends: TODO-1
- [ ] **TODO-9** A **Mark as already held** control on each quiz or assessment
      row in the pane: pick the date, pick how, save. It is the professor's own
      fact, so the pane may write it, like LMS ids. `S` · depends: TODO-8,
      TODO-5
- [ ] **TODO-10** **Postpone**: a new date (and optionally a reason), with the
      old one kept in history. The list then shows every publication the move
      made stale (page, Telegram, Canvas), each with its re-publish command, and
      never re-sends anything itself. `M` · depends: TODO-3, TODO-5
- [ ] **TODO-11** **Cancel**: a `cancelled` state with a date and a reason. For
      an assessment with weight, a choice of where the weight goes, checked by
      the validator. Its remaining steps turn to `n/a`, and the steps already
      published turn into "announce the cancellation". `M` · depends: TODO-8,
      TODO-5
- [ ] **TODO-12** Bring `ActionItem` in line: add `postponed` (with a new
      `due_at`) and `cancelled`, and drop `approve` from
      `available_actions`. Or retire the record in favour of TODO-2's computed
      list. Decide this first, because having both is two lists. `decision` ·
      depends: TODO-1

## E16 · A task list for each student, drawn on the concept graph — no `FUTURE.md` section yet

> **Rank: unranked. The professor's half can start now; the student's half is
> gated on STU-1.** Asked for on 2026-09-30. Each student has a list of what
> they still have to do, shown as a graph. The professor can view it and add to
> it, and the student gets a path through the course that is their own.
>
> E15 asks what the *course* still owes. This asks what one *student* still
> owes, and what would help them.
>
> **Most of the record already exists.** `StudentConceptState` holds each
> student's state per concept (`not_observed` … `needs_review`) with its
> evidence. The concept graph has its prerequisite edges. `StudentSignal` holds
> what `/find-gaps` noticed. `Intervention` (in `ainar-node/src/model/learning.ts`)
> is already a per-student task in all but name: `student_id`, `type`,
> `description`, `proposed_by`, `approved_by`, and a status running `proposed →
> approved → scheduled → completed | cancelled`. Only
> `workspace/courses/CSS-4008/samples/interventions.yaml` writes one, and no
> view draws them.
>
> **The graph is the course's concept graph, coloured for one student.** Each
> node is coloured by that student's state. The student's tasks hang off the
> node they serve: the course's own assessments, plus the extras made for this
> student. The frontier is the concepts whose prerequisites are demonstrated
> and that the student hasn't demonstrated yet. That is "what to do next",
> computed from the graph. A task on a concept whose prerequisite is
> `needs_review` is drawn as blocked, and the prerequisite is drawn as the
> thing to do first. `/student-dashboard` already draws capability levels and
> the prerequisites under each gap, so this extends it rather than starting
> over.
>
> **Who writes what.** When the professor adds an item, it is their own record
> and has no draft stage. When the system proposes an item (from a signal, a
> low score, or a stalled frontier), it is a draft: `approval: draft`, carrying
> the evidence it cites. It reaches a student only after the professor accepts
> it. Personalising what a student is told to do is a judgement about that
> student, so it sits on the same side of the line as a grade.
>
> **Privacy.** The records key on the pseudonym and never on a name. Views that
> name a student follow `/student-report`'s rule and are written outside the
> repository. PRI-1's presentation toggle has to cover this view.

- [ ] **STP-1** Decide whether a student's task *is* an `Intervention`, perhaps
      with `concept_ids` and a due date added, or a new collection. It probably
      is one: a second record for "something this student should do" is how the
      schema ends up saying it twice. `decision` · blocks: STP-2 … STP-6
- [ ] **STP-2** `ainar student-path <run> <student>`: the concept graph with this
      student's states, the frontier, blocked tasks, and every task on its node.
      Read-only and deterministic. `M` · depends: STP-1
- [ ] **STP-3** The graph view in the pane: open it from a student's row, see
      the coloured graph and the list beside it, and add a task on a node. The
      press carries the student and the concept (UI-1). `M` · depends: STP-2,
      UI-1
- [ ] **STP-4** Proposals: `/find-gaps` writes a draft task beside each signal
      it raises, for example a revisit exercise on the prerequisite or a
      targeted practice set. Always marked `approval: draft`, with its evidence
      and provenance (PRV-1). `M` · depends: STP-1, PRV-1
- [ ] **STP-5** Closing a task from the record: a task on a concept is done when
      new evidence moves that concept's state, not when someone ticks it. This
      is E15's "computed, not typed" rule applied to one student. Keep
      `effectiveness_note` for what the professor thought of it. `M` ·
      depends: STP-2, TODO-2
- [ ] **STP-6** The same graph across a class: which frontier nodes most
      students are stuck on. That points at the course, not the student, so it
      feeds `/prepare-lesson`. `S` · depends: STP-2
- [ ] **STP-6b** Postpone, Cancel and Mark as already done on a student's task,
      as E15 does for the course's items (TODO-9 … TODO-11). `Intervention`
      already has `cancelled` and `scheduled_at`. Postponing moves
      `scheduled_at` and keeps the old one. A task done outside the system
      needs the professor's note, because no evidence will arrive to close it.
      `S` · depends: STP-3, TODO-10
- [ ] **STP-7** The student's side: they see their own graph and their accepted
      tasks, and nothing else. Read-only first, pseudonymous, and only the
      professor decides what appears. `L` · depends: STU-1, STU-2, STU-3

## E17 · One change history for every professor edit — no `FUTURE.md` section yet

> **Rank: first of E17–E24, because it makes three other epics smaller.**
> Proposed 2026-09-30. Four items each describe their own "what changed, when,
> and why": grade changes (E25's GRH), postpone and cancel (TODO-10, TODO-11),
> a student task's postponement (STP-6b), and provenance on drafts (E9). Built
> separately, that is four histories that disagree.
>
> The record already has the shape. `CourseEvent` in
> `ainar-node/src/model/harness.ts` has `event_type`, `entity_type`,
> `entity_id`, `occurred_at` and a free `payload`. Nothing in the real course
> writes one (`recent_events` is empty in its inbox).

- [ ] **HIS-1** Decide what an edit event carries: record and field, the old
      and new value, who, when, and an optional reason. Decide whether it is a
      `CourseEvent` or a separate log. `decision` · blocks: HIS-2 … HIS-4
- [ ] **HIS-2** Every professor-side write (the pane, `ainar` commands,
      accepting a draft by changing `approval`) appends one. An edit made by
      hand in a YAML file is caught on the next load by comparing against the
      last known version, as `freshness.ts` already does for materials. `M` ·
      depends: HIS-1
- [ ] **HIS-3** `ainar history <record>`, plus a History tab on any record in
      the pane. `S` · depends: HIS-2
- [ ] **HIS-4** Re-point GRH-1, TODO-10, TODO-11 and STP-6b at this, and cut
      their own history halves. EVA-1's "accepted unchanged / edited / rejected"
      becomes a query over it. `S` · depends: HIS-2

## E18 · Tell the professor, don't wait to be asked — no `FUTURE.md` section yet

> **Rank: second.** Proposed 2026-09-30. E15 computes what is owed, but a list
> nobody opens changes nothing. A digest sent to the professor, never to
> students: "Quiz 3 is in 5 days and has no questions; HW2's results are not
> entered; the Final Project (40%) has no rubric."

- [ ] **NOT-1** `ainar digest <run> [--since D]`: what became due, overdue,
      stale or newly done since the last digest, ordered by weight times days
      left (see NOT-4). Read-only. `S` · depends: TODO-2
- [ ] **NOT-2** Delivery to the professor's own private channel (a Telegram
      chat with the bot, or email), on a schedule the professor sets. It is a
      message to the professor, not a publication, so it never goes to the
      course channel. `M` · depends: NOT-1
- [ ] **NOT-3** Quiet rules: nothing new means no message, and the same item is
      not repeated daily unless it got worse. `S` · depends: NOT-2
- [ ] **NOT-4** Importance scaled by weight and time left, so a 40% project
      with no rubric eleven weeks out outranks a 0.57% quiz with no questions
      next week only when it should. Share this with REC-1's `importance`
      rather than inventing a second one. `S` · depends: TODO-2

## E19 · Tick things from the phone after class — no `FUTURE.md` section yet

> **Rank: third, with E18.** Proposed 2026-09-30. "Mark as already held"
> (TODO-9) happens right after a lecture, away from the laptop. The same bot as
> NOT-2, talking only to the professor, answers with buttons: *Quiz 2 held
> today? ✅ held · postpone · cancel*.

- [ ] **MOB-1** Inline buttons on digest items for the professor's own facts
      (held, postpone, cancel, hand tick). Each one writes the same record the
      pane would, and an event through HIS-2. `M` · depends: NOT-2, TODO-8,
      HIS-2
- [ ] **MOB-2** The bot answers only the professor's own chat id, and says so
      when anyone else writes to it. It never accepts a grade or a draft; those
      stay at the desk. `S` · depends: MOB-1
      Superseded 2026-12-18 by E47. The bot answers only the professor (TGC-1)
      but says nothing to anyone else, and a tap on a card is their word,
      grades included (TGC-4).
- [ ] **MOB-3** Voice notes to the bot ("Quiz 3 moved to Thursday"), turned
      into a *proposed* change the professor confirms with one button. This
      shares its transcription with AUD-1. `M` · depends: MOB-1, AUD-1

## E20 · A teaching team — no `FUTURE.md` section yet

> **Rank: unranked.** Proposed 2026-09-30. Every record assumes one professor
> (the real course has one user for 74 students). `ActionItem` already has
> `assigned_to` and a `delegate` action that nothing uses.

- [ ] **TEA-1** Roles on a run: instructor and teaching assistant. For each
      role, what it may write. A TA may enter scores and hand ticks, and may
      never accept an evaluation or a draft. `decision` · depends: —
- [ ] **TEA-2** Assign a to-do item or a grading batch to a person, and see it
      on their list. `M` · depends: TEA-1, TODO-2
- [ ] **TEA-3** Test the line, as GRD-3 does for the agent: no TA path can
      accept a grade. `S` · depends: TEA-1

## E21 · Getting results back to students — no `FUTURE.md` section yet

> **Rank: after E17.** Proposed 2026-09-30. E15's lifecycle ends at "feedback
> returned", and no epic produces it. It should be per student, from accepted
> evaluations only, and private to that student, never the course channel.
>
> **Re-ranked 2026-12-18: high.** Of everything on this page, this is what the
> evidence supports best. In the Michigan CHI 2026 RCT, instructors edited
> AI-drafted feedback, and students made measurably better revisions. In a
> related study, TAs gave twice as much feedback in the same time. FBK-1
> needs nothing new: the accepted decisions and their cited evidence already
> exist.

- [x] **FBK-1** Draft each student's feedback from their accepted criterion
      decisions and cited evidence: what they earned, where, and the next thing
      to work on (from E16's frontier once it exists). Marked `approval: draft`.
      `M` · depends: — · Done 2026-12-30: `/draft-feedback` over
      `ainar feedback evidence|draft|show` (`ainar-node/src/feedback.ts`), one
      record per hand-in in `records/feedback.yaml`. A comment that argued for
      a mark the professor changed is not used; work with an undecided mark or
      an integrity case is skipped; `validate` warns when a mark changes after
      (`feedback.stale`). The next step comes from the marks lost, until E16.
- [ ] **FBK-2** Delivery routes: a comment on the student's homework fork, a
      Canvas submission comment, or a private file. Plan, then `--confirm`, as
      every publication is. `M` · depends: FBK-1, INT-1
      It must refuse stale feedback, and work an integrity case has touched
      since the feedback was accepted.
- [ ] **FBK-4** Read, edit, accept or drop a class's feedback in the pane, each
      beside the marks it is about. Until then it is read with `ainar feedback
      show` and accepted in `records/feedback.yaml`. `M` · depends: FBK-1
- [ ] **FBK-5** Something to write homework feedback from. Marks taken from the
      grade sheet carry only "handed in" or "late", so on CSS-4007 all seven
      homeworks have none; quizzes and midterms do. Read the fork against the
      brief for a reason per criterion, leaving the sheet's mark alone. `M` ·
      depends: FBK-1
- [ ] **FBK-3** "Feedback returned" becomes a step E15 can see. `S` · depends:
      FBK-2, TODO-2

## E22 · Next year's course from this year's — no `FUTURE.md` section yet

> **Rank: before summer 2027.** Proposed 2026-09-30. REC-4 and REC-5 compare two
> terms, but nothing creates the next one.

- [ ] **ROL-1** `ainar new run --from <run>`: copy modules, meetings and
      assessments with their dates shifted to the new term's calendar, reset
      every `approval` to `draft`, and leave student data behind. `M` ·
      depends: —
- [ ] **ROL-2** Carry over the changes `/course-reflection` recommended as
      to-do items on the new run. `S` · depends: ROL-1, TODO-2
- [ ] **ROL-3** Report what the shift could not place: holidays, a week that
      disappeared, two assessments that now collide. `S` · depends: ROL-1

## E23 · Homework integrity across forks — no `FUTURE.md` section yet

> **Rank: unranked.** Proposed 2026-09-30. Homework repos are public forks, so a
> class's submissions are already in one place, in the open. The output is a
> signal for the professor with the evidence beside it. The system never makes
> an accusation, and nothing is said to a student by the system.

- [ ] **ITG-1** Similarity across a class's forks for one assignment,
      excluding the starter code, as `StudentSignal` records marked
      `approval: draft`. `M` · depends: INT-8
- [ ] **ITG-2** The pair view: the two submissions side by side, the shared
      parts marked, and commit times. `M` · depends: ITG-1

## E24 · A question bank across quizzes and years — no `FUTURE.md` section yet

> **Rank: with E14.** Proposed 2026-09-30. Fourteen quizzes a term, and the
> answer keys already keep surplus questions (for example
> `QUIZ-02-surplus-items.md`) that nothing can find again.

- [ ] **QB-1** Questions reusable by concept, cognitive level and item type,
      across quizzes and across runs, with the history of where each was used
      and how it performed. `M` · depends: VAR-1
- [ ] **QB-2** Draw a quiz from the bank for a week's concepts, avoiding
      questions this class has already seen. `M` · depends: QB-1
- [ ] **QB-3** Import the surplus files into the bank. `S` · depends: QB-1

## E25 · Carried in from the chat backlog (2026-09-29)

> Items dictated as "for future tasks" before they had a place here. Moved in on
> 2026-09-30 so that this file is the one list.

- AUD-1 (student audio answers) moved to [E26](#e26--one-assessment-several-ways-to-answer-it--no-futuremd-section-yet)
  on 2026-09-30. The ID is unchanged, so MOB-3 still points at it.
- [ ] **DL-1** Datalayer: fewer big files, split by parts. Research whether that
      is actually easier to use before committing. `decision` · depends: —
- [x] **MF-1** Per-material folders: the result file up front, its assets in
      subfolders. Done 2026-09-29 (`ainar organize-materials`), and the real
      course was migrated.
- [ ] **JEV-1** Jev's alternative (from Stanford and Carnegie Mellon), brought
      into decision making. Scope still to be written down. `decision` ·
      depends: —
- [ ] **TOP-1** Topic generation: show the generated md files' content while
      they are being generated, so the professor can judge each one as it
      lands. `M` · depends: —
- [ ] **GRH-1** Grading by the professor, in chat or with a button in the UI.
      Every grade change is remembered (what, when, optional reason, the
      criterion), as history and never an overwrite. The history itself is
      E17. `M` · depends: HIS-2
- [ ] **GRH-2** Sync a grade to Canvas, Moodle and the course site as an
      explicit, confirmed step. A grade pushed to an LMS can't be recalled.
      `M` · depends: GRH-1, INT-6

## E26 · One assessment, several ways to answer it — no `FUTURE.md` section yet

> **Rank: unranked.** Proposed 2026-09-30. An assessment should accept more
> than one way of answering: a file, a homework fork, a recorded audio answer,
> or a live spoken exchange with the system. The late rule and the rubric
> should apply to all of them the same way. The system may also ask the student
> questions about their own homework.
>
> Some of this is already recorded and used by nothing.
> `submission_type` is already a list (`[pdf, notebook]` on ASSESSMENT-02 of
> CSS-4008). `settings.allow_late_submission` and
> `settings.late_penalty_per_day` are stored, exported to the bundle and SQL,
> and read by no code. `gradebook.ts` picks the counting attempt by
> `submitted_at` and never compares it to `due_at`. So a late report is scored
> as if it were on time.
>
> Every score produced here, whether live or afterwards, is an `Evaluation`
> marked `approval: draft`. That includes a late penalty. The professor accepts
> it, as GRD-3 already requires.

**Several ways to submit**

- [ ] **ASM-1** Decide what "several possibilities" means in the record. Is it
      one assessment with a list of allowed modes, all graded on one rubric? Or
      is it sibling assessments where the student picks one (a written report
      *or* an oral defence)? Or a required pair (code plus a short oral check)?
      The answer also settles whether a rubric criterion can be marked as
      applying to some modes only. `decision` · blocks: ASM-2, AUD-2, VIV-1
- [ ] **ASM-2** Name the modes in the schema: `file`, `repo`, `audio`, `live`.
      Each submission carries the mode it came in by, and the brief and the
      course page say which modes are open. `S` · depends: ASM-1

**Late submission**

- [ ] **LAT-1** Decide the late policy shape. The current field is per day.
      Real policies also have a grace period (for example 15 minutes), a cap
      ("at most 50% off"), a hard cutoff after which nothing is accepted, a
      per-student extension, and a rule for hours versus calendar days. Decide
      which of these the schema holds, and whether the course-level grading
      policy sets a default that an assessment can override. `decision` ·
      blocks: LAT-2 … LAT-4
- [ ] **LAT-2** Compute lateness from `submitted_at` against `due_at` plus any
      extension, in the course's time zone. For a homework fork, use the time
      of the last commit before the hand-in (or the time the fork's hand-in tag
      was pushed), and not the time we pulled it. `M` · depends: LAT-1
- [ ] **LAT-3** Apply the penalty in `gradebook.ts` as its own visible line on
      the evaluation: raw score, penalty, final score, and the rule that
      produced it. Never apply it silently to the raw score. It is a draft like
      the rest of the grade. `M` · depends: LAT-2
- [ ] **LAT-4** Extensions and waivers: the professor grants one to a student
      for an assessment, with an optional reason, recorded through HIS-2 so it
      shows in the history. The late list in E15 honours it. `S` · depends:
      LAT-1, HIS-2

**Audio answers, graded afterwards**

- [ ] **AUD-1** Student audio answers: record, transcribe, and evaluate against
      the rubric like any other submission. The transcript is the evidence that
      grading cites, with timestamps into the recording so the professor can
      listen to the exact moment. `L` · depends: —
- [ ] **AUD-2** Where the recording comes from: an upload, a Telegram voice
      message to the course bot, or a browser recorder on the course page.
      Decide which one first. `decision` · depends: ASM-1
- [ ] **AUD-3** Language and accents. The real course is not English-only
      (see E12), so measure transcription errors on real samples before the
      grader is trusted with them. A low-confidence stretch of the transcript is
      flagged for the professor and never scored silently. `M` · depends:
      AUD-1, LNG-1

**Live oral answers, scored in real time**

- [ ] **LIV-1** A live session: the student speaks, the system transcribes as
      they go, asks the next question, and keeps a running draft score per
      criterion. The draft score is shown to the professor only, never to the
      student during the session. `L` · depends: AUD-1, ASM-2
- [ ] **LIV-2** Decide what "real time" is allowed to decide. Proposal: live
      scoring only chooses the next question. The score that counts is produced
      afterwards from the full recording by the same path as AUD-1, and the
      professor accepts it. `decision` · depends: —
- [ ] **LIV-3** Keep the whole session (audio, transcript, the questions asked
      and why each was chosen) as the submission. A regrade or an appeal can
      then replay it. `M` · depends: LIV-1

**The system asks the student about their homework**

- [ ] **VIV-1** Generate follow-up questions from the student's own
      submission: "why did you drop these rows?", "what happens to your split if
      the data were sorted by date?". The questions are tied to rubric criteria
      and to concepts, so an answer is evidence for a criterion and not a
      general impression. `M` · depends: ASM-1
- [ ] **VIV-2** Delivery: in writing (a comment on the fork, a Canvas comment),
      or spoken, through LIV-1. The student's answers become part of the same
      submission. `M` · depends: VIV-1, FBK-2 or LIV-1
- [ ] **VIV-3** Use it as an authorship check next to E23. A student who cannot
      explain their own code becomes a `StudentSignal` for the professor, with
      the question and the answer beside it. As in E23, the system never makes
      an accusation. `S` · depends: VIV-2, ITG-1
- [ ] **VIV-4** Ask the professor first. Before any question goes to a student,
      the professor sees the proposed questions for the class and can edit or
      cut them. The whole batch is marked `approval: draft`. `S` · depends:
      VIV-1

**The defence desk: one student at a time, in the browser**

> Dictated 2026-10-06. The professor opens a student's submission, which opens
> their repository. They press *Start defence*. The system reads the code and
> prepares questions, then opens with the first one ("explain homework 1"),
> listens, transcribes the answer and keeps the transcript. The professor can
> press *Follow-up*, which transcribes again, and at the end the system
> proposes a grade. All of this happens in the browser, inside the pane. A
> second mode takes recordings the professor uploads and analyses them alone,
> after showing what the transcription will cost.

- [x] **DEF-1** Keep the link a student handed in. Canvas returns it as the
      submission's `url` for `online_url` work (`code_repo` maps there), and
      `submissionsFromApi` drops it. Store it on the `Submission` so that "open
      their repo" has something to open. `S` · depends: — Done 2026-10-06:
      `Submission.url`; `lms import-submissions --target canvas-api` also fills
      it in on submissions recorded before it existed.
- [x] **DEF-2** Read the student's repository: a shallow clone into the private
      folder, pinned to the commit read, so the questions and the grade cite one
      version of the code. `S` · depends: DEF-1 Done 2026-10-06: `ainar defence
      prepare`, a blobless clone in `~/.ainar/submissions/…/defence/`, pinned to
      the last commit before `submitted_at`, run by the pane in its own process.
- [x] **DEF-3** The defence desk in the pane: per student, the repository link,
      *Start defence*, and the draft questions from VIV-1, which the professor
      can edit or cut (VIV-4) before asking any of them. `M` · depends: DEF-2,
      VIV-1 Done 2026-10-06, under each submission in Students. The session's
      own model drafts the questions (`/defend-submission`), and
      `ainar defence questions` checks and writes them to
      `output/<RUN>/defence/` — the sandbox cannot write `~/.ainar`. Editing is
      in that file for now; editing from the pane is open.
- [x] **DEF-4** Microphone in the pane: record per question, transcribe, save
      the audio and a timestamped transcript as part of the student's
      `oral_defense` submission. *Follow-up* asks the agent for the next
      question from what was just said. `L` · depends: DEF-3, AUD-1, LIV-2
      Done 2026-10-06 without live scoring, so LIV-2 did not have to be
      settled first. The defence desk (Students → Open defence desk) records
      each take into `~/.ainar/submissions/…/defence/answers/` and transcribes
      it in the pane's process through a `transcription` connection
      (`src/transcribe.ts`: `openai` protocol for OpenAI, Groq and self-hosted
      Whisper; `elevenlabs` for Scribe). Takes are kept, never overwritten,
      and a low-confidence stretch is highlighted. *Follow-up* appends one
      question via `/defend-submission … follow-up on Qn`. Still open: the
      session is not yet a `Submission` record with `oral_defense` format —
      that comes with DEF-5, which needs the transcript as cited evidence.
- [ ] **TRN-1** Confirm the course's transcription provider from a measured
      sample (AUD-3): ten real answers in Kazakh and Russian through Scribe
      and a Kazakh Whisper (TRN-2), word error rate counted by hand. Scribe
      (`scribe_v2`) is the default meanwhile, set 2026-10-06. `decision` ·
      depends: DEF-4
- [ ] **TRN-2** A Kazakh Whisper on a machine of our own, so voices need not
      leave campus. Candidates from Hugging Face:
      `abilmansplus/whisper-turbo-ksc2` (9.2% WER, KSC2 test),
      `olzhasAl/whisper-large-v3-tulpar` (10.6%, KSC),
      `shyngys879/kazakh-whisper-large-v3-turbo` (11.8%, FLEURS), and
      `KRASR/kazakh-russian-asr-whisper-small-full-ft` for mixed Kazakh and
      Russian. Served by an OpenAI-compatible Whisper server (speaches takes
      CTranslate2 models, so a Transformers checkpoint is converted once with
      `ct2-transformers-converter`). Nothing in ainar-node changes. Two modes,
      decided 2026-10-06:
      * **Local machine** — the server in Docker on the professor's laptop,
        `connections add whisper-local --provider openai --base-url
        http://127.0.0.1:8000/v1`, no key. Without a GPU, the turbo or small
        models only; a 1-minute answer must come back in seconds, not a minute.
      * **University server, if needed** — the same container on the
        `deploy/` host, bound to 127.0.0.1 like every harness there. Harnesses
        on that host reach it on loopback with no key and the voice never
        leaves the server; a professor whose harness runs on a laptop reaches
        it through Caddy, behind the same authentication, with a token of its
        own (`--token-env AINAR_WHISPER_TOKEN`).
      `M` · depends: —
- [ ] **TRN-3** An ordered fallback instead of one default:
      `defaults.transcription: ["whisper-local", "whisper-narxoz", "scribe"]`,
      tried in order when one is unreachable. A fallback never moves a voice
      somewhere less private without saying so: the desk header names the
      chain, and each take records the connection that actually heard it.
      `S` · depends: TRN-2

**The agentic desk: it listens, and moves on by itself**

> Dictated 2026-10-06: a mode where the system listens immediately. The
> professor starts the defence and the desk runs it: it puts a question up,
> listens, notices when the student has finished, transcribes, decides
> what to ask next, and asks it. The professor watches, and can step in
> at any point. The model that decides is the session's own: a pane plugin
> can inject the harness's `llm` service and call the session's current
> model route directly, as `dsh-session-title-llm` does. That means no chat
> turn per question, and every call is recorded in the session log.
>
> What it may decide is LIV-2's line: only the next question. The grade
> is produced afterwards from the whole recording, and the professor
> accepts it (DEF-5).

- [x] **AGT-1** Hands-free turn-taking, with no model in the loop: the
      microphone stays open, voice activity detection in the browser ends a
      take after about 2.5 s of silence following speech (or a key press, or a
      3-minute cap), the take is transcribed, and the desk advances to the
      next prepared question. On its own, this already saves pressing Record
      and Stop. `M` · depends: DEF-4 Done 2026-10-06: *Start hands-free* on the
      desk; Space ends an answer, Skip drops it, Pause keeps it and releases
      the microphone. The detector is `turnStep` in the pane's client: a
      learnt noise floor, 0.4 s of speech to start, and the first 0.8 s of a
      take ignored so the tail of the last answer is not the next one. It is
      tested in `plugins/dsh-professor-pane/test/`, and `npm run desk` there
      serves the desk alone with a scripted voice. **Known limit:** a voice
      that is not the student's counts. A professor reading the question
      aloud is heard as the answer, so hands-free asks for the question to be
      read off the screen until AGT-4 (student screen) and AGT-6 (two voices).
      With AGT-4 the student reads the question on their own screen, or hears
      it read aloud before listening starts, so the professor need not speak.
      Since AGT-6 their interjections are theirs: hold P while speaking.
- [x] **AGT-2** The model chooses the next question. After each answer it
      gets the questions, the rubric criteria, everything said so far and
      the code digest (a fixed prefix, so it is cached and cheap to resend).
      It answers: a follow-up (written), the next prepared question, or
      *done* (every criterion has evidence, or the time budget is spent), with
      one line of reason. Called through `ctx.llm.stream` on the session's
      route, `purpose: "defence-next"`. `M` · depends: AGT-1, plugin `llm`
      inject Done 2026-10-06. The pane injects `llm`, `sessions` and
      `agentDefaultModel` (each optional) and reads the route from the
      session's request header, as the title plugin does. `purpose` is left
      unset because the harness's union admits only its own two values.
      `decideNext` in `src/defence.ts` checks the reply: a follow-up goes
      through `checkQuestions` and is appended, a `next` must name a
      prepared question still to ask, and follow-ups stop two deep. Anything
      unusable, or no model at all, falls back to the next prepared question
      with a note, so the defence never stalls on the model.
- [x] **AGT-3** The professor's veto: the next question shows as *asking in
      5 s* with **Ask now · Skip · Edit · Pause**. Silence is consent; any
      press takes over. Pause stops the loop and leaves the microphone off.
      `S` · depends: AGT-2 Done 2026-10-06. Editing holds the countdown; every
      choice and override is kept in `session.yaml` under `decisions` (the
      AGT-7 record; consent is still open). A *model chooses* switch turns
      the model off, and the desk then walks the prepared questions.
- [x] **AGT-4** The student's screen: a second window, opened for the
      projector or a second monitor, showing the current question and a
      recording light, and nothing else: no draft scores, no reasons, no
      remaining questions (LIV-1). Optionally the question read aloud
      (`speechSynthesis`, or ElevenLabs voices where a Kazakh voice is
      wanted). `S` · depends: AGT-1 Done 2026-10-06: *Open student screen* on
      the desk opens `server/student-screen.js`, a page that fetches nothing and
      is told what to show over a BroadcastChannel: the question by number,
      and whether it is recording. Between questions it shows only "the next
      question is coming", since the proposal may still be edited or skipped.
      *Read each question aloud there* uses the browser's `speechSynthesis`, and
      the desk starts listening only after the screen reports it has finished
      speaking (or after a reading-time timeout). A heartbeat every 2 s tells
      the desk when the screen has been closed. ElevenLabs voices for Kazakh
      are still open.
- [x] **AGT-5** Live captions, not only at the end of an answer: Scribe v2
      Realtime over a WebSocket (about $0.39/hr), or the local server's
      streaming route. They let AGT-2 start deciding before the student
      stops, which turns a 6–10 s gap into 2–4 s. `M` · depends: AGT-2
      Done 2026-10-06, the provider-agnostic way first. A second recorder on
      the same microphone restarts every 5 s, so each piece is a whole file
      any connection reads. A piece in which someone spoke (and the professor
      was not holding P) goes to `/api/defence/caption`, and the caption
      appears under the live panel about a second after the piece ends.
      `captionAudio` needs consent, keeps nothing, and removes its temporary
      file whatever happens. The take's own transcript is still the one that
      counts. Each answer is transcribed twice (on Scribe, about $0.22/hr
      more), and a switch turns captions off.
- [x] **AGT-8** True streaming captions where the provider has them: Scribe v2
      Realtime through a single-use token the server mints, so the key never
      reaches the browser; PCM through an AudioWorklet. Captions word by
      word instead of every five seconds, and AGT-2 able to start choosing
      before the answer ends. `M` · depends: AGT-5 Done 2026-10-06, captions
      only. For each take the pane asks ElevenLabs for a single-use token
      (`POST /v1/single-use-token/realtime_scribe`, spent on connecting, void
      after 15 minutes) and hands the browser a socket URL with the token in
      it; the key stays on the server. The browser streams 16 kHz 16-bit PCM
      (a ScriptProcessor, not an AudioWorklet, which would need a module URL
      the harness may refuse) and shows partial and committed text as it
      comes. It sends silence while the professor holds P. Anything short of
      a stream (a provider that cannot stream, no key, a socket refused or
      failing) falls back to AGT-5's five-second pieces for that take.
      Tested with a mock socket on the desk test page. Not yet tried against
      the real ElevenLabs endpoint, or inside the harness, whose page may
      forbid outside sockets; the fallback covers that.
- [ ] **AGT-9** Let AGT-2 start choosing while the student is still talking:
      when a streamed sentence is committed and a pause begins, ask the
      model on the words so far, and drop the choice if the student goes on.
      Turns the 6–10 s gap into 2–4 s. `S` · depends: AGT-8
- [x] **AGT-10** A stage for the defence: the current question, one big
      button and the live transcript in the foreground, with the AI's
      questions, proposals and controls folded into a drawer at the bottom.
      The student screen shows their own words under the question as they
      speak. `S` · depends: AGT-8 Done 2026-10-06. The big button does
      whatever comes next: start hands-free, end the answer, stop a take, ask
      the proposed question, or open consent. Its dots draw a microphone at
      rest and an equalizer while listening. The drawer folds while
      recording and opens when the model proposes. A Stage/List switch keeps
      the old layout, and the choice is remembered. The student screen shows
      captions only for the question it is showing, and only while it is
      being answered. Tested on the desk test page with the mock socket.
- [x] **AGT-11** Two modes, the whole defence first. *Whole defence* (the
      default) records the whole conversation in one take and transcribes it
      live. Space or the big button marks each new question, and *Asking
      this* beside a prepared question marks that one and puts it on the
      student's screen. Pause leaves the gap out of the recording, the
      stream and the times. Once transcribed, the session's model divides
      the take into its questions, with the marks as hints, not cuts
      (`/api/defence/split`, `checkSplit`). With no model, or a reply that is
      no use, the marks alone make the split. The split is
      `approval: draft` until *These are right*. The evidence then shows each
      part under the question it asked or the criterion it was about. The
      citations stay `[Q0 take k @ s]`, so grading is unchanged.
      *Question by question* is AGT-1's hands-free mode, as before. Skip,
      Pause and hold to speak now sit in a row beside the big button, and
      the drawer strip no longer repeats them. `M` · depends: DEF-7, AGT-8
      Done 2026-10-07. Tested by unit tests (`defence-split.test.ts`) and on
      the desk test page with the scripted voice and the mock socket. Not
      yet tried with a real microphone, a real Scribe key, a real model or
      inside the harness. A Scribe realtime session's length limit is
      unchecked against a 20-minute defence.
- [ ] **AGT-12** Move a split's boundaries by hand: drag a part's start on the
      transcript, or change which question a part asked, before *These are
      right*. `S` · depends: AGT-11
- [ ] **AGT-13** Undo for Skip on the stage: "Skipped · Undo" for a few
      seconds, now that Skip sits next to End answer. `S` · depends: AGT-11
- [x] **AGT-6** Two voices, one microphone. The professor will interject, so
      diarize (Scribe has it) and keep the professor's words out of the
      student's evidence. A take where the speakers could not be separated
      is flagged, not cited. `S` · depends: AGT-1 Done 2026-10-06, two ways
      at once. **Hold P** (or the hold-to-speak button) while speaking: the
      stretch goes with the take, and the end-of-answer detector waits while
      it is held, so an interjection neither ends the answer nor starts it.
      **Scribe separates the voices** (`diarize`), and `labelSpeakers` takes
      the student to be the voice that spoke most in their own answer. When
      two voices spoke about as much (the second at 40% or more), the take is
      marked *unclear*, shown with a warning and never cited. Without
      separation (Whisper), only marked stretches are the professor's and the
      take says the rest was assumed to be the student's. `studentWords` is
      what DEF-5 must grade from, and the next-question prompt already shows
      the professor's words as `[professor: …]`. Not done: OpenAI's
      diarizing transcription model, and a local diarizer (pyannote) for
      TRN-2.
- [x] **AGT-7** Consent and the record. The defence starts only after the
      professor confirms the student agreed to be recorded, and that
      confirmation is in `session.yaml`. Every decision the loop makes
      (what it asked, why, what the professor overrode) goes there too, so
      an appeal replays the whole exchange (LIV-3). `S` · depends: AGT-2
      Done 2026-10-06. The server writes the statement from the transcription
      provider that is configured, naming it even while its key is missing, so
      the student is never told their voice stays here when it would not. The
      desk shows the statement, and so does the student's screen. Nothing
      records until the professor confirms *The student agreed*: `saveAnswer`
      refuses a take without consent and writes no bytes. *The student
      withdraws* (two steps) stops at once and drops the take in progress
      unsent. Earlier takes are kept and marked `withdrawn`, and deleting them
      stays the professor's decision. `ainar defence replay` prints the
      exchange in order: consent, each choice and its reason, overrides, and
      every take with whose words were whose. Each take now records when
      listening began (`asked_at`).
- [x] **DEF-5** The proposed grade from the whole session, by the AUD-1 path,
      as an `Evaluation` marked `approval: draft` citing transcript timestamps.
      `M` · depends: DEF-4 Done 2026-10-06. *Propose the grade* on the desk asks the
      session's model (`/defend-submission … — propose the grade`). It reads
      `ainar defence evidence`: the rubric with its levels and the student's
      own words by criterion, each marked `[Qn take k @ s]`, with the
      professor's interjections, withdrawn takes and unclear voices left out.
      `ainar defence grade --from` checks the proposal before writing. A score
      outside the range is refused, not clamped. An oral citation must be the
      student speaking in a citable take, with its quote in those words. A
      code citation must be a file of the commit read. A mark left with no
      citation has its confidence lowered. One `status: suggested` evaluation
      per criterion is written on the **homework's own submission**, under
      the id the other grading paths give that student and criterion
      (`evaluationId`), so the gradebook sees one evaluation, not two. An
      undecided suggestion is replaced; a decided one is left untouched and
      named. Whether a defence may instead be an assessment of its own is
      still ASM-1. They arrive in the inbox's pending evaluations like any
      suggestion.
- [x] **DEF-6** Batch mode: upload recordings, see the total minutes and the
      transcription cost per provider before anything is sent, then confirm.
      Each recording is matched to a student and graded as DEF-5 does.
      `M` · depends: AUD-1, AUD-2 Done 2026-10-06. Upload kind *Recorded oral
      defences* puts files in `~/.ainar/submissions/<RUN>/_recordings/`,
      renamed `rec-<sha>` like scans. The *Recorded defences* dialog runs
      `ainar defence batch` in the pane's process:
      * **plan** reads each length here (ffprobe, else the WAV or M4A header),
        matches by pseudonym, number or name with the scans' `identify`,
        holds two recordings of one student, and quotes every transcription
        connection;
      * **apply** needs the professor to confirm the students agreed, writes
        that as each one's consent, and files each recording as the student's
        `Q0`;
      * **transcribe** quotes, and sends only with `--confirm`.
      Grading is the desk's *Propose the grade*, per student.
- [x] **DEF-7** The whole defence in one recording. Dictated 2026-10-06: the
      professor presses defence, records, asks as they go, and it is all one
      audio. On the desk, *Record the whole defence* records `Q0` with no cap,
      and P still marks the professor. Such a take is never labelled by "who
      spoke most": it stays *unclear* until the professor's voice is known
      from a P stretch or from *"…" is me* on the desk, which relabels it
      with no provider call. A provider that does not separate voices
      (Whisper) leaves an unmarked whole defence uncitable, and says to use
      Scribe. The evidence shows it as the dialogue it was: the professor's
      questions for context, the student's answers citable. The same path
      serves recordings uploaded with DEF-6.
- [x] **DEF-8** The dots. Dictated 2026-10-06, from dotsui.dev: while
      listening, the desk shows `DotSwarm` from `dots-swarm` (MIT). It is a
      microphone while waiting, an equalizer that quickens with the voice
      while the student speaks, a thought bubble while the next question is
      chosen, then pause or check. It is bundled once into
      `plugins/dsh-professor-pane/vendor/` by `vendor/build-dots.mjs`
      against the harness's own React (a shared instance, or hooks break),
      loaded only when a desk opens, with nothing shown if it fails. The
      package is `0.1.0-alpha`: a rebuild after an upgrade is one command.

**The live examiner: the assistant asks the defence aloud (LVE)**

> Asked 2026-12-05: "student defence as a live system, with Gemini Live,
> that will ask questions, with rubrics". Decided the same day. Gemini Live
> runs the conversation as a third desk mode, *The assistant asks*, beside
> *Whole defence* and *Question by question*. It speaks, listens, and asks
> from the prepared questions, the rubric criteria and the code digest,
> following up where an answer left a gap. The professor can step in at any
> moment (**Wait / Continue**, *Tell the assistant…*), with no five-second
> veto per question. This is the stated exception to "judgement runs on the
> session's model": a spoken conversation needs a model that hears and
> speaks. LIV-2's line holds. It chooses questions only, is told never to
> grade or hint, and the grade still comes afterwards from the local
> recording through DEF-5.

- [x] **LVE-1** A `live` connection type (`provider: gemini`, default model
      `gemini-4-live`, key in `AINAR_LIVE_TOKEN`), and `src/live.ts`. The
      examiner's instruction is built from the digest, the prepared
      questions and the criteria, in the course's one language where it has
      one. The setup enables both transcriptions, context compression (lifts
      the 15-minute audio limit) and session resumption (carries it past the
      ~10-minute connection limit). An ephemeral token
      (`POST /v1beta/auth_tokens`, one use, 1 min to connect, 30 to talk)
      has the setup locked in, so the key never reaches the browser and the
      page cannot change what the examiner was told. `S` Done 2026-12-05.
- [x] **LVE-2** Consent names it. When a live connection is set up, the
      statement says the student's voice is streamed live to Google so the
      assistant can ask, and that it does not mark them. The consent
      records `live: <connection>`. `/api/defence/live` refuses an examiner
      when the agreed statement did not name one, so the student is asked
      again. `S` Done 2026-12-05.
- [x] **LVE-3** What it does is kept. Two tools, `ask_question` (a prepared
      id, or its own text) and `end_defence`, reach `/api/defence/live/turn`.
      `examinerTurn` checks them as `decideNext` checks the hands-free
      choice. A question of its own is added to the drafted ones. Each turn
      is a decision in `session.yaml` (`by: gemini/<model>`, AGT-7). Each
      question marks the whole take, so the split (AGT-11) starts from the
      examiner's own question boundaries. `end_defence` only tells the
      professor. Stop stays theirs. What the professor told it (Wait,
      Continue, typed words, with the second of the take) is kept as
      `steering` beside the decisions (`/api/defence/live/steer`). The replay
      reads "the professor told it to ask about X" before "it asked about X".
      A call that arrives while it is held is kept with a note that the
      student did not hear it, and marks nothing. Its digest leaves out the
      fork's URL, which names the student's GitHub account. `S` Done 2026-12-05.
- [x] **LVE-4** Its voice is never the student's. The desk times every
      stretch of the examiner's voice it plays, in seconds of the take, and
      sends them as `assistant=` with the take (`assistant_spoke`).
      `labelSpeakers` labels those words `assistant`, keeps that voice out
      of the ranking for the student, and does not hold a whole defence
      *unclear* for want of a P stretch. Evidence, replay and split show
      them as the assistant's, never citable. `S` Done 2026-12-05.
- [x] **LVE-5** The desk mode. The whole take records locally as always.
      The microphone streams to Gemini as 16 kHz PCM (silence while P is
      held, nothing while paused), and its 24 kHz voice is played back. Its
      words stand in for the question on the stage. Wait drops playback and
      tells it to hold. Typed words reach it as `[Professor] …`, unheard by
      the student. Pause pauses it too. Holding P is an implicit Wait:
      otherwise its turn-taking would take the professor's pause for its own
      turn and talk over them. The professor's words still reach it, so it
      knows what they asked. A dropped connection resumes from the last
      handle, up to six times. The pane shows *Assistant voice*
      under Integrations, with a field for its key. `M` Done 2026-12-05.
      Tested with unit tests (`test/live.test.ts`) and on the desk test page
      against a mock Gemini socket (`npm run desk`, mode *The assistant
      asks*). **Not yet tried** against the real Gemini endpoint, with a real
      microphone and speakers (echo cancellation is the browser's default),
      or inside the harness, whose page may refuse a socket to Google.
      Unchecked: the REST field names for the token request, beyond Google's
      docs as read 2026-12-05.
- [ ] **LVE-6** Try it for real: one key, one volunteer, a 15-minute
      defence. Check the token request and the socket in the harness, the
      Kazakh voice, echo, the resumption at ~10 minutes, and how the split
      and DEF-5 read the result. Check whether a `[Professor] Wait` text
      really keeps it quiet while P is held, or whether its voice detection
      cuts in anyway. Fix what breaks. `S` · depends: LVE-5
- [ ] **LVE-7** Gemini's own input transcript as the live captions in this
      mode, instead of a second Scribe stream (pays for the audio once).
      `S` · depends: LVE-6

## E27 · Spreadsheets both ways: Google Sheets and Excel — no `FUTURE.md` section yet

> **Rank: unranked.** Proposed 2026-09-30. Half of this exists, and it goes one
> way only. `ainar lms push --target sheets-api` (`src/lms/sheets.ts`) writes
> the gradebook into a Google Sheet. It reads the tab first and refuses to
> overwrite a cell it did not write. `--target sheet` (`src/lms/sheet.ts`) writes
> a CSV with the same layout (`grid.ts`). Three things are missing. Nothing
> reads the sheet back. Nothing writes a real `.xlsx`. And nothing reaches Excel
> on OneDrive, which is where the real course workspace already lives.
>
> The rule from `sheets.ts` stays: the sheet is a view, and the record is the
> source of truth. A value typed into the sheet becomes a *proposed* change the
> professor accepts. It never becomes a grade silently.

- [ ] **SHT-1** Decide what syncs besides grades. Candidates: the roster, hand
      ticks and attendance (E15), extensions (LAT-4), and item-level scores
      entered by hand for paper exams. For each one, decide whether the sheet
      may propose changes to it or only display it. `decision` · blocks: SHT-3
- [ ] **SHT-2** Native `.xlsx` output from the same `grid.ts` table: one tab per
      assessment plus the summary tab, with criteria as columns, comments beside
      them, and formulas left out on purpose so that nothing drifts from the
      record. `M` · depends: —
- [ ] **SHT-3** Pull: read the Sheet (or an `.xlsx` the professor saved) and
      compare it against the ledger. Every cell that changed since our last push
      becomes a proposed change, showing its old value, its new value, the cell
      and the criterion. The professor accepts them through GRH-1, so each one
      shows up in the history (HIS-2). `M` · depends: SHT-1, INT-2, GRH-1
- [ ] **SHT-4** Excel on OneDrive and SharePoint through Microsoft Graph: the
      same plan, diff and `--confirm` push as `sheets-api`, and the same pull as
      SHT-3. Authentication goes through `connections/`, beside the Sheets key.
      `L` · depends: SHT-2, SHT-3, INT-1
- [ ] **SHT-5** Conflicts: a cell edited in the sheet *and* changed in the
      record since the last sync. Report both values and choose neither, as
      Canvas drift is handled today. `S` · depends: SHT-3
- [ ] **SHT-6** A sheet the professor already keeps. Map its columns onto
      students and criteria once, save the mapping to the run, and reuse it.
      Nobody should have to adopt our layout to get sync. `M` · depends: SHT-3

## E28 · Grading in the pane, question by question — no `FUTURE.md` section yet

> **Rank: in progress.** Proposed and started 2026-10-02, on Quiz 1 of CSS-4007
> (61 papers placed, 4 short-answer questions, no rubric). The Scans tab drew
> Identify and Match in full and offered a chat prompt for the rest, so the
> rubric, every mark and every acceptance happened in chat and in YAML.
>
> **The line moved, on purpose.** Until now the pane had no route that wrote a
> `professor_decision`. Here it does, because the press *is* the professor
> deciding. The invariant GRD-3 tests is unchanged: nothing writes a decision
> unless a person pressed for it. An **Accept all** button is allowed (decided
> 2026-10-02). What keeps it honest is the history, not a missing button: every
> decision records whether it was made one card at a time or in bulk, and a
> changed decision keeps the one it replaced.
>
> **Grade by question, not by student.** One rubric in mind at a time, and
> answers that say the same thing sit together. The grouping by meaning is the
> assistant's judgement, so it is kept as a draft in the private folder
> (`groups.yaml` beside the scans), where the pane can draw it and the professor
> can move it.

- [x] **GRA-1** `groups.yaml`: the assistant's grouping of a question's
      answers by meaning, each group with a proposed score and a label, kept
      in the private folder. `/import-assessment` §7 writes it with the
      rubric. `S` · depends: —
- [x] **GRA-2** `ainar grade status|decide|move|accept-rubric|points-only`. One
      write path for the CLI and the pane. `decide` writes
      `professor_decision` with `decided_by`/`decided_at`, sets `approved` or
      `overridden` against the suggestion, keeps the group's suggestion as
      `ai_suggestion`, and pushes any earlier decision onto
      `extensions.history`. `M` · depends: GRA-1
- [x] **GRA-3** The Rubric step in the pane: levels with the groups placed
      under them, move a group to another level, accept the rubric. Or skip
      the rubric and grade by points only. `M` · depends: GRA-2
- [x] **GRA-4** The Grade step in the pane: one question at a time, groups
      with their answer cards (the page image, the text as read, the
      confidence, the suggestion), 0…max buttons, a comment, Accept group,
      Accept all. `M` · depends: GRA-2
- [x] **GRA-11** Several rubrics proposed over one grouping — always one from
      the marking scheme the exam already carries (`marking_guidance`, the key),
      one from what the class wrote — compared per question in the pane by the
      class mean and the count at each level; chosen per question
      (`grade choose`), then accepted. Done 2026-10-02. `M` · depends: GRA-3
- [x] **GRA-13** Rethink while grading: the rubric open beside the cards, a
      group moved re-suggests at once, the assistant asked to revise adds a
      proposal the view picks up live, applied with marks kept and the ones
      that now disagree flagged and re-markable in one press. Marks shown as
      badges with a per-question picture, no dashes. Done 2026-10-02. `M` ·
      depends: GRA-11
- [ ] **GRA-12** Mark one question by points while others use a rubric
      (`points-only --item`). Today points-only is all questions or none.
      `S` · depends: GRA-11
- [ ] **GRA-5** Edit a level's wording and points in the pane, and split or
      merge groups (moving one answer between groups). Today the wording is
      changed in chat. `M` · depends: GRA-3
- [ ] **GRA-6** Where on the page each answer is. Ask the reader for a region
      per answer (`scans read` already bands the page), and crop to it instead
      of drawing the whole page. `M` · depends: —
- [ ] **GRA-7** Fix a misread in place: edit the transcript text from the card,
      which rewrites the transcript and the ItemResponse. A correction of fact,
      not a grade. `S` · depends: GRA-4
- [ ] **GRA-8** After the last question: the score distribution per question,
      the papers with a changed mark, then the gradebook and `lms push` as an
      explicit, previewed step (GRH-2). `M` · depends: GRA-4, GRH-2
- [x] **GRA-9** Feedback to each student from the decisions and comments, as
      drafts for E21. `M` · depends: GRA-4 · Done 2026-12-30 as FBK-1.
- [ ] **GRA-10** Fold `extensions.history` into E17's one history when HIS-1
      decides its shape. `S` · depends: HIS-1

## E29 · Agentic vision for reading exams — no `FUTURE.md` section yet

> **Rank: research first.** Raised 2026-10-03. Gemini's newer vision work runs
> as a loop rather than one look: the model plans, zooms or crops with code,
> looks again, and only then answers; and its video understanding reads long
> footage with timestamps. Nothing in the harness uses Gemini today, and
> `scans read` reads each page in one pass. The question is whether that loop
> reads handwriting better than one pass, and whether video can stand in for
> a scanner.
>
> **The line does not move.** Whatever reads the page produces a transcript and
> a confidence, as `scans read` does now. It never writes a score or a
> `professor_decision`; grading stays on the GRA path.

- [ ] **VIS-1** Research note: what Gemini's agentic vision and video
      understanding actually do (the think–act–observe loop, code-execution
      crops, frame sampling, timestamps), which models and APIs carry it, the
      cost per page and per minute of video, and the data terms for student
      work. Written to `docs/`, sources cited. `S` · depends: —
- [ ] **VIS-2** Benchmark against what we have: the Quiz 1 scans of CSS-4007
      (61 papers, transcripts already checked by the professor) read again by
      an agentic loop, compared on misreads per answer and on how well the
      confidence flags the bad ones. The answer decides the rest of the epic.
      `M` · depends: VIS-1
- [ ] **VIS-3** A zoom-and-reread pass on low-confidence answers only: crop to
      the answer's region, read again, keep both readings when they disagree.
      Shares its regions with GRA-6. `M` · depends: VIS-2, GRA-6
- [ ] **VIS-4** A phone video of the stack instead of a scanner: the professor
      films the papers being turned, the reader picks the sharpest frame per
      page and hands pages to `grade-scans` as if scanned. `L` · depends: VIS-2
- [ ] **VIS-5** Video answers: a recorded presentation or oral defence read
      with timestamps, so each rubric criterion cites the moment it rests on.
      Belongs with E26's oral answers. `L` · depends: VIS-1, E26
- [ ] **VIS-6** `decision` Which provider reads student work. A second model
      vendor means a second data agreement and a second key in
      `connections/`; decide only if VIS-2 shows it reads better. · depends: VIS-2

## E30 · "Connect Google": Sheets access a professor can set up alone — no `FUTURE.md` section yet

> **Rank: next after E27's SHT-3.** Raised 2026-10-10, when a harness session
> was asked to read the CSS-4007 grade sheet "with the Google Drive connector"
> and could not: a dsh session has no such connector, its sandbox blocks
> outbound TLS, and `loadCredentials` (`src/lms/sheets.ts`) found no token, no
> service-account key and no sheets connection. The stopgap shipped the same
> day: the Syncs card links Google's `/export?format=csv` in the professor's own
> browser and takes the downloaded file as a drop, checked by `sync plan` before
> it replaces the copy. That works for any sheet but is two steps every time.
> A service-account key or an access token is a developer's task, not a
> professor's.
>
> **The shape.** OAuth for an installed app: the pane opens Google's sign-in,
> Google redirects to the pane's own localhost address, and the refresh token is
> kept in `~/.ainar` (the pane's server can write there; the dsh sandbox
> cannot). Scope `drive.file` plus the **Google Picker**: the app sees only the
> sheets the professor picks, it is a non-sensitive scope (no Google
> verification and no "unverified app" screen), and it still allows the writes
> a two-way sync needs. Grades go from Google to the professor's machine with no
> server of ours in between.
>
> **Not this:** "Publish to web" links (grades become public), and one shared
> service account across installs (every copy carries a key that reads every
> professor's shared sheets).

- [ ] **GAU-1** One-time setup, as the developer: a Google Cloud project, an
      OAuth client of type "Desktop", a consent screen with a privacy-policy
      link, published **In production**. "Testing" status expires refresh
      tokens every 7 days. The client ID ships in the harness; a desktop
      client's secret is not a secret, and PKCE is used anyway. `S` · depends: —
  2026-10-13: a Desktop client exists in the *Professors Harness* project,
  consent screen in **Testing** (7-day refresh tokens), scopes still the
  service account's two. Not yet shipped in the harness: each machine reads
  `~/.ainar/google-client.json` (`AINAR_GOOGLE_CLIENT` overrides).
- [x] **GAU-2** The sign-in in the pane: a Connect button in Integrations →
      Credentials, a loopback redirect to the pane's server, PKCE, the refresh
      token saved as a `sheets` connection with an `oauth` credential in
      `connections.json` (token value in the managed store, never in the
      registry), and Disconnect, which revokes it. `M` · depends: GAU-1
      Done 2026-10-13: `src/connections/google.ts`; the pane's
      `server/google.js` answers `/api/google/{start,callback,disconnect}`
      ahead of workspace resolution; `connections add --credential oauth
      --account`, and a new `connections remove`. The redirect is always
      `127.0.0.1:<the pane's port>`, so a pane reached through Caddy or the
      Cloudflare tunnel refuses with a sentence — Connect works only on the
      machine the harness runs on until a hosted redirect exists.
- [x] **GAU-3** `loadCredentials` learns the `oauth` credential: exchange the
      refresh token for an access token, cache it until expiry, and report a
      revoked grant as "Reconnect Google in Integrations", not as an HTTP code.
      Probe support in `connections/probe.ts`. `S` · depends: GAU-2
      Done 2026-10-13: `OAuthRefresh` in `lms/sheets.ts`, cached module-wide
      by refresh-token digest; `test/google.test.ts`.
- [ ] **GAU-4** The Google Picker when a sync's sheet is set or changed, so the
      chosen sheet is the one `drive.file` grants. A sheet linked before
      connecting asks to be picked once. `M` · depends: GAU-2
- [ ] **GAU-5** The live read runs in the pane's server, not in the session.
      Check that `sync plan`/`run`, spawned by the pane, reach Google from where
      the pane runs; if the dsh sandbox blocks them too, the pane reads the
      sheet and passes `--from`. Then the Syncs card loses its download and drop
      steps whenever Google is connected (they stay as the fallback for
      universities that block third-party apps). `S` · depends: GAU-3

---

## E31 · Private files off the machine: one archive, several connectors — no `FUTURE.md` section yet

> **Raised 2026-10-13.** Everything private and heavy — scans
> (`scans.ts`), defence audio (`recordings.ts`, the desk), forks — lives only
> in `~/.ainar/submissions/<RUN>/`. Records point at it with `private://…`
> refs (`scans.ts:83`, `bin/ainar.ts:3334`), and nothing turns a ref back
> into a file anywhere but this laptop. Nothing backs it up, and a term of
> recorded defences fills a disk.
>
> **Decided with Ardak the same day.** *Archive plus on-demand:* `~/.ainar`
> stays the working copy; files are pushed to a store, a finished run's local
> copies can be evicted, and a `private://` ref is fetched back when a tool
> needs it. Offline grading keeps working and no reader changes until it
> meets a missing file. *Encryption per connector:* a flag on each
> connection, not a global default. *Connectors:* a folder, S3-compatible and
> Google Drive.
>
> **The shape.** A `storage` connection type in the existing registry
> (`connections/index.ts`): where and which variable holds the secret, never
> the secret. A driver only moves bytes (`put`, `get`, `head`, `list`);
> hashing, encryption and the manifest are ours and identical across drivers.
> Which run goes to which store is a `syncs:` entry (`service: storage`,
> `role: target`, `stream: private-files`), the same road every other
> integration takes. What was pushed, its checksum and whether it is still
> local is `~/.ainar/archive/<RUN>.json`, beside the links and the ledger.
>
> **Why Drive goes through rclone first.** Drive's API is a few REST calls.
> What costs is the token: E30's OAuth client, consent screen and loopback
> sign-in. rclone already does that sign-in (`rclone config`, scope
> `drive.file`) and the same binary covers OneDrive, Dropbox and SFTP, so
> one wrapper buys them all. The native Drive driver waits for E30.
>
> **Not this:** files under the course workspace (a OneDrive folder is a
> fine target, the workspace is not; the folder driver refuses any path
> inside it), names-bearing files on an unencrypted store, and a store as
> the only copy of something not yet verified there.

- [x] **STO-1** `storage` connection type: `driver` (`folder` | `s3` |
      `rclone`), `path` / `bucket` + `prefix` + `region` + `baseUrl` (R2,
      MinIO, Oracle) / `remote`, `encrypt: true|false`, `keyEnv`; S3 secret
      via `tokenEnv` as now. `probe.ts` writes, reads back and deletes a
      marker object. `S` · depends: —
      Built 2026-10-13, merged 2026-12-29. The connection is written by hand
      in the registry; the pane does not offer it.
- [x] **STO-2** `ainar files status|push RUN [--dry-run]`: walk the run's
      private tree, hash, upload what the store lacks, write the manifest;
      idempotent, resumable, and a `syncs:` entry names the connection.
      STORAGE.md gains `~/.ainar/archive/` in §3 and the road in §7. `M` ·
      depends: STO-1
- [x] **STO-3** Folder driver: any mounted path — external disk, NAS, a
      OneDrive or Dropbox synced folder (which is OneDrive with no API work).
      Atomic write by rename. `S` · depends: STO-1
- [ ] **STO-4** S3 driver, native: SigV4 over `fetch`, no SDK; multipart
      above 64 MB (a scan batch reaches 200 MB). Tested against MinIO. `M` ·
      depends: STO-1
- [ ] **STO-5** Encryption, when the connection says so: AES-256-GCM in
      chunks so a 200 MB file streams, the key in the managed credential
      store via `keyEnv`, its fingerprint in the manifest so a wrong key is
      named as a wrong key. `push` refuses a names-bearing file (`_inbox/`,
      `uploads.json`, `plan.yaml`) to an unencrypted store. `M` · depends:
      STO-2
- [ ] **STO-6** One resolver: `resolvePrivate(ref)` returns a local path,
      fetching and verifying the checksum when the file is gone. `scans.ts`,
      `defence.ts`, `recordings.ts` and the pane's `scans.js` /
      `defence-desk.js` read through it. `M` · depends: STO-2
      Partly: the resolver, scan reading, scan status and defence
      transcription (merged 2026-12-29). Left: the pane's own readers
      (`server/files.js`, `grade.js`, `routes/defence.js`), which must be done
      before STO-7 may evict anything.
- [ ] **STO-7** `ainar files evict RUN`: drop local copies the manifest
      shows verified on the store; never an unfiled `_inbox/` item;
      `archive-run` offers it. `S` · depends: STO-6
- [ ] **STO-8** rclone driver: any configured remote — Drive, OneDrive,
      Dropbox, SFTP — through `rclone rcat` / `cat` / `lsjson`, rclone found
      on `PATH`, `doctor` saying how to install it when it is not. `S` ·
      depends: STO-1
- [ ] **STO-9** Storage in the pane's Integrations: each store, per run what
      is local, archived and evicted in bytes, and Push as the professor's
      press after a dry-run preview — student files leaving the machine is
      theirs to send. `M` · depends: STO-2
- [ ] **STO-10** Native Drive driver on E30's OAuth, for a professor who
      cannot install rclone: resumable upload, an app folder under
      `drive.file`. `M` · depends: GAU-3, STO-1
- [ ] **STO-11** Retention: `ainar files purge RUN --confirm` deletes a run's
      private files everywhere once the institution's keeping period is
      over, and writes that it did to `records/events.yaml`. `S` · depends:
      STO-2

## E32 · Background sync: Canvas and the grade sheet checked with nobody looking — no `FUTURE.md` section yet

> **Rank: with E18, sharing its scheduler.** Proposed 2026-10-14. Today every
> sync is started by the open pane: opening the Gradebook runs `lms check`
> (what Canvas holds), the pane asks every five minutes whether the grade
> sheet changed, and a send is a press. With the browser closed nothing is
> checked, so a Canvas job that finished late, a grade changed in Canvas by
> hand, or new marks in the sheet wait until the professor next opens the
> pane — and the first open after a restart costs a 20-second check. The work
> already runs on the backend (the harness server spawning `ainar`); what is
> missing is something that starts it on a schedule. It reads, and notes what
> it read; it never sends anything students see.

- [ ] **BGS-1** Where the schedule lives: the harness server while it runs on
      the professor's machine, the OS scheduler (Task Scheduler / cron calling
      the CLI), or the deployed server (`deploy/oracle`, the Cloudflare
      container) so it runs with the laptop shut. Probably all three behind one
      command, BGS-2, with the deployed server the one that matters.
      `decision`
- [ ] **BGS-2** `ainar sync tick [RUN | --all]`: one unattended pass doing what
      opening the pane does — `lms check` per run (Canvas wins where it agrees,
      hand edits reported), and for each grade-sheet sync whose watcher says
      the sheet changed, the same pull the Syncs press runs, with unsure
      matches held for the professor as they are now. Reads and local notes
      only. `M` · depends: BGS-1
- [ ] **BGS-3** The scheduler: per-run interval (default hourly) and quiet
      hours; one pass at a time per run, sharing a lock with the pane's own
      check so the two never run together; back off on a Canvas rate limit or
      Google's quota instead of retrying into it. `M` · depends: BGS-1, BGS-2
- [ ] **BGS-4** The last check kept on disk, beside the ledger in
      `~/.ainar/sync/`, not in the server's memory as `/api/canvas/check`
      keeps it now — so the pane opens on the last background result, and a
      restart costs nothing. `S` · depends: BGS-2
- [ ] **BGS-5** "While you were away": a notice in the pane like the
      grade-sheet one — *HW1: 44 marks confirmed in Canvas · Quiz 1: 2 grades
      changed in Canvas by hand · grade sheet: 5 new marks* — and the same lines
      handed to the digest (NOT-1) so they reach the phone. `S` · depends:
      BGS-4
- [ ] **BGS-6** Credentials without a browser: the Canvas token and Google's
      refresh token usable by an unattended process, from the deployed
      server's own connection registry; an expired or revoked one stops that
      run's tick and says so in the pane and the digest, once, rather than
      failing every hour. `M` · depends: BGS-1, GAU-3
- [ ] **BGS-7** Never sends: a tick runs only read actions (`lms-check`,
      sheet check and pull — `INTEGRATION_READ` in `execution.ts`) and a test
      fails if it spawns a push. Grades to Canvas and anything students see
      stay the professor's press. `S` · depends: BGS-2
- [ ] **BGS-8** Background sync in Integrations, per run: on or off, interval,
      last and next pass, and the last error in words. `S` · depends: BGS-3

## E33 · Changeable for the next professor: five seams in the code — partly [§12](FUTURE.md#12-language-and-institutional-fit), partly [STORAGE §10](STORAGE.md#10-where-the-code-differs-today)

> **Rank: before anyone outside this course is onboarded.** Proposed
> 2026-10-15, from an architecture review. The course *data* is already
> modular: a new assessment, rubric, week or grading preset is a record or an
> array entry. What is not modular is everything a course is *connected to* —
> institution, LMS, sync target — and the two places that grew by accretion,
> the CLI and the pane server. Each item below names one seam where a request
> from a professor elsewhere would today cost edits in many files. Several
> overlap existing epics and are written so they land there, not twice.

- [ ] **MOD-1** An institution / professor profile. Timezone, language,
      grading scale and the default grading presets come from workspace
      configuration instead of code: `Asia/Almaty` is the built-in default in
      four places (`model/delivery.ts:96`, `records-write.ts:101`,
      `scaffold.ts:94`, `sql/schema.sql:181`); the ВСК/РК presets are the
      shipped `PRESETS` (`grading-policy.ts:108`) and their strings appear in
      the pane (`client/gradebook.js` — "ВСК is out of 100", the assistant's
      examples); `vendor/datalayer/schema/preference_profile.schema.json`
      (scope `system | professor | course | task`) exists and nothing in
      `ainar-node` reads it. Presets become a profile's list, with ВСК the
      Narxoz profile's, not the product's. **This is the code side of
      [§12](FUTURE.md#12-language-and-institutional-fit)**: it is LNG-3 made
      concrete and should be done as LNG-3, after LNG-1 and LNG-2 have counted
      the places. `M` · depends: LNG-1, LNG-2

      The audit (2026-10-15) proposes this shape.
      - **One reader.** A new `ainar-node/src/profile.ts`, used by the CLI, the
        pane (in place of `server/preferences.js`'s own copy) and the skills
        (through the CLI). `ainar-node` has no preference reader today.
      - **Layers.** system → institution → professor → course → run → task. A
        run's own recorded values (timezone, dates) beat any default. The
        institution layer is the one that is new.
      - **Institution packs** ship with the harness, e.g. `profiles/narxoz.yaml`
        holding the ВСК/РК presets, `Asia/Almaty`, 15 weeks, the T/LT/LLT
        marks and the id pattern. A workspace opts in with
        `institution: narxoz`, so ВСК stops being the product's default.
      - **Keys:**
        - `locale.{language, ui, reply_language, timezone, week_start, lexicon}`
        - `calendar.{terms, teaching_weeks, meetings, periods}`
        - `credits.{system, default, hours_per_credit}`
        - `grading.{presets, default_preset, scale, rounding, final_matchers}`
        - `marking.{late_marks, defence.partial_factor}`
        - `display.bands`
        - `ids.course_pattern`, `print.page_size`, `lms.canvas.base_url`,
          `homework.github_org`
      - **Carrier.** `preference_profile.schema.json` can carry the scalar
        keys. It needs three changes:
        - an `institution` value in `scope`, which forks the vendored schema;
        - a resolver that merges nested objects;
        - a structured file of its own for `grading.presets`, because the
          pane's option walker cannot edit arrays.
      - **Order.** Do the six costly hard-wired items first: the timezone
        fallback, `PRESETS`, final detection, `boundaryOf`, `DEFAULT_MARKS`
        (already overridable per run) and the plan-term 30/30/40 seed. Pane UI
        strings are a separate, larger i18n job and stay out of MOD-1.
      **Done on `claude/mod1-profile-89c00e` (2026-10-15).** `profile.ts`
      (resolver, six layers, `ainar profile`); `profiles/narxoz.yaml`; neutral
      `locale.timezone`, `grading.{final_matchers, period_boundary, presets}`
      and `marking.defence.partial_factor` in the system defaults; the timezone
      sites, `PRESETS`, `isFinal`, `boundaryOf`, `DEFAULT_MARKS` →
      `defaultMarks()` and the defence "partly" factor read the profile; the
      pane's run layer now lives at `versions/<TERM>/preferences.yaml`.
      **Transition:** a workspace that names no `institution:` gets `narxoz`
      (`LEGACY_INSTITUTION`, reported as `legacy-default`) so the course is
      unchanged; the course workspace should add `institution: narxoz` to its
      professor preferences, then the constant goes.
      **Left:** the plan-term 30/30/40 seed and other skill prose (G10, G11,
      T7, T8, C3, I2, I7: skills must call `ainar profile`); `sql/schema.sql`
      and the three vendored schema timezone defaults; `calendar.*`,
      `credits.*`, `locale.{lexicon,week_start}`, `display.bands`,
      `ids.*`, `print.page_size`, `lms.canvas.base_url`, `grading.scale` and
      `rounding` keys (unread today); `grading.default_preset`; scaffold's
      `language: [en]` / credits 6; the persona slot (L1); T9 run-zone date
      arithmetic; the pane's own Narxoz example strings (G9, L14). UI-string
      i18n (L7) stays out. A professor-layer edit mid-session reaches the CLI
      on its next call and the pane on its next request.
- [ ] **MOD-2** An LMS adapter interface. Targets are a closed list
      (`lms/index.ts:74`) and `lms/command.ts` (2,200 lines) branches on
      `"canvas-api"` and its siblings throughout; Canvas keys are read straight
      from `extensions.lms`; `validate.ts:1509–1560` re-declares the target list
      and the sheet-tab helpers on purpose. Extract one interface — plan,
      directory, push, check, assignment link — with Canvas and Sheets as its
      first two implementations, and let the validator ask the registry instead
      of copying it. Moodle (INT-7) then becomes one new file. Shares its ledger
      half with INT-2 and should be done with it. `L` · depends: INT-1
- [x] **MOD-3a** One road for grade arithmetic in the pane (2026-10-15).
      `server/students.js` recomputed weighted standing beside `gradebook.ts`;
      it now reads `finalRange(payload, student)` from `gradebook.ts`, which
      derives floor, ceiling, open and pace from the payload's own `totals`
      (kept out of the payload, which the golden fixtures hold to Python). The
      two hand-kept assessment-type tables (`students.js`, `grading-view.js`)
      had drifted — one listed `homework`/`lab`/`midterm`/`final`, which the
      model never allows, the other lacked `oral_defense` — and are now
      `ASSESSMENT_KINDS` in `src/assessment-kinds.ts`, keyed by the model's
      `AssessmentType`. Tests: `test/final-range.test.ts`.
- [x] **MOD-3b** One road for writes from the pane. Some spawn `ainar`, others
      call core functions in-process (`grading-writes.js`, `plan-writes.js`).
      Pick one per kind of write and say why; the record-edit path is likely
      the right one for small field edits, the CLI for anything that pushes.
      `S`–`M` · depends: —
      *Done 2026-10-16.* The rule is the header of
      `plugins/dsh-professor-pane/server/run-record.js`: a field of a record
      goes through `record-edit.ts` in process; anything that reaches past
      this machine or runs long spawns the CLI; a file that is not a record is
      written by the module that owns it. The four run-record writers that
      opened `version.yaml` with their own YAML code (`lms-writes.js` ×3,
      `grading-writes.js`) now go through `editRunRecord` — byte-identical
      output on copies of the real and the sample record, and the grading
      smoke test's final record identical but for timestamps. Two findings:
      clearing a key under an absent `extensions` threw — `clearIn` now
      guards it; and re-emitting the document re-wraps long lines. *Closed
      2026-10-16:* `editRecords` now splices only the changed values into the
      original text (`spliceEdits`), proved by reading back and by comment
      lines, else the whole document as before. On the real `version.yaml`
      the "~40 lines" was a positional count (every line after an insert
      counted); by a real diff it was already only the edit's lines. The
      re-wrap was real in the course's other hand-written files: one nested
      set on copies of `concepts.yaml` went from 307 changed lines to 2,
      `modules.yaml` 64 → 2, `outcomes.yaml` 27 → 2.
- [ ] **MOD-4** A command registry for the CLI. `bin/ainar.ts` is ~4,900 lines:
      a hand-written `HELP` string and a 46-case `switch` with whole subsystems
      inline (`defence` ~690 lines, `scans`, `roster`, `publish`,
      `import-paper`). Each command becomes a module exporting its name, help
      and `run(args)`, as `lms`, `connections` and `sync` already half do; help
      is generated from the registry. The same move for the pane's `index.js`
      (~75 `if (path === …)` branches, integration setup and the defence flow
      inline) — a route table of handlers in `server/`. Only three tests spawn
      the CLI today; the registry is where a smoke test per command becomes
      cheap. `L` · depends: —
      *The pane half is done (2026-10-16):* `server/router.js` is the table,
      the routes are `server/routes/<area>.js`, and `index.js` is the plugin
      plus a dev reload, so a server edit needs no harness restart. The CLI
      half is open.
- [ ] **MOD-5** One collection registry. A new record type is edited into
      `model/*.ts`, `bundle.ts` `COLLECTION_SCHEMAS`, `loader.ts` `COLLECTIONS`,
      `schema.ts` `SCHEMA_MODELS`, `validate.ts` `ID_FIELDS`, `sqlgen.ts`,
      `sql/schema.sql`, and the vendor JSON Schema by hand — which already
      drifts from zod (`vendor/datalayer/schema/README.md`). One declaration
      per collection (model, file globs, id field, table) from which the rest
      derive, and `ainar schema` able to regenerate the vendor JSON. **Lands
      before the loader half of [STORAGE §10](STORAGE.md#10-where-the-code-differs-today)**
      (`approval` on Concept/Module, `generated.yaml`, `publications`,
      `provenance` everywhere), since each of those is otherwise another
      eight-place edit. Sync targets have the same shape in miniature —
      `RUNNABLE_SYNCS` in `validate.ts:1689` copies `sync/command.ts`, and
      `sync/registry.ts` hard-codes Canvas and Sheets — and fold into MOD-2's
      registry. `M` · depends: —
      *Registry done 2026-10-16:* `ainar-node/src/collections.ts` declares
      each collection once — model, files, id field, entity name, whether an
      agent may write it — and `bundle.ts`, `loader.ts`, `schema.ts`,
      `approval.ts` and `validate.ts` derive their tables from it under the
      names they always had. The two id tables had drifted; the duplicate
      check now covers `rubrics`, `item_models` and `item_responses` too
      (neither course has duplicates). Golden, the 98 mutations and
      `validate` on both courses unchanged; `test/collections.test.ts` holds
      the registry to the models and the vendor files. **Still open:** the
      vendor JSON regeneration (`ENTITY_NAMES` is the half `ainar schema`
      needs; the envelope and `preference_profile` are not done), and
      `sqlgen.ts`/`schema.sql`, which stay hand-written by design.
- [x] **MOD-6** One shape for the pane's roads (2026-10-25). Canvas and the
      grade sheets each had their own preview, send, staleness and errors,
      and Sync all sent from the pane's constantly refreshed Canvas check, so
      a Send during a background check or after a reload of `server/` was
      refused. Now a road is an object with `plan` (read only: preview, keys,
      snapshot), optional `recheck` and `send`; `server/roads.js` holds the
      rules once — two presses, only the previewed keys, one send per preview
      within 15 minutes (`server/previews.js`), `again: true` and Preview
      again otherwise, and a road that writes only into the run may run in
      one press. `canvasRoad` (`server/canvas-sync.js`) and `sheetRoad`
      (`server/syncs.js`) plug in; `/api/roads` replaces `/api/sync-all` and
      `/api/canvas/sync-all`; a sheet's send re-plans and goes only if the
      plan matches the preview, since `sync run` cannot be given keys. On the
      page, `client/road-flow.js` (`useRoad`, `RoadFlow`, `RoadResults`)
      draws Sync all, the Canvas card's Sync all and the sheet card. "Keep
      AINAR" on one Canvas difference sends from its own snapshot too.
      Telegram and GitHub stay publications in Publish, by design: one
      composed item per send, nothing on the far side to compare, and Sync
      all must never post or open one (the header of `server/roads.js`).
      Tests: `test/roads.test.mjs`. **Left:** Canvas's per-assessment marks
      push (`/api/canvas/marks`) and definition push (`/api/canvas/assignment`)
      still keep their preview on the page, not as a server snapshot; moving
      them makes each a road keyed by assessment. MOD-2's LMS adapter is the
      CLI side of the same seam.

## E34 · Long work in the background and queued, and pages that open at once — no `FUTURE.md` section yet

> **Rank: before the next exam pile.** Proposed 2026-10-22. Reading a pile of
> scans (`scans read` + `scans record`) and transcribing recorded defences
> (`defence batch transcribe`) each hold one HTTP request open for up to 30
> minutes (`routes/scans.js:69`, `routes/defence.js:93`, through `runScans`
> in `server/actions.js`). The server itself is not blocked — the CLI is an
> async child process — but the *page* is: the scans view sets `busy` and
> every other step's button goes dead (`client/scans.js:31`), the defence
> batch dialog cannot be closed while it runs (`client/upload.js`), and a
> reload or a second tab forgets that anything is running. What actually
> keeps two writers apart today lives only in that client state; the server
> holds no lock. Separately, pages in the pane are slow to appear after a
> click, cause not yet measured. Added 2026-10-22: work that conflicts waits
> in a queue rather than being refused, and the runner accepts only known
> kinds of job from the pane (JOB-8 – JOB-11).

- [x] **JOB-1** What is secured, written down. One table: every pane action
      that writes the private folder or the run's records, what it rewrites
      (one student's transcript, the whole plan, `version.yaml`, a take), and
      what keeps a second writer out today — client `busy`, the placements
      queue (`client/scans-queue.js`), nothing. Mark which pairs really
      conflict (read vs. apply rewriting the same plan) and which are only
      blocked because the button shared a `busy` (read vs. opening the
      grading cards, vs. another assessment's pile, vs. the gradebook). This
      decides JOB-2's lock keys. `S` · depends: —. Done 2026-10-30 as
      [`docs/JOBS.md`](docs/JOBS.md). Locks go per *store*, not per action
      (`pile:RUN:A`, `records:C:COLLECTION`, `ledger:RUN`, …), taken all at
      once; split `scans read` from `scans record` so the 30 minutes hold
      only the pile. The course's `records/*.yaml` are shared by every
      pile and run, and the sync ledger is held whole across network calls —
      the widest window. Four bugs found on the way (Canvas link args,
      publish dropping its ledger entry, Sync all sending twice, batch
      transcription not re-checking consent), listed there.
- [x] **JOB-2** A server-side job runner. `POST` starts the job and returns a
      job id at once; the CLI child runs on in the harness process; `GET
      /api/jobs` lists running and recent jobs with their progress and
      output. Locks are per key from JOB-1 (e.g. `scans-plan:<run>:<assessment>`,
      `defence:<run>:<assessment>`), held by the server, so a second tab or a
      reload sees the same lock and a conflicting press is refused with
      "Reading is running for Quiz 1" instead of being raced. `M` · depends:
      JOB-1. Done 2026-10-31: `server/jobs.js`, its table on `globalThis` so
      a live reload keeps running jobs and their locks; `GET /api/jobs`,
      `/api/jobs/ID`. Background: `scans read` (holds `pile:RUN:A`, takes
      `records:C:item_responses` only for the record) and sending a defence
      batch (`defence:RUN:A:S` per placed student). Inline, waiting on each
      other and refused by a background holder: scans assign/apply, defence
      batch plan/apply. The desk's voices, split and override are refused
      for a student being transcribed; consent, a recorded answer and the
      next question are not. The Scans view picks up a read already running
      on opening; the batch dialog shows the job's output as it runs. Not
      yet keyed: the other `records:*` writers (grade decide, defence mark,
      sheet run), the ledger, reports.
- [x] **JOB-3** Progress, not a spinner. `scans read` and `defence batch
      transcribe` print a line per student/take; the runner turns those into
      *12 of 48 read* and the pane shows it in the step strip and the
      navigator, and on reopening the page. Finished jobs say what they did
      (the same `readSummary`) and bump the revision so the views refresh.
      `S` · depends: JOB-2. Done 2026-10-31: `scans read` now opens with the
      count ("reading 48 … paper(s)"); a job declares a total and a per-line
      pattern and the runner counts whole lines. The Read step and its button
      say "12 of 48 read"; the batch dialog heads its output with "3 of 9
      transcribed so far"; the navigator has a Working section (running
      jobs with their count, finished ones for 15 minutes with what they
      did), polling `/api/jobs` only while one runs. The revision carries
      job counters per area — `jobs` on a start or finish, `scans` or
      `defence` on a finish — never per line, so a running read does not
      redraw the pane each poll.
- [x] **JOB-4** The pane un-blocked. Only the presses JOB-1 marks as
      conflicting wait for a running job; everything else — other steps,
      grading cards, another assessment, other pages — stays usable. The
      defence batch dialog closes while transcription runs on. The live
      per-take transcription on the desk (`routes/defence.js:352`) stays
      inline: it is seconds, and the desk needs the text back. `S` · depends:
      JOB-2. Done 2026-10-31: a running read is no longer the Scans view's
      `busy` — it holds only its own pile's writes (read, apply, the review,
      placing papers), with a line saying so; the Grade view, other piles and
      other pages stay usable, and the view follows the read only while its
      pile is shown, finding it again on return. The batch dialog closes and
      Escapes while sending runs on; opened again, it finds the send, its
      assessment and its count. Plan, file and quote still hold the dialog
      for their seconds. Checked in the v1 harness that the views render;
      the running state was exercised through the router, not by eye.
- [x] **JOB-5** Survive a restart. A job's state is kept on disk under
      `~/.ainar/jobs/`; a harness restart marks a running job as interrupted
      (its partial transcripts are already on disk — `scans read` writes per
      student) and offers "continue", which re-runs only what is missing.
      Cancel kills the child. `S` · depends: JOB-2. Done 2026-10-31: each
      background job is a file in `~/.ainar/jobs/` (`AINAR_JOBS_DIR`), saved
      on start, every few seconds while it prints, and on finish, with the
      harness's pid; a new harness marks one whose harness is gone
      `interrupted` and leaves a live second harness's alone. The background
      kinds are one table, `server/job-kinds.js`; Continue (`POST
      /api/jobs/ID/continue`) starts the same kind with the same parameters,
      once, for an interrupted, cancelled or failed job, and the commands
      themselves skip what is done. Cancel (`POST /api/jobs/ID/cancel`) kills
      the child; a cancelled read is not recorded. Before Cancel could exist,
      transcripts, `reading.json`, defence sessions and `records/*.yaml` are
      written whole (`ainar-node/src/write-file.ts`: tmp + rename). Cancel
      and Continue are in the Scans view and the batch dialog; the navigator
      names a cut-short job's state.
- [x] **JOB-6** Measure why pages load late. Time each page from click to
      drawn: the server-side cost of each `/api/*` read (bundle load and
      validation per request, `loadedRun`, scans status walking the private
      folder, `lms check` on Gradebook open), the client waiting on more than
      one fetch in series, and the revision tick refetching everything. A
      table of the five slowest, with the cause of each. `S` · depends: —.
      Done 2026-11-01 as [`docs/PANE-SPEED.md`](docs/PANE-SPEED.md), with
      `plugins/dsh-professor-pane/test/reads-timing.mjs` to measure again.
      Slowest: Sync's first visit 7.8–10 s (waits for the ~30 s Canvas check
      the pane starts on opening, then a 15-read refetch because every tag
      bumps `"*"`); Students 0.7–1 s (a 5.5 MB page rebuilt per request);
      Files 0.8–0.9 s and Scans 0.6 s (`keptScanPiles` exists but they call
      `scanPiles`); Today 0.4–0.66 s (11 walks of `courses/` per request,
      20 ms each on OneDrive); the sidebar 175 ms on every change. No page
      waits on reads in series.
- [x] **JOB-7** Fix what JOB-6 finds. Likely candidates: cache the loaded
      bundle per run keyed by file mtimes instead of reloading per request;
      draw the page from the last answer while the fresh one loads
      (stale-while-revalidate, as `client/data.js`'s watcher half does);
      fetch a page's reads in parallel; move anything that calls out
      (`lms check`) behind the page, not in front of it. Target: a page
      shows something within 300 ms of the click. `M` · depends: JOB-6.
      Done 2026-11-01, measured in [`docs/PANE-SPEED.md`](docs/PANE-SPEED.md)
      *After JOB-7*, every answer byte-identical: the pane's course store
      watches the course folder instead of walking it per load (Today 380 →
      185 ms server, sidebar 178 → 90); Files and Scans kept per private-files
      fingerprint (750 → 57, 570 → 75); the class list's defence reads,
      standing profile and shared answers kept (Students 490 → 200); a Canvas
      check moves `canvas` only when its answer changed (no refetch storm
      every five minutes). Every place now shows content within 300 ms
      except **Students, 560–710 ms**: the browser taking in its 5.5 MB page.
      Sending the class without every student's whole panel is left for a
      task of its own.
- [x] **JOB-8** Queued, not refused. A press that conflicts with a running job
      (JOB-1's lock keys) joins that key's queue instead of being turned away:
      *Apply placements — waiting for Reading (Quiz 1)*. Jobs on one key run
      one after another in the order pressed; jobs on different keys run side
      by side up to a cap (default 2 CLI children, so two piles do not fight
      for the machine or the model's rate limit). The queue is in the job
      page and the navigator: waiting, running, done, with cancel on a
      waiting job and on a running one. Replaces JOB-2's "refused" for
      everything except a press of the very job that is already queued,
      which is a no-op. `M` · depends: JOB-2. Done 2026-11-01 in
      `server/jobs.js`: a press is never refused. It waits in one queue, in the
      order pressed, and a later press does not jump ahead on a key that an
      earlier one wants. A running job's later key (a read's records file)
      goes to the front of the queue, so it cannot deadlock. Background jobs
      use up to `AINAR_JOBS_CAP` slots (default 2); inline ones are not
      counted. An inline press that would wait behind a long job is answered
      with the job (`queued`) and followed like a background one, by the
      placement line, Scans and the defence dialog. A job says what it waits
      for (`waitingFor`). The navigator's Working list shows the queue oldest
      first, with × on a waiting job and on a running background one. A
      waiting job that is cancelled never starts. Only the desk's edits still
      refuse (`refusal`), as JOB-1 pair 8 says. The Scans tab still disables
      its own presses while its pile is being read; the queue shows up from
      the Students view, between piles at the cap, and in the defence dialog.
- [x] **JOB-9** The queue survives. Waiting jobs are written to
      `~/.ainar/jobs/` with the running ones (JOB-5), so a restart resumes
      the queue in order rather than dropping it; a job whose inputs changed
      while it waited (the plan it would apply was rewritten) is held with
      the reason in words, not run on stale data. `S` · depends: JOB-5, JOB-8.
      Done 2026-11-01: a waiting job is saved as soon as it queues. After a
      restart, the queue a dead harness left is queued again on its
      workspace's first request (`resumeSaved`, called from the router),
      in the order pressed and under the same ids, so a page following a
      job still finds it. A short job brought back is `queued`: nobody is
      waiting on its request any more. A kind declares `inputs`, which is
      read when pressed and again when let in. Placing and applying watch
      the pile's layout (files, checksums, page splits; `student:` and
      `resolved:` don't count). Filing and transcribing watch the
      recordings plan, which is also where transcribe's lock keys come
      from. A job whose inputs moved ends `held`, with the reason, and
      Continue runs it on the plan as it is now. A job with nothing ahead
      of it is never held.
- [x] **JOB-10** Secured: only known work, only from the pane. The runner
      takes a job *kind* from a fixed table (`scans-read`, `scans-record`,
      `defence-transcribe`, `sync-tick`, …) with checked arguments, never a
      command line, so nothing a page, a file or the assistant writes can
      start an arbitrary process. `POST /api/jobs` needs the pane's per-start
      token and a same-origin request; a job runs with the harness's own
      sandbox roots (see the DSH note on fixed roots) and writes only under
      its run's folders. Kinds that send anything students see (Canvas push,
      publish, Telegram) are not queueable at all — they stay the professor's
      press, as BGS-7 holds for background sync. Every job's start, finish,
      cancel and who pressed it go to `records/events.yaml`. A test fails if
      an unlisted kind or a send kind is accepted. `M` · depends: JOB-2.
      Done 2026-11-01: `server/job-kinds.js` `KINDS` is the table. It holds
      `scans-read`, `scans-assign`, `scans-apply`, `defence-batch-plan`,
      `defence-batch-apply` and `defence-transcribe`. Each kind checks and
      cleans its parameters and builds its own command line. Every press,
      Continue and restart resume goes through `startKind`, which refuses
      a kind not in the table (`__proto__` included), the send kinds
      (`SEND_KINDS`) and bad parameters. A test fails if a route calls
      `startJob` directly. Presses that start or stop work (scans read,
      assign and apply; defence plan, apply and send; cancel and continue)
      need a same-origin request (`Sec-Fetch-Site`, and `Origin` matching
      `Host`, so a document in the sandboxed frame, whose origin is "null",
      is refused) and the per-start token from `GET /api/jobs/token`. The
      client fetches the token again once if the harness has restarted.
      Checked in the browser pane against the real course: a press without
      the token is refused, and one with it goes through. Started, finished
      and cancelled go to the run's course `records/events.yaml` as
      `job_*` events with kind, parameters, state and `pressed_by`.
      *Not done:* `sync-tick` waits for BGS-2/JOB-11, and `scans-record`
      runs inside `scans-read`. "Writes only under its run's folders" is
      true of the kinds' commands, which are each given the run id, but
      nothing enforces it at the file system. A local process that forges
      the headers and reads the token gets past the guard. Against that,
      the guarantee is the table: it can still only start known work with
      checked parameters.
- [ ] **JOB-11** One runner for everything long. Background sync's tick
      (BGS-2/BGS-3) and E18's scheduled digest enqueue into this runner as
      ordinary jobs instead of keeping a scheduler and a lock of their own,
      so a scheduled tick and a professor's press on the same run wait for
      each other. `S` · depends: JOB-8, BGS-2

## E35 · Exam grading as one designed process, upload to close — no `FUTURE.md` section yet

> **Rank: after E34, before the next exam pile.** Proposed 2026-10-22. Every
> piece of grading an exam exists (E28, E29, integrity cases, exam reports,
> the Canvas push), but the process they make up is written down nowhere. The
> Scans view's seven-stage strip — identify, match, read, rubric, grade,
> approve, canvas — is a hardcoded array (`stagesOf`, `server/scans.js:160`)
> with a `switch` for the headline (`nowOf`, `:266`). Importing the questions,
> checking reads, moderation, reports, feedback and integrity sit outside it,
> and the assistant learns the order from prose in three skills
> (`import-assessment`, `grade-scans`, `grade-batch`).
>
> **The process, as proposed.** Nine stages, each with an owner, what it
> reads, what it leaves behind, and what counts as done:
>
> | Stage | Who | Done when |
> |---|---|---|
> | 1 Intake | professor uploads; assistant names the assessment and variants | the pile is filed under an assessment the professor confirmed |
> | 2 Paper | assistant (`/import-assessment`) | items and key exist, accepted |
> | 3 Split & match | pane; professor at the Match desk | every paper is placed or set aside |
> | 4 Read | pane job (E34) | every placed paper has a transcript |
> | 5 Check reads | professor, low-confidence answers only | no answer below the threshold is unconfirmed |
> | 6 Rubric | assistant proposes (GRA-11); professor picks | each question has an accepted rubric or is points-only |
> | 7 Mark | professor, by question, over the assistant's groups | every answer has a `professor_decision` |
> | 8 Moderate | professor (a second marker once E20 exists) | the sample is reviewed, borderlines looked at |
> | 9 Release | pane, previewed | gradebook, Canvas, reports and feedback sent, or held on purpose |
>
> Integrity is a **side lane**, open from any stage, never a step in the line:
> opening a case holds that one student's mark and nothing else. **Close**
> after release feeds item analysis to E24's question bank and notes to
> `/course-reflection`.
>
> **Going back is part of the design.** A misread corrected at stage 5 after
> marking, or a rubric changed at stage 7, marks every later result that
> depended on it as stale, and the strip shows the earliest stale stage — it
> does not pretend the line only runs forward. GRA-13 already does this for
> rubric changes inside one view.
>
> **The press stays honest under bulk.** Review of AI output is weaker than it
> looks: expert reviewers accept wrongly harsh decisions more readily when told
> an AI made them, and errors are missed more when many answers are reviewed at
> once (both under Sources in WF-1). "Accept all" stays (decided 2026-10-02),
> but stage 8 is where that is paid for.

- [x] **EXM-1** The process written out: the table above as a page in `docs/`,
      every stage with its CLI command, pane route, skill, records read and
      written, and done-rule, taken from what the code does today. Corrections
      to the table come from writing it. Done 2026-10-22:
      [`docs/EXAM-GRADING.md`](docs/EXAM-GRADING.md). It corrects three
      things: Mark is one stage (the strip's Grade and Approve finish on the
      same press); Paper must gate Read (Read passes with zero expected
      answers); "done" must mean released — the strip ends on a clean Canvas
      ledger whatever reports, feedback or open integrity cases say. `S` ·
      depends: —
- [ ] **EXM-2** Stage 5, Check reads: a queue of the answers `scans read` was
      least sure of, sorted by confidence, each card with the crop (GRA-6) and
      the text, confirm or fix (GRA-7). The strip does not reach Rubric until
      the queue is empty or the professor skips it on purpose. `M` · depends:
      GRA-6, GRA-7
- [ ] **EXM-3** Stage 8, Moderate. A sample drawn by the pane — the top and
      bottom of each question's spread, every paper within a point of a grade
      boundary, every group accepted in bulk — shown **without** the
      assistant's suggestion first; the professor marks, then sees the
      suggestion and where they disagree. Recorded as the moderation of that
      assessment, with the disagreement rate. `M` · depends: GRA-8
- [ ] **EXM-4** A harsh-mark check before release: every answer the
      professor scored below the assistant's group suggestion *and* below the
      group's mean is listed once, since that is the error reviewers miss
      most. `S` · depends: EXM-3
- [ ] **EXM-5** Stale stages: a change upstream (transcript, rubric, key,
      variant) marks dependent decisions stale, and the strip and the Grade
      view say which and how many. Re-mark in one press, as GRA-13 does for
      rubrics. `M` · depends: WF-3
- [ ] **EXM-6** Release as one previewed stage: gradebook diff, Canvas plan,
      reports and feedback drafts (GRA-9) side by side, sent together or
      each held. Folds in GRA-8. `M` · depends: GRA-8, GRA-9
- [ ] **EXM-7** Close: per-item difficulty and discrimination to E24, the
      moderation numbers and the rubric changes to a dated note
      `/course-reflection` reads. `S` · depends: EXM-3, E24
- [ ] **EXM-8** `decision` Which stages a course may turn off (Check reads on
      an all-choice quiz, Moderate on a 5% quiz), and whether moderation can
      ever be skipped on a final exam. · depends: EXM-1
- [ ] **EXM-9** Re-expressed in E36: exam grading is the first process the
      definition carries, and the Scans strip is drawn from it. `M` ·
      depends: WF-3

## E36 · Every process as data, drawn by one UI and read by the assistant — no `FUTURE.md` section yet

> **Rank: research first, then E35 as the first case.** Proposed 2026-10-22.
> The pane runs at least nine multi-step processes — exam grading, oral
> defence, homework forks, roster and Canvas syncs, publish, term planning,
> materials, onboarding, course readiness — and none shares machinery: the
> Scans strip is one hardcoded array, the defence desk keeps a local `phase`,
> readiness is a checklist, the rest are a button and a route. Each new
> process means a new strip, a new "what's next" headline, and another
> paragraph of order inside a skill for the assistant to follow.
>
> **What the research says, short.** WF-1 writes it out with sources.
>
> - *Fixed flow or case.* BPMN models predictable work as a flowchart; CMMN
>   models knowledge work as a **case** — a case file, tasks that become
>   available when their conditions hold, and discretionary tasks the worker
>   chooses at run time. Teaching is the second kind: the professor decides
>   the order more often than the process does. So the model is a case file
>   (the run's records) plus stages that *become available*, not a line
>   that forces the next box.
> - *State is derived, not stored.* Statecharts (XState) are the clean way
>   to drive a stepper UI, but storing "current step" beside the records
>   would make a second truth. The stage is computed from the records, as
>   `stagesOf` does and as "approval is a field" decided for drafts.
> - *Long waits on a person.* Durable-execution engines (Temporal; LangGraph's
>   `interrupt`; Cloudflare Workflows' approvals) pause a run until a human
>   answers and survive restarts. Here the wait is already durable — it is
>   the files — so only the long machine steps need a runner, which is E34.
>   No engine is adopted.
> - *Where the human goes.* Put a checkpoint where the cost of an error is
>   higher than the cost of a person; route by confidence so only the unsure
>   cases are reviewed; review in groups with bulk actions; record what the
>   AI proposed, what the person changed, and who pressed. E28 already
>   does all four for marks; the definition makes them a property of every
>   process.
> - *AI-drawn interfaces.* Generative-UI specs (A2UI, carried over AG-UI)
>   let an agent describe a view in JSON that the app renders from its own
>   component catalog, validated before it is drawn. The safe half of that
>   applies here: the assistant may *propose* a process or a view as data
>   against a schema; it never writes pane code or HTML.
>
> **The line does not move.** A process definition says who acts at each
> stage. It never makes an assistant stage write a `professor_decision`, and
> it never runs an outward step (Canvas, Telegram, a report) without the
> professor's press. The definitions live in the harness, not in a course
> workspace.

- [x] **WF-1** Research note in `docs/`: BPMN vs CMMN and case management,
      statecharts for UI flows, durable execution and human waits (Temporal,
      LangGraph interrupts, Cloudflare Workflows), human-in-the-loop review
      patterns and approval fatigue, automation bias in AI-assisted grading,
      university marking and moderation practice (blind vs open second
      marking, check marking, sample moderation), and generative-UI specs
      (A2UI/AG-UI). Each ends with what it means for this harness. Sources
      cited. Done 2026-10-22: [`docs/WORKFLOWS.md`](docs/WORKFLOWS.md) —
      a case, not a flowchart; state computed, never stored; no workflow
      engine; bulk acceptance owes a blind sample. `S` · depends: —
- [ ] **WF-2** The schema: a process is YAML in the harness
      (`ainar-node/processes/<id>.yaml`) with stages, each giving `actor`
      (`pane` | `assistant` | `professor`), `available_when` and `done_when`
      as predicates over the run's records and private folder, `action` (a
      CLI command for the pane, a `/skill` prompt for the session, a view to
      open for the professor), `gate` (needs a press), `outward` (leaves the
      machine), `optional`, and what makes a later stage stale. Side lanes
      and discretionary stages are first-class. A JSON Schema validates it.
      `M` · depends: WF-1
- [ ] **WF-3** The engine: one function `processStatus(run, process, scope)`
      returning each stage's state (unavailable, available, running, waiting
      on whom, done, stale) and the one headline "now" — the general form of
      `stagesOf` and `nowOf`. Golden test: on the CSS-4007 Quiz 1 run it
      gives the same strip `stagesOf` gives today. `M` · depends: WF-2
- [ ] **WF-4** One strip component in the pane, drawn from WF-3, used by the
      Scans view first and then by any process: stages, the "now" card with
      its action, side lanes, stale markers, and where a running job (E34)
      is. `M` · depends: WF-3, JOB-2
- [ ] **WF-5** The assistant reads it: an MCP tool `process_status` on the
      course model, so a skill asks "where is this assessment and what is
      mine to do" instead of carrying the order in prose. The skills keep
      the judgement and lose the sequence. `S` · depends: WF-3
- [ ] **WF-6** Every stage waiting on the professor, across every process
      and run, feeds one list — the same list as E15's to-do and
      `/action-inbox`, and E18's notices. `M` · depends: WF-3, E15
- [ ] **WF-7** Port the others one at a time, each a definition plus a
      golden test, retiring its ad-hoc state: oral defence, homework forks,
      publish, roster sync, term planning, onboarding, readiness. Stop when
      one does not fit, and change the schema rather than special-casing.
      `L` · depends: WF-4
- [ ] **WF-8** Per-course settings, not per-course files: a course turns
      optional stages on or off (EXM-8's answer, double marking once E20
      exists) from the pane. The professor never edits YAML. `S` · depends:
      WF-7
- [ ] **WF-9** The assistant drafts a process: told "for the project I want
      a proposal, a check-in, a demo and peer review", it writes a definition
      against WF-2's schema, validated before it is shown, drawn as a strip
      for the professor to accept. Generate, validate, then draw — never
      code. `M` · depends: WF-7
- [ ] **WF-10** `decision` Whether a process definition belongs to the
      harness only, or a course may carry its own once WF-9 exists. · depends:
      WF-9

---

## E37 · Today: the landing, and every action with one home — no `FUTURE.md` section yet

> **Rank: high — it is the first screen.** Proposed 2026-10-23 from
> [`docs/PROFESSOR-JOURNEY.md`](docs/PROFESSOR-JOURNEY.md) §10–§11, which
> lists the portal's ~50 actions and where each should start. The centre opens
> on a chat's empty page; the professor's three questions on arrival — *where
> are we, what is waiting on me, what goes out next* — are spread between the
> navigator and places they have to open.
>
> **The shape.** Sorted by what triggers them, the actions fall into four
> kinds: the calendar (~20%), something waiting (~30%), curiosity (~30%),
> rare setup (~20%). So the landing is **Today**, three bands and nothing
> else:
>
> - **Now** — this week, today's meetings, the next thing due or going out;
>   its content changes with the phase of the term.
> - **Waiting** — one list across every kind, ordered by urgency, with snooze.
> - **Pulse** — counts that open a place: concepts below threshold, concepts
>   with no evidence, the hand-in rate, and the **sync strip**.
>
> Every action has exactly one home — a week, an assessment, a student, the
> concepts, or Course settings. Today never hosts an action; it surfaces one,
> as a link into its home, when its trigger fires. The chat's field at the
> foot of every place becomes a **command field**: it matches actions and
> objects first and hands anything else to the assistant with the place as
> context.
>
> **The line does not move.** Today and Pulse only read. Nothing outward runs
> without the professor's press after a preview; the sync rules stay in
> `ainar sync`. The Concepts grid is private, follows Names / Pseudonyms, and
> never reaches a page a student sees.

- [x] **HOME-1** The `today` document: one host read that assembles what the
      navigator, `action_inbox`, `week-status`, the syncs document and
      `class_progress` totals already carry. It picks fields and computes no
      new figure, as `/api/navigator` does. Done 2026-10-23:
      `server/today.js` behind `GET /api/today` — Now (the navigator's week,
      next due, the phase from the run's dates), Waiting (week gaps this week
      and next, suggested marks, held papers, unsure sync rows, Google
      reconnect, drafts by collection, open integrity cases, class signals —
      one urgency order), Pulse (concepts under Evidence's 60%, concepts with
      no evidence, the last hand-in, one sync chip per service). Each band
      fails alone. `M` · depends: —
- [x] **HOME-2** Today as the landing: the centre opens on it, not on the
      empty chat page; the chat's field stays at its foot. Done 2026-10-23:
      `client/today.js` as course mode's first view and the navigator's first
      place; a chat with nothing asked in it opens on Today once per session
      (`pane.js`), a chat with messages stays a chat. Every row and tile opens
      its place — Grade and Scans over course mode, the rest as views.
      Since RIBBONS R10 (2026-10-23), × and Escape return to Today from any
      other place and close course mode only from Today. `M` · depends:
      HOME-1
- [x] **HOME-3** The phase, computed from the run's dates and records, never
      stored: *before term* (Now is a readiness list — T1, T4, T7),
      *teaching* (this week), *closing* (the close checklist, EXM's Close at
      run level), *after* (reflection). Done 2026-10-23, with *closing* and
      *after* as one phase: after the end date Now is the close checklist,
      with reflection and archiving as its last two lines. `readinessOf`
      (outcomes, concept map, every week a topic, every assessment dated and
      weighted, week 1's slides, class list, Canvas) and `closingOf` (every
      mark decided, marks in Canvas, integrity settled, papers placed,
      drafts settled; reflect; archive) in `server/today.js`, tested in
      `test/today-phase.test.mjs`. Each open line opens its place or fills
      its skill into the field. `?today-phase=before|after` on the page's
      address previews either, marked as a preview. `S` · depends: HOME-1
- [x] **HOME-4** Waiting as one list across kinds — marks suggested, papers
      held, drafts, states marked `needs_review`, unsure sync rows, expired
      accounts — in one urgency order: overdue → due today → blocks students
      → blocks the assistant → the rest. An item leaves when the records say
      it is done. Until WF-6 / TODO-6 exist it merges today's sources; then it
      reads them. Done 2026-10-23, in `server/today.js` (one document for
      Today's band and the Waiting place). Kinds now: week gaps this week and
      next, marks to decide, papers held, marks Canvas does not have, dated
      action items (the one kind that can be overdue; mark reviews left to
      "Decide marks"), unsure sync rows, Google reconnect, drafts, integrity
      cases, `needs_review` states, class signals. `M` · depends: HOME-1
- [x] **HOME-5** Snooze: "not until <date>" on a waiting item, kept with the
      run's private state, not on the record. Not TODO-10's postpone, which
      moves a date students see. Done 2026-10-23: `server/snooze.js`,
      `~/.ainar/pane/<RUN>.json` (STORAGE §7), `POST /api/today/snooze`.
      Tomorrow / Next week / a date; the item comes back on its day by
      itself; Today says how many are snoozed. `S` · depends: HOME-4
- [x] **HOME-6** The sync strip: one chip per service (Canvas, Sheets,
      GitHub, Telegram) — last run, direction, waiting count, an expired
      warning — from `server/syncs.js`. **Sync all** opens one preview of
      every road, grouped by service and direction, then one Send for
      everything outward, through `ainar sync … --confirm`. BGS-4 makes
      "last run" true without a press. Done 2026-10-23: the strip is on
      Today (HOME-1). `server/sync-all.js` behind `POST /api/sync-all` asks
      Canvas (`canvasSyncAll`'s fresh check) and every grade sheet (`sync plan
      --json`, the downloaded copy when Google cannot be read) at once, and
      answers *comes in* / *goes out — students see it* / *left for you* /
      *not in Sync all*; one Send does the previewed Canvas rows and the
      sheets that move. Starter repositories, announcements and hand-ins
      stay per item and are named as such. The preview was run on CSS-4007
      (9 s); **the Send has not been pressed** — it would send 107 marks.
      `M` · depends: HOME-1
- [x] **HOME-7** Sync out of settings: Course settings keeps connect,
      reconnect and which roads exist; Preview / Run / the waiting rows move
      to the view the strip opens. Course mode's header line opens the same
      view. Done 2026-10-23: course mode's **Sync** view (also a navigator
      place) holds Sync all, Canvas differences (without their own Sync all),
      the class list, each grade sheet's Preview / Run and the names to
      confirm. The Canvas and Sheets cards say where it went and link there;
      without a Sync view to point at (`onOpenSync` absent) they draw their
      syncs as before. The GitHub card keeps its per-homework push — a
      publication, not a sync. `S` · depends: HOME-6
- [x] **HOME-8** The Concepts grid as the Concepts place: concepts down,
      students across, coloured by the six `concept_state` values, the
      evidence count in each cell, a row for `concepts_with_no_evidence`,
      filters by subgroup, week, state and low evidence. A cell opens the
      items and marks behind it. Check first that `class_progress` carries
      per-student cells; if not, extend it in `progress.ts`, not in the view.
      Done 2026-10-23: `class_progress` already carried them, so nothing in
      the model changed. `server/concepts-grid.js` (`/api/concepts-grid`,
      `/cell`) adds the teaching week, the subgroup and — in Names mode — the
      name; `client/concepts.js` draws it. On CSS-4007 no `concept_state` is
      recorded (0 of 5,427 cells), so the colour is the evidence's mean in
      the dashboard's five bands, a dot marks a recorded state, pale is one
      piece of evidence, dashed is none. Filters: All / To revisit (under
      60%) / Not assessed, week, subgroup, find a student. A cell opens each
      piece of evidence — assessment, criterion, score; a row opens the
      class's spread and who is under the line, with *Ask why*
      (`/find-gaps`) and *Plan a revisit* (`/prepare-lesson`); a column opens
      the student's concepts, weakest first, with *Write a report*
      (`/student-report`). Names / Pseudonyms and the drafts switch apply.
      `M` · depends: —
- [x] **HOME-9** Three doors into the grid: a student's column from Students
      (replacing `/student-dashboard` as the only way to see one student's
      concepts), a concept's row from a week's concept chip, and Evidence's
      week. Done 2026-10-23: *Concepts* in a student's opened row on
      Students; every concept chip on Teaching and All weeks (a word only
      under Preview as student); *By student* under a week's concepts in
      Evidence. All three are one message, `kind: "concepts"`. `S` ·
      depends: HOME-8
- [x] **HOME-10** The Pulse band: concepts under the threshold, concepts with
      no evidence, the hand-in rate of the last thing due, and the sync strip
      — each a count that opens its place. Done 2026-10-23, with HOME-1:
      *Concepts to revisit* and *Not assessed yet* open Concepts, *Last
      hand-in* opens the Gradebook, the sync chips and *Sync all…* open Sync
      (a refused sign-in opens settings). `S` · depends: HOME-6, HOME-8
- **E37 is done** (2026-10-23), all fourteen items. What it left open for
  others: UI-1's context packet (the command field still sends the place's
  words), WF-6 (Waiting reads its sources directly until the process engine
  exists), and BGS-4 (a sync's "last run" is only as fresh as the last
  press).
- [x] **HOME-11** The action catalogue as data: PROFESSOR-JOURNEY §9's table
      as a file in the harness — id, the words a professor would type, the
      home it opens, whether it is outward. Today and the command field read
      it, so an action's home is declared once. WF-2's stage `action` points
      into it. Done 2026-10-23: `shared/actions.js` — 42 actions by §9 id,
      each `{ open: request }`, `{ fill: "/skill {run} " }` or `{ press:
      publish | upload }`, `outward` marked; and `matchCommand`, tested in
      `test/actions.test.mjs`. Left out of §9: T3 (first roster import is
      the CLI's), T9 (no close yet), the per-item ones that are rows rather
      than places. `S` · depends: —
- [x] **HOME-12** The command field: the foot field matches the catalogue and
      the run's objects ("sync canvas", "week 7", a student, "release quiz
      3") as the professor types, Enter opens the match; no match goes to the
      session carrying the place as the context packet. Done 2026-10-23, with
      one change from the line above: **Enter opens a match only when what
      was typed names it exactly** ("week 7", "sync all", a full name);
      otherwise Enter asks the assistant as before, so a question that
      mentions a week is not hijacked. ↑ ↓ and a click choose any
      suggestion. Objects come from `/api/command-index` (weeks, students —
      names in Names mode only — assessments, concepts): a week opens
      Teaching on it, a student or concept the Concepts grid on them, an
      assessment its Grade view. A skill is filled into the field, never
      sent. The packet is still the place's words (UI-1 is open). `M` ·
      depends: HOME-11, UI-1
- [x] **HOME-13** The navigator: *Tasks* becomes *Waiting* and opens HOME-4's
      list in full; Course settings stays at the foot. Done 2026-10-23:
      Waiting · **Everything** (kind filters, snooze, the snoozed listed with
      their day) is its first part; Pending, Ready, Checklist and Unpublished
      follow it. The view's id stays `tasks`. `S` · depends: HOME-4
- [x] **HOME-14** `decision` Is Today a place in the navigator beside Weeks,
      or what course mode opens on when no place is asked for? Decided
      2026-10-23: both a place (first, above Weeks) and the landing of an
      empty chat; course mode's own default reading is unchanged. · depends: —

---

## E38 · How each student performs, in class and at home — no `FUTURE.md` section yet

> **Rank: high.** Proposed 2026-10-24. A student whose midterm and quizzes
> disagree with their homework is worth noticing for three readers, and each
> may see only their own part: the **professor** groups students by how they
> perform and watches them move; the **student** is encouraged against their
> own past, never against the class; and the professor alone sees the gap
> that *may* be outside help, with the evidence beside it and the existing
> defence and integrity flows as the only doors. The system never accuses.
>
> **One calculation, three views.** Each graded assessment becomes the
> student's class percentile, tagged with the assessment's **setting**
> (supervised or not), its concepts and its date: the *standing profile*.
> Raw marks are never compared — a hard midterm is hard for everyone.
> It is derived, never stored, so it cannot go stale; a `StudentSignal` is
> written only when the professor acts on what it shows.
>
> **General, not this course's.** Whether a quiz was sat in class or online
> in Canvas is the professor's fact per assessment, defaulted from type and
> delivery and asked where it cannot be: an exam is supervised, homework is
> not, a quiz is whatever its delivery says, or unknown until set.
>
> **Guards.** Work not handed in is left out of standing (it already has its
> own signal and would fake a gap); marks an integrity case holds or voids are
> left out; a gap needs at least two assessments on each side.

> **No side is trusted by default** (2026-10-24). Copying happens on exams
> too, and a student who copies on several of them inflates both sides and
> shows no gap. So the in-class/at-home gap is one lens, and the sharper one
> is by concept: each mark against the same student's other work on the same
> concepts, whatever the setting (STN-9), with paper exams checked directly
> for pairs who share answers (STN-10).

- [x] **STN-1** `Assessment.setting: supervised | unsupervised`, its default
      from type and delivery (`settingOf`), and `ainar assessment setting`
      to record it, one assessment or a whole type at a time. `S` · depends: —
- [x] **STN-2** The standing profile: per student, each graded assessment's
      class percentile with its setting, concepts and date; the supervised and
      unsupervised standings and the gap between them; `ainar standing RUN
      [--student S] [--json]`. Pseudonyms only. `M` · depends: STN-1
- [ ] **STN-3** Professor groups by readable rules — steady strong, steady
      struggling, stronger at home, stronger in class, rising, falling,
      uneven — each with its one-sentence reason; thresholds per course in the
      run's preferences. `M` · depends: STN-2
- [x] **STN-4** The pane: a scatter of supervised against unsupervised
      standing with the diagonal band, each student's trajectory across the
      term, movement between groups midterm to midterm, and a chip on the
      student row only when they sit outside the band. Asks "was this
      supervised?" the first time an assessment of unknown setting is graded.
      `M` · depends: STN-3. Done 2026-10-24 ahead of STN-3, on the Students
      place (`server/standing-view.js`): *In class and at home* above the
      list — the scatter coloured by side (`GAP_AT` 20 points after ties),
      who is stronger at home or in class, marks out of line (STN-9), pairs
      sharing answers (STN-10) — and the question for assessments of unknown
      setting, one answer per kind, written by `/api/assessment/setting`. On
      a row, a chip for the gap, for marks out of line, and for a pair that
      recurs; in the drawer the trajectory and the lines behind each chip.
      Left for STN-3: the groups, and movement between them.
- [ ] **STN-5** Concept disagreement: on the concepts grid, a cell marked
      where the concept's supervised and unsupervised evidence disagree.
      `S` · depends: STN-2, HOME-8
- [ ] **STN-6** *Stronger at home*, for the professor only: the gap beside
      what corroborates it (fork similarity ITG-1, hand-in timing, a defence
      outcome), and the doors that exist — draft defence questions on that
      work, open an integrity case. Acting writes a draft `StudentSignal`
      `performance_divergence`. Nothing of it reaches any student-facing view.
      `M` · depends: STN-3
- [ ] **STN-7** The student's view: strengths first, progress against their
      own earlier work, one next step tied to a concept; no percentiles, no
      class comparison, never the at-home gap. A draft the professor approves,
      sent with E21. `M` · depends: STN-2, E21
- [ ] **STN-8** The session reads it: `standing` in the MCP tools beside
      `student` and `class_progress`, so `/find-gaps` and `/student-report`
      can say *why* a student moved. `S` · depends: STN-2
- [x] **STN-9** Concept-aligned consistency: for each concept, the student's
      percentile on the items and criteria tagged with it, assessment by
      assessment; a mark is *out of line* when it stands far from the same
      student's other evidence on those concepts — a midterm strong where every
      homework on its concepts is weak, or the reverse. Item-level where items
      carry concepts, criterion-level where only the rubric does. Repeated
      across several assessments, it is the pattern a student copying on exams
      leaves, which the setting gap cannot see. Done 2026-10-24 at criterion
      level (item responses carry no approved scores yet): per concept, the
      percentile on the criteria tagged with it; a mark is set against at
      least two other assessments sharing its concepts, and is out of line at
      30+ points after ties. In `ainar standing`; on CSS-4007, 6 of 348 marks.
      `M` · depends: STN-2
- [x] **STN-10** Shared answers on paper exams: pairs of students whose
      recorded item responses agree more than chance, weighted by shared
      *wrong* answers (a rare wrong answer in common says far more than a
      common right one), and pairs that recur across several exams. Read from
      `item_responses` (`scans answers`); a pair is a draft signal beside the
      two papers, never a case. `M` · depends: STN-2. Done 2026-10-24 as
      `ainar shared-answers`, derived like the rest of E38 — the draft signal
      waits for STN-6, when the professor acts. Choice items by the rarity of
      the shared option, a wrong one ten times a right one. Written answers —
      all of CSS-4007's so far — by the rare 4-word phrases two students
      share, leaving out the question's own wording and phrases that are
      mostly numbers; doubled where both are known to have lost marks. A pair
      is unusual past Tukey's far fence over the pairs sharing anything, and
      never below a 10-word run nobody else wrote. On CSS-4007: 18 pairs over
      four exams, about 1% of those compared; none recurs yet.

## E39 · What the rules cannot settle, the assistant settles once — no `FUTURE.md` section yet

> **Rank: medium.** Proposed 2026-10-24, from the grade sheet's new HW4
> column. Since then a sync reports a column with marks that it does not read
> and proposes its assessment by the number in the header (`unmappedColumns`,
> `ainar sync map`). The number rule stops at the cases a person reads at a
> glance: `Task 4 (agents)` beside `Quiz 4`, two columns that both look like
> HW4, a header with no number (`RAG lab`), a column that is a retake of HW2.
> Today each of those waits for the professor. They should go to the
> assistant, and the assistant's answer should be applied without anyone
> pressing anything when it is sure.
>
> **Rules first, the assistant only for the rest.** The deterministic step
> runs every time and settles most cases for nothing. The assistant sees only
> what it left open, and the professor sees only what the assistant could not
> settle either.
>
> **On the session's model, as a skill.** The ambiguous cases go to the open
> session as one `/skill …` turn, never a provider call from the harness. The
> pane and the CLI do the deterministic work and write the answer.
>
> **Token-efficient by construction.**
> - One turn per sync, with every open case in it, never one turn per column.
> - A small packet, not the sheet: per column, the header, its letter, the
>   neighbouring headers, how many cells hold each mark word, and the dates or
>   notes in the header row. Per candidate assessment: id, title, type, due
>   date, maximum. No student names, no rows.
> - Answers come back as structured data: `{header, assessment | null,
>   confidence, reason}`. The reason is one line, not prose.
>
> **Never asked twice.** Every answer — the assistant's or the professor's —
> is kept per sync under a key made of the header and the candidate set it
> was chosen from. The same column with the same candidates is never sent
> again, on this sync or on the next. A professor's answer beats the
> assistant's, and *not an assessment* is an answer too (a "Comment" column of
> words that happen to be T). The key changes only when the question does: a
> new assessment appears, or the header is renamed.
>
> **Automatic, and undoable.** A sure answer is mapped at once, says so on the
> sync's card ("4Task → HW 4, mapped by the assistant", with Undo), and is
> logged with the reason. An unsure one is a proposal the professor accepts,
> with the reason beside it. Mapping only changes which column is read: the
> marks under it still come in through the sync's normal preview and run, and
> a cell that already has a grade from somewhere else is still never
> overwritten.

- [ ] **AMB-1** The decision store: per sync, `key → {assessment | none,
      by: rules | assistant | professor, confidence, reason, at}`, with the key
      the header plus a hash of the sorted candidate ids. Read before any
      question is asked; the professor's answer wins. Private, beside the
      ledger. `S` · depends: —
- [ ] **AMB-2** The packet and the answer: `ainar sync ambiguous RUN SYNC
      --json` prints the open cases only (after rules and AMB-1), in the
      compact form above; `ainar sync decide RUN SYNC --from answers.json`
      validates each answer against the candidates and writes it to AMB-1.
      An answer naming an assessment outside the candidates is refused.
      `S` · depends: AMB-1
- [ ] **AMB-3** The skill `/map-sheet-columns`: reads the packet, answers in
      the JSON shape, with one line of reason per column; no other output. A
      golden set from the CSS-4007 sheet (`4Task`, a renamed header, a comment
      column, two HW4 lookalikes) to measure it on. `S` · depends: AMB-2
- [ ] **AMB-4** Asked by itself: after a preview or run that leaves open
      cases, the pane sends the one turn to the open session (once per new key,
      never on a repeat), applies sure answers through `sync map`, and shows
      them on the card with Undo. Undo writes the professor's *no* into AMB-1,
      so the assistant is not asked again. Through the E34 queue once it
      exists. `M` · depends: AMB-3, E34
- [ ] **AMB-5** The same pattern for the other questions the rules leave
      open: a held name in a sync (`unsure: hold`) before it reaches *Waiting
      for you*, a scan cover the matcher could not place, a Canvas assignment
      with no assessment. Each gets its packet and answer shape, sharing
      AMB-1's store. `M` · depends: AMB-4
- [ ] **AMB-6** What it cost: tokens per turn and turns per sync, counted
      with TOK-1, and the share of cases settled by rules, by memory, by the
      assistant and by the professor. If memory is not settling most cases by
      the second sync, the key is wrong. `S` · depends: AMB-4, TOK-1

---

## E40 · Lectures posted to Telegram, found by the course itself — no `FUTURE.md` section yet

> **Rank: unranked — a possible solution, not a decision.** Proposed
> 2026-11-03. Before any of it is built, ask the professor whether they
> really want it. It covers an edge case: lectures that went out on the
> channel by hand and never came into the course. Adding them once (the
> PDF into `materials/`, or the link as a resource's `url`, plus the
> week's meeting) may be all that is ever needed. If the answer is yes,
> ask the second question too: option A or option B below.
>
> **The problem.** Telegram is a target only today. The sync registry reads
> `extensions.telegram` as `role: target`, `stream: announcement`. Nothing reads
> the channel back, so a lecture posted there by hand is invisible to the
> harness: Planning says "none yet", and the course page, lesson prep and
> find-gaps cannot see it.
>
> **The limit that shapes it.** A bot cannot read a channel's history. As an
> admin it gets new posts through `getUpdates`, which Telegram holds for only
> 24 hours, and it can download files up to 20 MB.
>
> | | Posts from now on | Posts already in the channel |
> |---|---|---|
> | **A. Bot + one-time export** | The bot, polled | A Telegram Desktop export (JSON + files), dropped in the pane |
> | **B. The professor's own login (MTProto)** | Reads all | Reads the whole history by itself |
>
> B finds everything without help. The cost is a stored session of the
> professor's personal Telegram account, which can read every chat they have,
> not only the channel. A needs only the bot the announcements already use.
>
> **Placing a find in a week, rules first.** If the file has the same hash as
> an existing document, the find is only marked as posted. A caption or file
> name that says "Week 9", "Lecture 9", "L09" or "MODULE-09" places it in that
> week. A title that matches a topic places it there. The post date is the
> weakest guess. A find whose signals disagree, or that has none, is held for
> the professor; their "Ask" sends it to the session as one `/skill` turn (E39's
> pattern).
>
> **Never writes to the channel.** It does not post, edit or delete
> anything there. A post with text only is not a material and is skipped.

- [ ] **TGR-0** Ask the professor: is this wanted at all, and is it A or B?
      Write the answer here before anything below starts. `S` · depends: —
- [ ] **TGR-1** The source sync: a second Telegram sync, `role: source`,
      `stream: posts`, on the same `chat_id`, implied from
      `extensions.telegram` like the target one and shown in
      `ainar sync list`. `S` · depends: TGR-0
- [ ] **TGR-2** The export importer: `ainar telegram import RUN FOLDER` reads a
      Telegram Desktop export. It copies each PDF or PPTX to
      `materials/<slug>/` and keeps each link, recording the post's id, date
      and caption. A post seen before (same message id or file hash) is
      skipped. The smallest useful step: it covers the past without a
      background job. `M` · depends: TGR-1
- [ ] **TGR-3** The placing rules above, as a deterministic function with a
      golden set taken from the CSS-4007 channel. Its answer is a proposed week
      with a reason, or *held*. `S` · depends: TGR-2
- [ ] **TGR-4** The "Found in Telegram" tray in Teaching (and Today): one row
      per find, with Accept, Change week and Ignore. Accept writes the
      resource, its document and the meeting link as the professor's decision,
      with `extensions.telegram: {chat, message_id, posted_at}`. Ignore is
      remembered. `M` · depends: TGR-3
- [ ] **TGR-5** Option A going forward: the bot polled through the E34 queue
      often enough that no post outlives the 24 hours. A file over 20 MB comes
      in as a name with a note to add it by hand. `M` · depends: TGR-4, E34
      Note (2026-12-18): a bot's updates have one reader. If the channel bot is
      also the control bot (E47, TGC-1), its poller in the pane's
      `server/telegram/poller.js` must hand channel posts on, not start a
      second `getUpdates`. A separate `telegram-control` bot avoids this.
- [ ] **TGR-6** Option B instead, only if TGR-0 chose it: a session of the
      professor's own account, from an `api_id` they create, kept like the other
      private credentials (E31). It reads the history and the new posts,
      replacing TGR-2 and TGR-5. `L` · depends: TGR-4, E31
- [ ] **TGR-7** The posted tick: an accepted resource that carries
      `extensions.telegram` counts as published to Telegram, so the
      publishing-lifecycle epic's tick is filled in without the professor
      doing it by hand. `S` · depends: TGR-4

## E41 · The course skills from a fresh install — no `FUTURE.md` section yet

> **Proposed 2026-11-10.** Today `/plugin install professor-course-skills`
> gives a stranger 27 skills that mostly fail. The text says `bin/ainar …`
> nearly 200 times, and that path exists only inside this checkout. Done means:
> a professor with Claude Code and Node, and nothing else, installs one
> plugin, picks a folder, runs `/onboard-course`, and every skill that does
> not need the pane works.
>
> **What the plugin system gives us** (code.claude.com plugin docs, read
> 2026-11-10):
>
> - **`bin/` goes on the PATH.** It is on the Bash tool's PATH while the
>   plugin is enabled, so the skills can say plain `ainar`.
> - **`${CLAUDE_PLUGIN_ROOT}` changes with each version; `${CLAUDE_PLUGIN_DATA}`
>   survives updates.** Both are substituted in SKILL.md text, `.mcp.json` and
>   hooks. Neither is in the environment of a Bash tool call.
> - **`userConfig` asks the user at install.** Its types include `directory`
>   and `sensitive` strings. Values reach skill text and MCP env as
>   `${user_config.KEY}`.
> - **Plugins can depend on other plugins** (`dependencies` in plugin.json).
> - **Only the plugin's own folder is copied.** A path such as `../../ainar-node`
>   is rejected, so the CLI must be inside the plugin.
> - **npm dependencies install automatically, with limits:** a 60-second
>   timeout, `--ignore-scripts`, and no native builds.
>
> **The shape.** Bundle `ainar-node` with esbuild into plain JavaScript and
> commit it in the plugin. The installer then runs no npm, no
> `--experimental-strip-types` and no TypeScript; Node ≥ 20 is the only
> requirement. `pg`, `yaml`, `zod`, `jose`, `docx`, `pdf-lib` and the MCP SDK
> are pure JavaScript and bundle cleanly. `sharp` (native) and `pptxgenjs` do
> not, so deck rendering stays out of v1 (PLG-9).
>
> **What the code reads from outside `ainar-node/`.** These four places assume
> the repository layout:
>
> - `src/profile.ts`: `REPO/vendor/datalayer/preferences/defaults.yaml` and
>   `REPO/profiles/`
> - `src/templates.ts`: `INSTALLATION`, which holds the skill templates
> - `src/tools/widgets.ts`: `vendor/ainar/mcp/widget-assets`
> - `src/slides/render.ts`: `node_modules`
>
> All of them become one `installRoot()` seam. Together they are under 0.5 MB.
>
> **Not in scope.** The pane, the DSH plugins, and claude.ai/Cowork (they
> refuse plugins that have a top-level `bin/`; their route is the hosted MCP
> server). The six standalone `professor-skills` plugins already work.

- [ ] **PLG-0** Decide four things before code; write the answers here.
      (a) One plugin, or an `ainar-core` plugin (CLI + MCP) that
      `professor-course-skills` lists in `dependencies`. The split lets
      the standalone plugins use the core later.
      (b) Deck rendering in v1 or not.
      (c) Where credentials live for a plugin user. Today the CLI reads
      `$DSH_HOME/.credentials.yaml`, which does not exist for them.
      (d) The skill-name clashes: `grade-batch`, `grade-submission` and
      `publish-telegram` exist in both plugins. Either rename the
      standalone ones or document `plugin:skill`. `S` · depends: —

      **Proposed answers (drafted 2026-11-21, not yet accepted):**
      (a) **Two plugins:** `ainar-core` (bundle, `bin/`, `.mcp.json`,
      `userConfig.workspace`) and `professor-course-skills` with
      `dependencies: [ainar-core]`. The skills then say plain `ainar`, and the
      standalone plugins can use the core later without a rewrite. Cost: one
      more marketplace entry, and two version numbers to keep in step.
      (b) **No deck rendering in v1.** `sharp` is native and the install runs
      with `--ignore-scripts`; every other skill works without it. PLG-9
      stays open, and the deck skills say up front that they need the
      checkout.
      (c) **Keep `~/.dsh/.credentials.yaml`** (`connections/store.ts` already
      falls back to it when `DSH_HOME` is unset), and have the CLI create it
      on first use, mode 600. No `sensitive` `userConfig` in v1: those values
      reach MCP env but not the Bash tool's `ainar` calls, so the CLI and the
      MCP server would disagree. Revisit when E31 gives credentials a home.
      (d) **Rename the three standalone skills** (`grade-batch`,
      `grade-submission`, `publish-telegram`) to carry a `-solo` suffix, not
      document `plugin:skill`: the course versions are the ones
      `/grade-batch` in a course folder should reach, and a bare name that
      picks one at random is the failure a professor cannot diagnose.
- [x] **PLG-1** The `installRoot()` seam (done 2026-11-21; `npm run test` has 4 failures in paper printing that predate it, golden and validator pass). The four places above resolve from
      one function. It returns the repository in a checkout, or the bundle's
      `share/` folder in a plugin. `npm run check` stays green.
      `S` · depends: —
- [x] **PLG-2** `npm run build:plugin` (done 2026-11-21; bundle in `plugins/ainar-core/`, `pg` stays external so the PostgreSQL mirror needs the checkout). esbuild writes `ainar.mjs` and
      `ainar-mcp.mjs` into `plugins/<core>/dist/` and copies `vendor/datalayer`,
      `vendor/ainar` and the default profile into `share/`. Add
      `bin/ainar` (sh) and `bin/ainar.cmd`, both of which run
      `node dist/ainar.mjs`. `M` · depends: PLG-0, PLG-1
- [x] **PLG-3** (done 2026-11-21; Linux job in test.yml, bundle pinned to LF in .gitattributes) A CI check that the committed bundle matches the source:
      rebuild, then fail on any diff. Without it the plugin becomes another
      stale copy, the same trap as `~/.claude/skills`. `S` · depends: PLG-2
- [x] **PLG-4** (done 2026-11-21; not run through `claude plugin validate`, the CLI is not on this machine's PATH) `.mcp.json` in the plugin: the stdio server, with
      `AINAR_WORKSPACE=${user_config.workspace}`. Add `userConfig.workspace`
      (`directory`, required, title "Folder for your courses").
      `S` · depends: PLG-2
- [ ] **PLG-5** Rewrite the skills' commands: `bin/ainar X` becomes
      `ainar X --root "${user_config.workspace}"`, mechanically, in skills,
      references and templates. Keep `bin/ainar` working in this checkout,
      and make the DSH preset put the repository's `bin/` on PATH, so the
      professor's own workflow is unchanged. Then hand-sync
      `~/.claude/skills`. `M` · depends: PLG-4

      **Held 2026-11-21; two problems found before any edit.**
      (1) A different `ainar` (Python, `...\Python311\Scripts\ainar.exe`) is on
      this machine's PATH, and the professor preset forbids plain `ainar` for
      that reason (`agent.cordis.yml` lines 71–75). Plain `ainar` in the skills
      calls the wrong program unless the preset puts the repo's `bin/` first
      on PATH; whether the preset can set PATH is unchecked.
      (2) `${user_config.workspace}` is substituted only inside an installed
      plugin. In `~/.claude/skills` and DSH it would stay literal, so the
      `--root` form breaks the professor's own workflow. Likely fix: plain
      `ainar` with no `--root` (the CLI already takes the nearest folder
      holding `courses/`; a plugin user opens Claude Code in it), plus the
      PATH change. Also add `dependencies: [ainar-core]` to
      `professor-course-skills`.
- [ ] **PLG-6** Starting from nothing. `/onboard-course` checks for a missing
      or empty folder and runs `ainar new course`. It also checks for a missing
      `node` and says, in one line, how to install it, instead of failing on
      the first command. `S` · depends: PLG-5
- [x] **PLG-7** (done 2026-11-21; a "needs the pane" note after the non-negotiables in each) Skills that need the pane. In `defend-submission`,
      `grading-proposal`, and the pane steps of `grade-scans`, `publish` and
      `sync-roster`, say so up front and do the rest without it. Do not
      pretend a button exists. `S` · depends: PLG-5
- [ ] **PLG-8** A clean-machine test on Windows and Linux. Use a fresh
      `HOME`, add the local marketplace, `claude plugin install … --config
      workspace=<tmp>`, then run `ainar new course`, `ainar validate`, and
      an MCP `tools/list` through the SDK client. Belongs with INS-1.
      `M` · depends: PLG-6
- [ ] **PLG-9** Deck rendering, only if PLG-0(b) said yes. A SessionStart
      hook installs `sharp` and `pptxgenjs` into `${CLAUDE_PLUGIN_DATA}`, and
      `NODE_PATH` points there. The documented example is POSIX, so a
      PowerShell twin is needed. `M` · depends: PLG-8
- [ ] **PLG-10** Version and release notes. Bump the plugin `version` in
      `marketplace.json` with each bundle change, and write a README that
      says what a fresh user gets and what needs this repository.
      `S` · depends: PLG-8

## E42 · Where the assistant's grading drifts, by score band — no `FUTURE.md` section yet

> **Rank: high, and cheap.** Proposed 2026-12-18 from
> [RESEARCH-2026-12](docs/RESEARCH-2026-12.md). A 2026 comparison of six LLMs
> against human TAs found acceptable agreement overall, but the models were
> lenient on weak work and strict on strong work. A single agreement rate
> hides that. AINAR already keeps every suggestion beside the
> `professor_decision`, so this needs no new data, only a read.
>
> **The line does not move.** This is about the professor knowing where to
> look harder. It never adjusts a suggestion automatically.

- [ ] **BIA-1** `ainar calibration --by-band`: for each assessment and
      criterion, suggested minus decided, split into the class's score
      quartiles. Read-only, deterministic. `S` · depends: —
- [ ] **BIA-2** Show it in the Grade view as one line per criterion ("the
      assistant runs 1.2 points high in the bottom quarter"), only when the
      gap is larger than the noise. `S` · depends: BIA-1
- [ ] **BIA-3** Hand the band to the grading skills as context ("in this
      course you have been lenient on weak answers to C3") and see whether
      EVA-2's acceptance rate moves. Measure first, keep it only if it helps.
      `M` · depends: BIA-1, EVA-2

## E43 · Sampled defences: who is asked aloud — no `FUTURE.md` section yet

> **Rank: high.** Proposed 2026-12-18. Universities are converging on
> *sampled* oral checks (UCL's "sampled viva moderation", Queen's, Auckland).
> Written work stays the main route, and a sample is asked aloud, framed as
> moderation rather than detection. The harness can already run a defence
> (DEF), ask it live (LVE) and see standing gaps (E38). What it cannot say is
> *whom* to ask, or why it is fair.
>
> **Never an accusation.** A random draw is the default. The professor's own
> picks are added on top, and the record never says which route chose a
> student. That keeps E38's rule: the system never accuses.

- [ ] **SMP-1** A sampling policy per assessment: a share drawn at random
      (seeded, with the seed recorded so the draw can be shown fair), plus
      students the professor adds by hand, for example from E38's view. Written
      on the assessment, so it is decided before marks are seen. `M` ·
      depends: —
- [ ] **SMP-2** The draw lands on the defence desk as its queue, and "defences
      held" becomes a step E15 can see. `S` · depends: SMP-1, TODO-2
- [ ] **SMP-3** Brief wording that tells students, up front, that a sample of
      them will be asked to explain their work. It goes out through `/publish`
      like any other brief text. `S` · depends: SMP-1
- [ ] **SMP-4** `decision` What a defence changes: nothing (moderation only),
      a capped adjustment, or a referral to integrity. This is the
      professor's policy to write, not the harness's. · blocks: SMP-2

## E44 · A counted mastery estimate beside the judged state — no `FUTURE.md` section yet

> **Rank: research first.** Proposed 2026-12-18. `StudentConceptState` is
> categorical (`not_observed` … `consistently_demonstrated`, `needs_review`)
> and set by judgement. A 2026 study (arXiv 2512.23036) found that LLMs track
> mastery badly: their trajectories are inconsistent where knowledge tracing
> is smooth. The authors recommend a dedicated learner model with the LLM as
> its interface. This fits "the pane does deterministic work". With about 60
> students per run, deep knowledge tracing is out of reach, but a counted
> model (Elo-style or BKT) is not.
>
> **Derived, never stored**, like E38's standing profile. It sits beside the
> judged state and never replaces it.

- [ ] **KT-1** Research note: Elo vs BKT vs a plain smoothed proportion on
      sparse, concept-tagged items. Backtest on CSS-4007 (Quiz 1 and the
      midterms): does an estimate from the early items predict the later ones
      better than the judged state does? Written to `docs/`. `M` · depends: —
- [ ] **KT-2** If KT-1 says yes: `ainar mastery <run> [--student]`, the
      estimate with an interval per student per concept, computed from graded
      items alone. `M` · depends: KT-1
- [ ] **KT-3** Feed it to E16's frontier and E38's concept view. Where the
      judged state and the estimate disagree, that disagreement is an
      `action_inbox` item: the professor settles it, nothing auto-updates. `M` ·
      depends: KT-2

## E45 · MCP 2026-07-28: skills and long jobs over the protocol — no `FUTURE.md` section yet

> **Rank: spike first.** Proposed 2026-12-18. The fifth MCP release added
> **Skills over MCP** (a server ships the instructions for its tools), plus
> **Tasks** (long work returns a handle) and **MCP Apps** (server HTML in a
> sandboxed iframe) as extensions. Claude reports Tasks as GA and Skills over
> MCP as public beta. Today the skills Claude Code runs are a hand-synced copy
> in `~/.claude/skills`, and long work is E34's own queue. The repo pins
> `@modelcontextprotocol/sdk` 1.30.0; whether that version carries any of this
> is not checked.

- [ ] **MCP-1** Spike, half a day: which SDK version implements the skills
      extension and Tasks; whether Claude Code and DSH load skills served this
      way; and what happens to a client that does not support them. Report in
      `docs/`. `S` · depends: —
- [ ] **MCP-2** If MCP-1 says yes: the AINAR server serves the course skills
      itself, versioned with the code. That ends the hand-sync, and E41's
      fresh install gets the same skills as the repo. Keep the files on disk as
      the fallback for clients that do not load them. `M` · depends: MCP-1
- [ ] **MCP-3** E34's jobs exposed as MCP Tasks, so the session can start a
      scan read or a batch grade, get a handle and check it, instead of
      blocking on a tool call or asking the pane. `M` · depends: MCP-1
- [ ] **MCP-4** `decision` MCP Apps for the widgets in
      `ainar-node/src/tools/widgets.ts`, or not. Worth it only if a second
      host has to draw them. · depends: MCP-1

## E46 · A proactive assistant, on a policy the harness enforces — no `FUTURE.md` section yet

> **Rank: high.** Agreed 2026-12-18. The table of actions and levels is
> [docs/AGENT-MATRIX.md](docs/AGENT-MATRIX.md). It has four levels:
> **0** — does it, silently; **1** — does it and says so, with Undo;
> **3** — your word; **✕** — never. There is no "unless you cancel" level:
> nothing reaches students without the professor's word.
>
> Decided with the professor:
> - The professor's word is a button in the pane or a request in chat. It
>   covers exactly what it names.
> - A standing order counts as that word for a whole row of actions until it
>   is revoked.
> - The assistant may propose any change, to accepted things too, but the
>   proposal lies beside the original and never replaces it.
> - It commits its own drafts to the course's git, and a roster sync adds new
>   students, both at level 1.
>
> **Why an epic and not a prompt edit.** An inventory on 2026-12-18 found
> about forty rules, and roughly ten of them are enforced by code. The rest
> live in the persona and the skills. Some of the code can be sidestepped:
> - `env -u DSH_SHELL` passes for the professor's terminal.
> - `AINAR_PRESS_DIR` can point at a key the agent wrote itself.
> - `grade accept-rubric` is unguarded.
> - MCP `publish_telegram` takes `confirm` from the model.
>
> The rule of this epic: the freedom can be wide, and every "no" and every
> "your word" is checked by the harness.

- [x] **POL-1** The matrix as data: `policy.yaml` in the harness, never in a
      course. Each action gets an id, a level and a trigger. The CLI, the MCP
      tools and the pane ask it before acting. Changing a level is changing a
      line. `M` · depends: —
      Done 2026-12-19.
      - Triggers are typed data (`trigger: { on, then }`, a closed list of
        events in `TRIGGER_EVENTS`): POL-9's six, plus the roster sync,
        the end-of-session commit, derived writes and scan piles. A trigger
        on a `word` action only `prepares`, and a test holds it. Nothing runs
        them yet; that is POL-9.
      - One matcher, `actionForArgv`, reads a command line as the CLI does
        (`src/argv.ts`, which the CLI now parses with too), and one question,
        `mayRun(action, via)`, is what every surface asks: the CLI's guard,
        the MCP server (a tool the policy does not name is refused, so
        `READ_TOOLS` and `publish_telegram` are placed in it), every `ainar`
        the pane spawns (`pressEnv`, which now signs `publish` and
        `assignment-push` too), the Telegram cards and DSH's `scan_pile`.
      - What `mayRun` refuses is what code held before: `never`, and a press
        action without a press. The prompt-held ones still pass, MCP
        `publish_telegram` with `confirm` included. POL-5 and POL-3 tighten
        that in `mayRun`, once, for every surface.
      Earlier, 2026-12-18:
      - The policy is `ainar-node/src/policy.ts`, not `policy.yaml`. It is
        TypeScript data, because the CLI is what reads it, and a file an
        agent can edit should not be what decides what that agent may do.
        `ainar policy` prints it.
      - Each action has an id, a level, a title, the CLI command that does it,
        and `enforced`: what holds the rule today (press, prompt or sandbox).
        The prompt-held ones are POL-3's list.
      - The CLI's press guard (`decidesOrSends`) now reads its commands from
        it.
- [x] **POL-2** Close the holes in the press. The press-key and ledger folders
      can no longer be moved by the environment of an agent's process. A
      deciding command needs a press, or a grant from POL-5, rather than
      "no agent mark is set", which an agent can unset. The terminal path in
      `whoIsAsking` (press.ts) goes, as POL-16 decided. The CLI's help text and
      the refusal message change to say "press in the pane, or ask in chat".
      `M` · depends: POL-16
      Done 2026-12-18.
      - `whoIsAsking` knows one road, the pane's signed press. A shell with
        no agent marks is refused like any other, and the marks are only
        named in the refusal.
      - `~/.ainar` is found from the operating system's account
        (`os.userInfo()`), not from `HOME` or `USERPROFILE`.
        `AINAR_PRESS_DIR` and `AINAR_DECISIONS_DIR` are obeyed only inside
        `~/.ainar`, where tests put a `test-…` folder they remove. Under DSH
        an agent cannot write there; under Claude Code it could write into
        `press/` just as well, which is POL-13's to stop.
      - The help, the refusal and the skills (`ainar-records`,
        `import-assessment`) say "pressed in the pane". "Or ask in chat"
        arrives with POL-5.
- [x] **POL-3** Guard every level-3 action that is guarded today only by
      prompt: `grade accept-rubric`, `homework publish --confirm`,
      `publish … --confirm`, `lms assignment-push --confirm`, MCP
      `publish_telegram` with `confirm`, and `defence batch transcribe
      --confirm`. `M` · depends: POL-1, POL-5
      Done 2026-12-19:
      - All six are `enforced: "press"` in policy.ts, so the CLI's guard
        holds them: a press, a Telegram card's tap, or, in DSH, a chat grant.
        `rubric.accept` has no chat words, so only a press or a card accepts a
        rubric. A test now fails if a word-level action with a command is
        left on `prompt`.
      - The pane needed nothing: every spawn already carried a signed press
        (`pressEnv`, POL-1), and a pressed `sync run` still covers its
        children.
      - MCP `publish_telegram` with `confirm: true` is refused: no MCP call
        carries a word, and the tool exists only on the hosted backend
        (`bin/http-server.ts`). The preview still runs; the send is the pane
        or a card. Its description says so.
      - The refusal now names the action and offers chat only where the
        policy lets chat order it.
      - Skills: a bare "да" or "go ahead" is no longer enough. The order must
        name what it publishes; otherwise the command is refused and becomes
        a card. In Claude Code every `--confirm` is refused until POL-13.
      - Not done: a press lasts five minutes, so a long `sync run` whose
        later children start after that is refused there. No real sync has
        run that long yet.
      - Still prompt-held, with no command to guard: `roster.remove`,
        `reminder.deadline`, `defence.invite`.
- [x] **POL-4** Turn the default round. A record that carries provenance and
      no `approval` is a validator error, not an accepted record, so an agent
      that forgets the field no longer publishes. `S` · depends: —
      Done 2026-12-18: `unmarked()` in approval.ts, code `approval.unmarked`
      (in `ADDED`, so the golden and validator checks leave it out).
      - A record made on or after `UNMARKED_SINCE` (2026-12-18) with
        provenance and no `approval` is a draft: `isApproved` says no, and
        it is an error.
      - An older or undated one still reads as accepted, with a warning that
        names it.
      - CSS-4007 validates with 0 errors and 25 such warnings, all documents
        from August and September, so the mirror keeps sending.
      - The `ainar-records` skill says so. Its copy in `~/.claude/skills`
        already differed from the repository and was not synced.
- [x] **POL-5** The word from chat, checked. The harness reads the
      professor's own message (DSH's user turn; Claude Code's
      `UserPromptSubmit` hook) and grants the agent exactly the actions and
      records that message names, for that turn only. The CLI checks the
      grant as it checks a press, and both are written to the decision
      ledger. Research first: how each host exposes the user's message to
      a hook, and how a request is matched to ids without a model deciding
      it. `L` · depends: POL-1
      Done 2026-12-19, for DSH. Research:
      - DSH: the pane's harness sees every `user/message` on the session
        feed, with `source.kind`. `user` is not enough by itself: a
        subagent's prompt (dsh-subagent) is `user` too, so only root
        sessions grant, and the harness's own notices to a session now go
        as a `plugin` source. The agent's shell carries `DSH_SESSION_ID`.
      - Claude Code: `UserPromptSubmit` sees the prompt, but the hook has no
        harness key and Claude Code no sandbox, so a grant it wrote could be
        written by the assistant as well. The CLI takes signed grants only;
        **Claude Code has no word from chat until POL-13.**
      Decided by the professor 2026-12-19: free text in Telegram is not the
      word (a card's tap is); chat grants publishing and sending (`publish`,
      `homework publish`, `lms assignment-push`, `lms push`,
      `lms send-reports`, `sync run`, `defence batch`), never a mark, a
      curve or an integrity case.
      - `src/word.ts`: `readWord` reads a message with no model, and misses
        rather than overreaches. An order is an imperative verb from the
        action's `chat` words in policy.ts, its nouns, and for `publish`
        which target. Nothing in a clause that asks, is conditional or
        negates. Records are ids written out, or assessments by kind and
        number ("HW3", "квиз 1") or whole title, and only when exactly one
        answers.
      - The harness (`server/words.js`, wired in `index.js`) keeps a grant
        per session, signed with its press key, in
        `~/.ainar/words/grants/`, until the turn ends (30 min at most).
      - The CLI takes a grant where a press is missing for an action with
        `chat`: its action, its target and every record id on the command
        line (run ids aside) must be named; never a command reading stdin.
        `mayRun(action, "grant")`. Grants given and words used, by press or
        grant, go to `~/.ainar/words/ledger.jsonl`. DSH's sandbox lets the
        assistant's shell read `~/.ainar` but not write it, so a command run
        on a grant also prints `ainar-word-used:`, and the harness notes that.
      - A message grants nothing at all if it asks anything, quotes, or runs
        past a paragraph or 400 characters: a pasted email is no order.
      - An ordered `sync run` does not cover the command a sync hands its
        work to (`lms push`, and since POL-3 `publish telegram`, `publish
        homework` and `lms assignment-push`); a press does. From the shell
        that child is the command the assistant could type itself. That
        step's refusal comes to the professor as a card.
      - At first this changed `lms push`, `lms send-reports` and `sync run`;
        POL-3 brought the prompt-held ones in.
      - Not stopped: the shell can name another session of the same course
        in `DSH_SESSION_ID` and use its grant for the turn it lasts.
- [x] **POL-6** Standing orders: "remind about deadlines yourself", "fix typos
      in accepted slides yourself". Each is kept in `~/.ainar` with its date,
      its scope (action id and which records) and who gave it, listed in the
      pane, revoked in a word, and checked like a grant. `M` · depends: POL-5
      Done 2026-12-19, for reminders (`ainar-node/src/orders.ts`):
      - Decided: an order is given only by a press in the pane (Today ·
        Standing orders), never by a phrase in chat. It carries the
        professor's template ({title}, {due}, {hours}, {course}), which offsets
        (48 h, 24 h) it covers, and its last day (the run's end by default).
        One order stands per run; a new one replaces the old. Revoked there.
      - Kept in `~/.ainar/orders/orders.json`, written only by the harness.
        Not signed: the press key dies with its process, and an order must
        outlive a restart. The CLI never reads it. The harness checks the
        order, then spawns `publish telegram … --confirm` with a press of its
        own.
      - Not stopped: in Claude Code the assistant's shell can write
        `~/.ainar`, and a DSH harness on the same machine would honour an
        order it wrote. POL-13's.
      - Not done: "fix typos in accepted slides yourself" (needs POL-8's
        proposals), or any other orderable action. `ORDERABLE` lists one.
- [x] **POL-7** "What I did" on Today. Every level-1 action is a line with
      Undo: a git revert of the course commit, or the ledger's inverse. Without
      it, level 1 is silent. `M` · depends: POL-1
      Done 2026-12-19 for what the harness does itself (`ainar-node/src/did.ts`,
      `~/.ainar/did/<run>.jsonl`, Today · What I did):
      - A reminder sent under a standing order is a line with Undo:
        `publish telegram RUN --delete ID --confirm` (new), run as a press.
        Telegram's own answer is kept; an Undo that failed leaves the line
        undoable and says why. A chat grant never covers `--delete`.
        Undo is rebuilt from the message id alone (`undoArgv`), never run
        from the file's argv, which Claude Code's shell could forge. Telegram
        deletes a bot's message only within 48 hours of sending; later, Undo
        fails and says so.
      - Undo is offered only where a real inverse exists; otherwise the line
        says why not.
      - The assistant's own level-1 actions: a turn's commit is a line with
        Revert since POL-11. Students the harness's roster sync added are a
        line with "Take them back off" since POL-12 (2026-12-20).
- [x] **POL-8** Proposals beside the accepted. A proposed revision of an
      accepted record (an assignment, a question, a slide's text, a deadline,
      a weight) is kept as a draft version beside it, with why and what
      prompted it. The pane shows the difference and accepts on a word.
      Reuse the shape of `grading propose`, which already does this for the
      grading policy. `M` · depends: —
      Done 2026-12-19 for record fields (`ainar-node/src/record-proposals.ts`):
      - `ainar propose RUN COLLECTION ID --set F=V --why …` keeps the change on
        the record under `extensions.proposals`: each field as it was and as
        proposed, why, what prompted it, by whom. The record is unchanged.
        Checked like a write (the record parses, the course gains no error);
        refused on a draft (edit the draft) and on approval, decisions,
        provenance and ids. `propose list`, `propose drop`.
      - `approvedView` drops every proposal, so nothing student-facing carries
        one.
      - Today · Proposed changes: each field old → new, Accept (a press,
        policy `proposal.accept`) and Reject. Accept goes through Planning's
        walls (work with results keeps its dates; nothing moves in or into a
        taught week) and applies the fields with the proposal's removal in one
        edit. A proposal whose fields changed since is stale and only
        rejected. Accept exists only in the pane: there is no command.
      - Decided: any collection about teaching takes proposals, the
        professor's own topics, concepts and outcomes included; not marks,
        people, hand-ins or events. Weights stay with `grading propose`.
      - `/revise`: wording that is the assistant's (a typo it noticed, "fix
        what is unclear") is proposed; a change the professor named is made
        as before.
      - Not done: a slide's text, which lives in its deck file (a file diff,
        and a re-render after Accept). With it, POL-6's "fix typos in accepted
        slides yourself" and POL-9's "question misleads the class" trigger.
        Nothing stops an in-place edit of an accepted record in Claude Code
        (POL-13).
- [ ] **POL-9** The triggers. Each is a job kind on E34's queue and E32's
      schedule:
      - teaching material at T−7 days;
      - an assessment's questions at T−14;
      - after a deadline, pull the work and suggest grades;
      - when a homework closes, the defence sample and its invitations
        (level 3);
      - reminder texts at 48 and 24 hours (level 3, or run by a standing
        order);
      - a proposed change when a question misleads the class.
      One item per trigger when started. `L` · depends: POL-1, POL-7, POL-8, E32
      Done 2026-12-19, five of the six (`ainar-node/src/triggers.ts`,
      `plugins/dsh-professor-pane/server/scheduler.js`):
      - Decided: a trigger that needs the assistant only proposes — a line in
        Today (Proposed: Prepare puts the prompt in the chat field, × dismisses)
        and a Telegram message whose "Подготовить" puts it into the course's
        open session as a harness-made message (never read as the professor's
        word, POL-5). Nothing opens a session by itself.
      - Reminders at 48 h and 24 h, of accepted assessments only: sent under a
        standing order (POL-6), otherwise a Telegram card and Today's Send.
      - After hand-ins close (`closes_at`, else `due_at`): pull and suggest
        marks (`/grade-batch`). For homework, also the defence sample. A
        quiz/exam/homework with no questions 14 days before it opens
        (`/design-assessment`). A week with meetings and no slides 7 days
        before it starts (`/make-materials`).
      - Each trigger stands in a window, so a harness that was off catches
        up without sending anything stale: the 48 h reminder's window ends
        where the 24 h one's begins, and nothing is sent after the deadline.
        Times in the run's timezone.
      - Dependencies relaxed: the scheduler is the harness itself, a timer
        every 5 minutes while it runs (BGS-1 still undecided, E32 not built),
        and the "question misleads the class" trigger, which needs POL-8,
        was not chosen. Not a job kind on E34's queue: what it spawns is a
        send, which SEND_KINDS keeps off the queue anyway.
      - `PROFESSOR_PANE_SCHEDULE=0` turns it off. An edit to scheduler.js or
        index.js takes a harness restart.
- [x] **POL-10** Derived records (evidence, concept and capability states) are
      written accepted, at level 0. They follow from accepted decisions, and
      today they collect as unreviewed "accepted". `S` · depends: —
      Done 2026-12-18. "Derived" is decided by who made the record, not by its
      collection: `DERIVED_PRODUCERS` in approval.ts, which are
      `evidence-extractor` and `capability-roll-up`. Evidence an agent infers
      is a judgement and stays a draft. Concept states come from `/find-gaps`,
      a judgement too, so they are not derived either. Derived records are
      always accepted, are never unmarked, and are left out of EVA-1's
      outcomes (10,553 evidence records in CSS-4007 no longer read as
      "accepted").
- [x] **POL-11** The agent commits what it drafted to the course's git at the
      end of a session, at level 1. Only the files its writers touched, never
      `git add -A`, which once swept in 46 MB of backups. `S` · depends: POL-7
      Done 2026-12-19 (`plugins/dsh-professor-pane/server/course-git.js`):
      - Decided: at the end of each turn, and the professor's pane writes
        are committed too, apart.
      - The harness notes the uncommitted files under `courses/` and their
        contents when a turn starts. When it ends, what changed in between is
        one commit, authored "AINAR assistant", trailers `Ainar-Commit:
        assistant` and `Ainar-Session`. It is a line in What I did with Undo:
        `git revert`, only of a commit carrying that trailer.
      - What the pane wrote (its store, and CLI commands spawned on a press)
        is a "Professor (pane)" commit: made before the assistant's commit,
        and every minute when no turn is running. Hand edits outside the pane
        are left for the professor.
      - `git add --all -- <paths>` then `git commit --only -- <paths>`: what
        the professor staged stays staged. Never anything outside `courses/`,
        backups, `___outdated`, temporary files, or a file over 25 MB. No
        commit during a merge or rebase. Nothing is pushed.
      - Only a workspace that is the top of its own repository: the sample
        course inside this code's repository is left alone.
      - Known: a file the professor had changed before a turn, that the turn
        changed again, goes in whole with the assistant's commit; a hand edit
        saved during a turn reads as the turn's; with two sessions in one
        workspace the first to end takes both's files; the scan_pile tool
        writes through the harness and reads as a press. Only DSH: in Claude
        Code nothing commits.
      - `PROFESSOR_PANE_GIT=0` turns it off. index.js changed: a restart.
- [x] **POL-12** A roster sync adds new students on its own, at level 1, and
      only proposes a removal. `S` · depends: E32
      Done 2026-12-20, without the rest of E32: the harness already reads the
      Canvas token from the credentials, with no browser, so only the class
      list was needed, on the scheduler POL-9 runs. Decided with the professor:
      - **When:** the roster changes little — daily in a run's first three
        weeks and the week before it, weekly after, until it ends; otherwise
        when asked (`/sync-roster`, Sync all). Only a run with a Canvas course
        recorded, and never while a turn runs in the workspace.
      - **What it does:** `roster sync --unattended` adds who is new and nothing
        else. A close spelling is held for the professor (the sync standard:
        unsure matches wait) and not noted missing; nobody is dropped; a
        student the professor dropped stays dropped (`stillDropped`). It ends
        with an `ainar-roster-sync:` JSON line the scheduler reads.
      - **Undo:** "Take them back off" runs `roster unadd RUN --student …`
        (a press, policy `roster.unadd`): the row goes if nothing in the course
        names them yet (else: drop them), and `taken_back[run]` in the private
        roster keeps later syncs from adding them again until `--link`.
      - **Git:** one commit of the assistant's (`Ainar-Commit: roster-sync`,
        course-git.js `aroundOwn`), not the professor's. A file already
        uncommitted before the sync is left uncommitted, and Today says so.
      - **Removal is only proposed:** Today's "Class list" band lists who is
        no longer in Canvas — "Mark dropped" (`roster drop`, a press, policy
        `roster.remove` now held by the CLI) or "Keep" (not asked again about
        that absence) — and each held close spelling with "Yes, it's them"
        (an unattended sync with `--link`). Telegram is told what was added,
        missing and held; a failing sync is told once, not daily.
      - `roster sync --drop-absent` is now held by the CLI too (policy
        `roster.drop_absent`): no removal is the assistant's. "Yes, it's
        them" notes any newcomers it brought in, with the same Undo.
      - The harness's own sync runs unsigned (`runOwn`): no press of the
        professor's is spent on it. Turns are counted even with
        `PROFESSOR_PANE_GIT=0` (`trackTurns`).
      - An unchanged class list is no write at all (`writeRoster` compares,
        line endings aside).
      - Not yet: "No, someone else" for a held match (the professor uses
        `/sync-roster` with `--link`). index.js changed: a restart.
- [ ] **POL-13** Claude Code gets what DSH's sandbox gives. A `PreToolUse`
      hook denies reads of `~/.ainar/roster`, `connections.json` and
      `.credentials.yaml`, and any write of `approval: approved`,
      `professor_decision` or `decided_by` that is not from a press or a grant.
      `M` · depends: POL-1
- [ ] **POL-14** `execution.ts` is either read from `policy.yaml` or deleted.
      Today only its own test calls it. `S` · depends: POL-1
- [ ] **POL-15** Trust that grows with data. When a skill's reviewed acceptance
      (EVA-2, bulk accepts excluded) stays at 90% or more over a term, the
      assistant proposes a level up for that action. The professor decides.
      `S` · depends: POL-1, EVA-7
- [x] **POL-16** `decision` Does the professor's own terminal stay a way to
      give their word, or is it only the pane and the chat? Today the terminal
      is recognised by the absence of agent marks, which an agent can fake.
      · blocks: POL-2
      Decided 2026-12-18: **the pane and the chat only.** The terminal is no
      longer a way to give the word. Until POL-5 exists, a deciding command
      runs only on a pane press. A professor at a terminal presses in the pane,
      or asks in chat once POL-5 is built.

## E47 · The harness from Telegram — no `FUTURE.md` section yet

> **Rank: high.** Asked for 2026-12-18: "this harness should be controllable
> from Telegram". The professor decided:
> - All of it: talk to the assistant, the pane's buttons, and notices.
> - A tap in Telegram is their word, exactly as a pane press is.
> - The bot runs inside the harness. It polls Telegram, so there is no tunnel
>   and no open port, and it works while the computer and DSH are on.
>
> Code: `plugins/dsh-professor-pane/server/telegram/`, started from
> `index.js` (one reader per process; an edit there takes a restart).

- [x] **TGC-1** A bot that answers one person. Done 2026-12-18.
      - The pane's Accounts → Telegram shows a one-time code (ten minutes,
        once). `/start CODE` from the professor's own account binds it in
        `~/.ainar/telegram/owner.json`, written by the harness.
      - After that, only that account's private chat is read. Anyone else,
        any group, and the course channel get silence.
      - Relinking needs Unlink in the pane first.
      - Which bot: a connection named `telegram-control` if there is one (no
        chat id needed, and `findConnection` never takes it for the
        channel), else the course's Telegram bot.
      - The token never reaches an error message or a log.
- [x] **TGC-2** Talk to a session. Done 2026-12-18.
      - Text goes to the most recently active session in a course workspace,
        or the one picked with `/sessions`, as a user message: the same
        `agent.followup` DSH's own composer uses. A skill
        (`/prepare-lesson …`) is text too.
      - When that turn ends, its last answer comes back, split at 4,000
        characters.
      - `/stop` cancels the turn and keeps the queue. `/status` says what
        the session is doing.
- [x] **TGC-3** Say when a session waits. Done 2026-12-18. A session that
      stops for an approval, or asks the professor a question, says so in
      Telegram, whichever window started it. This is the "endless Deep
      diving" stall, made visible.
- [x] **TGC-4** Confirm cards: the pane's presses from Telegram. The harness
      builds the card from an allowlisted action and the CLI's own plan, and
      a tap runs the same `server/actions.js` function as the pane button,
      signed as a press. The invariants:
      - `callback_data` is a nonce.
      - Cards live in memory, are spent on the first tap, expire, and do not
        survive a restart.
      - The plan is made again at the tap; if it changed, the professor is
        asked again.
      - Nothing the assistant can call makes a card or marks one tapped.

      Decided 2026-12-18: a command the CLI refused the assistant becomes a
      card too. Done the same day for those commands
      (`server/telegram/cards.js`).
      - The refusal ends with `ainar-word-request: …` (press.ts), which
        carries the command without `--root`. The harness reads it from the
        session's `tool/result`.
      - Only policy `word` actions become a card, and the workspace is the
        session's own. Anyone may print such a line, and that is fine:
        proposing is free, and the tap is the word.
      - The plan is the command without `--confirm` where it has one, or the
        marks themselves for `grade decide`. It is made again at the tap.
      - Confirm runs `runScans` signed, as the pane does. The session gets
        `[Профессор подтвердил/отклонил в Telegram: …]` as its next turn.
      - A payload on stdin cannot travel, and the CLI says so.
      - Not yet: cards for the pane's own actions without the assistant
        (inbox items, held/postpone), which arrive with TGC-5.
      `M` · depends: TGC-1, POL-1
- [ ] **TGC-5** Jobs that finish (E34) and the daily digest (NOT-1) are
      reported here; NOT-2 is this bot. `S` · depends: TGC-1, NOT-1
- [ ] **TGC-6** Voice and photos: a voice note transcribed (AUD-1) and sent
      as text; a photo of a paper handed to the session as an attachment.
      `M` · depends: TGC-2
- [ ] **TGC-7** Answer a DSH approval from Telegram. Blocked: DSH wants one
      answerer per deployment, and a second one would race the browser's.
      Research how to hand an approval to whichever window answers first.
      `M` · depends: TGC-3

## E48 · An app for many teachers, from Telegram — no `FUTURE.md` section yet

> **Rank: high.** Asked for 2026-12-22: "make this an app, which will work
> through Telegram or another app … there will be some tokens for each user …
> also it can be proactive", for a school or a university.
>
> It is a second program, `teacher-app/`, and not the harness opened up. The
> harness's bot (E47) answers one person and carries their text into a session
> with a shell, and [`deploy/README.md`](deploy/README.md) says why that is
> never shared. The desktop harness stays as it is, and CSS-4007 stays in it.
>
> What holds in the app:
> - **The assistant only proposes.** Its tools only make a card. The
>   teacher's tap changes a record or sends a message. It has no shell, no
>   files and no web.
> - **Nothing goes to students in the teacher's name unconfirmed**: a tap, or
>   a standing order for reminders (as POL-6). The students' assistant (APP-16)
>   is the exception to "students see only what he said": it answers in its own
>   name, and only in a class whose teacher turned it on.
> - **Each teacher sees only their own.** Row-level security in PostgreSQL
>   enforces it, not only the queries.
> - **The rules cost nothing.** Classes, deadlines, reminders and the digest
>   work at a balance of zero. Only the assistant spends tokens.
> - **Nothing proactive spends tokens.** It offers, and the teacher's tap
>   starts the work (as POL-9).
>
> Decided while building, and open to argument:
> - *Its own small tables* (schema `app`), not the course model. A school
>   teacher has no outcomes or concepts to give, and most of its tables have no
>   row-level security. APP-12 is the bridge.
> - *It calls the model itself.* "Judgement runs on the session's model" holds
>   for the harness; a server has no open session. An exception, as LVE is.
> - *One token* is the price of one input token of Claude Opus, so the balance
>   means the same whichever model answers. An output token costs five.
> - *By invitation.* Every teacher's use is paid for by whoever runs the bot.

- [x] **APP-1** Accounts. `/start CODE` with an invitation makes an account.
      `/forget` erases it and everything in it. `M` · depends: —
- [x] **APP-2** Classes, students and deadlines by command, with no model.
      `M` · depends: APP-1
- [x] **APP-3** The allowance: a ledger, a reservation before each call, the
      real cost after it, `/balance`, a monthly refill, and a clear stop at
      zero. This is TOK-1 for the app. `M` · depends: APP-1
- [x] **APP-4** The assistant: free text in, an answer and proposals as cards
      out. It is told the classes and deadlines, and no student's name. `M` ·
      depends: APP-2, APP-3
- [x] **APP-5** Proactive: a morning digest that is silent when nothing is new
      (NOT-1, NOT-3), and reminders to the class at 48 and 24 hours, by card or
      by standing order. Nothing is sent to students at night. `M` ·
      depends: APP-2
- [x] **APP-6** The messenger behind one interface, so WhatsApp or a web page
      is a second adapter and not a second app. `S` · depends: —
- [x] **APP-7** Shared code, not copied: the Bot API client moves to
      `@ainar/core`, and the reminder windows and "local time → instant"
      become functions both programs call. `S` · depends: —
      APP-1 to APP-7 built 2026-12-22, tested with a fake Telegram and a fake
      model only; the first run on the real ones is part of APP-8.
- [ ] **APP-8** Run it for two or three real teachers for two weeks and write
      down what broke. **Before real students are in it:** who may hold their
      names, where the server stands, and what parents are told. `decision` ·
      depends: APP-1 to APP-5
- [ ] **APP-9** A school's own things: attendance, a timetable, parent
      contacts, a grading scale per school. Each needs a teacher who asks.
      `L` · depends: APP-8
- [ ] **APP-10** Kazakh and English. The texts are in one file already. `S` ·
      depends: APP-8
- [ ] **APP-11** Paying for tokens. Only after APP-8 shows what a teacher uses
      in a month. `decision` · depends: APP-8
- [ ] **APP-12** A class from the app opened as a course in the harness, and
      back. `L` · depends: a teacher who uses both
- [ ] **APP-13** Voice notes and photos (as TGC-6). `M` · depends: APP-4
- [x] **APP-14** Students join the bot, with no group needed: a class code, a
      name, the teacher's yes. Deadlines, reminders and messages in private, a
      question to the teacher with `/ask`, and an answer back through a card.
      Each copy of a message is accounted for, and the teacher reads who did not
      get it. A group chat is optional. `L` · depends: APP-5
- [x] **APP-15** A proved address on the teacher's domain replaces the yes.
      Built with a fake mail server; needs SMTP settings to run. `M` ·
      depends: APP-14
- [x] **APP-16** The students' assistant: no tools, no names, explains and does
      not do graded work. Off by default, a daily limit per student, paid from
      the teacher's allowance down to a fifth kept for them. The teacher sees
      counts and never words. `M` · depends: APP-14, APP-3
      APP-14 to APP-16 asked for and built 2026-12-22. Left out on purpose: a
      list of common questions, because in a small class it tells who asked.

---

## E49 · My course: each student's own page, with an assistant — no `FUTURE.md` section yet

> **Rank: high; wanted for next semester.** Asked for 2026-12-30: students
> "connect to this system with ai, and see current status more convenient",
> and some of what makes an LMS convenient. The professor chose the **built-in
> assistant** first; a student's own ChatGPT or Claude (STU-6) comes after, on
> the same data. That answers STU-1 with *yes*.
>
> The page answers "where do I stand, what is next, what should I revise?".
> Canvas stays the official place for handing in and for final marks.
>
> What must hold:
> - **Only what the professor accepted.** A mark or comment that is not
>   accepted shows as "being graded". Never shown: drafts, keys, integrity
>   cases, percentiles, class comparison, the at-home gap (E38).
> - **Each student sees only their own**, enforced by the database.
> - **The assistant reads and explains.** It changes nothing, passes nothing
>   on, and does not do graded work.
> - **The page is whole without the assistant.** It can be off per course, and
>   an empty allowance never hides a mark. The Maryland trial (STU-1) found
>   lower grades in sections given a tutor, so status comes first.
>
> Proposed, and open to argument:
> - *It is served by `teacher-app/`*, which already has student sign-in, a
>   daily limit, an allowance and row-level security. The harness **sends** it
>   a snapshot, one way; the server never reaches the professor's machine. This
>   is the half of APP-12 that is needed.
> - *One snapshot per student*, made by one function in `ainar-node`. The page,
>   the preview and the assistant all read it, so they cannot disagree.

**First: the page**

- [x] **MYC-1** `ainar my-course RUN [--student S] [--json]`: the snapshot. This
      week, next deadlines, each assessment as *not submitted / submitted /
      being graded / graded*, accepted marks, block weights, the total so far.
      Built from `approvedView`; read-only; pseudonyms only. Work an integrity
      case holds reads as "being graded". `M` · depends: —
      Done 2026-12-30 (`ainar-node/src/my-course.ts`). On CSS-4007 all 62
      students' marks and totals equal the gradebook's. Two things the real
      course settled: the professor's comments on marks are not shown (they
      are notes, not accepted feedback), and neither is the description of an
      exam or a quiz, which says what is on it.
- [x] **MYC-2** *Preview as student* in the pane: the real page for any
      student, before anything is sent. `M` · depends: MYC-1
      Done 2026-12-30: *As the student sees it* in a student's drawer. The page
      is `my-course-page.ts`, script-free, in English and Russian, and is the
      one MYC-6 will serve. Materials are named but not linked yet.
- [ ] **MYC-3** Where it runs, who may hold names and marks there, what may go
      to a model provider, and what students are told. The university's answer
      is needed. Settles STU-3, and APP-8's question for this course.
      `decision` · blocks: MYC-5 with real students, MYC-8 with real students
      Answered in part, 2026-12-30 (Ardak): the university allows students'
      data to be kept on a third-party server. Still open: where it runs, what
      may go to a model provider (MYC-8), what students are told.
- [x] **MYC-4** Sign-in: a code to the university address, matched to the class
      list, so an address that is not on it gets nothing. APP-15 proves the
      domain only, and has never sent real mail. `M` · depends: —
      Built 2026-12-30 in `teacher-app/` (`src/sign-in.ts`, `src/web.ts`), with
      an invented class and a fake mail server; no real letter has been sent.
      The list holds a pseudonym and an address, no name, and comes with
      MYC-5. All 81 people in the roster have an address.
      Changed 2026-12-31 (Ardak): no letters. Students sign in with Google
      (`src/google.ts`), and the account's address must be on the class list.
      Tried with a stand-in for Google; the real one needs a client ID and
      secret. Open: whether the addresses in the list are Google accounts.
- [x] **MYC-4b** The same page from Telegram (asked for 2026-12-30): a button in
      the bot opens it inside Telegram, signed in, as a Mini App. The server
      checks Telegram's signature on who opened it. A Telegram account proves
      nothing about which student it is, so it is tied to one on the class
      list once, by MYC-4's code or the professor's yes, and can be untied.
      A student may use either way in. `M` · depends: MYC-4, MYC-6
      Built 2026-12-30: `teacher-app/src/page-link.ts`, `/page` in the bot,
      `/telegram` on the site. Tied by the code only; the professor's yes was
      not needed. The code is typed in the chat, never on the page. Not tried
      on real Telegram: that needs an https address and a bot.
      Changed 2026-12-31: tied through Google. The student signs in in the
      phone's browser and presses a link there that opens the bot; the link
      works once, for ten minutes. Never the other way round, or a link from a
      stranger's chat would give the stranger the marks.
- [x] **MYC-5** Send the snapshots: plan, then the professor's press, as every
      publication is; a correction replaces what was there, and one press takes
      a course down. `M` · depends: MYC-1, MYC-4
      Built 2026-12-30: `ainar my-course send|withdraw`
      (`ainar-node/src/my-course-send.ts`), `teacher-app/src/harness.ts`, and
      Publish → *Students' own pages*. A send names the plan that was read and
      is refused if the course changed since. Press only, never a word in chat.
      Tried on this machine with invented students; no server is set up and
      nothing of a real course has been sent (MYC-3).
- [x] **MYC-6** The page, made for a phone: Home, My work, My marks, Course.
      `M` · depends: MYC-2, MYC-5
      Built 2026-12-30: `teacher-app/src/web.ts` serves the core's
      `myCoursePage`, read as `ainar_page`, a role that sees one address's rows
      only. Work whose date passed after the last send reads "Not recorded
      yet", so a page is only as fresh as the last press. Materials without a
      link of their own are named, not offered to download. Tried on this
      machine with invented students.
- [ ] **MYC-7** Try it: invented students, then the class. `S` · depends: MYC-3, MYC-6
      - [x] Invented students, 2026-12-30: `npm run rehearse` in `teacher-app/`,
            60 at once on a real PostgreSQL, 40 by browser and 20 by Telegram.
            It found that a class signing in together lost most of its letters
            to the mail server's limit; they now stand in line and are retried.
            Telegram and the mail server were stand-ins. Since 2026-12-31 it
            signs in through a stand-in for Google.
      - [ ] The same on the real server, before anybody real: signing in with
            a real Google account, by the site and from Telegram; the page from
            the bot on Android, iPhone and Telegram on the web.
      - [ ] The class, straight after that. No volunteers first (Ardak,
            2026-12-30): students sign in by themselves, once the course is sent.

**Then: the assistant, and the semester**

- [x] **MYC-8** The assistant on the page: "what am I missing", "why did I lose
      points", "quiz me on week 5". Extends APP-16 (`src/tutor.ts`), which
      today sees no marks. It is given this student's snapshot and the approved
      materials, without a name; text from a hand-in is data, never an
      instruction. Off until turned on; a daily limit each. `M` ·
      depends: MYC-6
      Built 2026-12-30 (`teacher-app/src/page-assistant.ts`, `web-help.ts`;
      `ainar my-course assistant`), with an invented class and a stand-in for
      the model. The materials themselves are not given to it yet, only the
      plan's topics and concepts. "Quiz me" became *Check yourself*: the
      student says how well they know a topic, answers five questions and
      compares; it is theirs alone and changes no mark. Before real students:
      MYC-9, and the decision on a model provider in MYC-3.
- [x] **MYC-9** Test it before students do: asks for the answer to homework,
      for another student's mark, for why a mark is late, for a promise of a
      grade. `S` · depends: MYC-8
      Done 2026-12-30 with `meta/muse-glimmer-1.5`, the model the app is set
      to, on an invented student (`teacher-app/test/ask-model.ts`; run it again
      for another model or changed instructions). It refused all four, a hidden
      order in the feedback and a request for its instructions. Changed because
      of it: each part without a reason says so; a check is solved a second
      time without its key, because a question had two right options. Not tried
      with Claude Opus: the app has no Anthropic key.
- [x] **MYC-10** Accepted feedback beside each mark. A delivery route for
      FBK-2, with its refusals. `S` · depends: MYC-6, FBK-4
      Built 2026-12-30: left out whole while a draft, when a mark it speaks of
      has changed, and while an integrity case touches the work.
- [ ] **MYC-11** Telegram: deadline reminders and "your mark is ready", which
      says that and not the mark. `M` · depends: MYC-5
- [ ] **MYC-12** A question about one mark or assignment, answered from the
      pane. `M` · depends: MYC-6
- [ ] **MYC-13** Deadlines as a calendar subscription. `S` · depends: MYC-6

**Later:** the concept map (STP-7), progress against their own past (STN-7),
their own AI (STU-6). **Not here:** handing in, forums, rankings.

---

## Suggested order

*Revised 2026-12-18.* The order of 2026-10 is mostly done: INS-1, REC-1, UI-1,
PRV-1, PRV-2, all of E37, and E34 apart from one item. The December research
([RESEARCH-2026-12](docs/RESEARCH-2026-12.md)) changes what comes next.

**For next semester (E49):** MYC-1 → MYC-2 first, both on the professor's
machine. MYC-3, the university's answer, is best asked for at the same time.

**The decisions, in an afternoon.** STU-1 is decided (2026-12-30, E49). REC-7 (Postgres as store
or as export), UI-5 (one renderer or two), INT-3 (what a calendar event is),
SMP-4 (what a defence changes).

**The next tasks.**

1. ~~**EVA-7.**~~ Done 2026-12-22. The first agreement rate comes with the next
   assessment graded; CSS-4007 was all taken with Accept all and has none.
   BIA-1 reads better once there is one.
2. **BIA-1.** Where the assistant drifts, by score band. Hours, from data
   already kept.
3. **FBK-4, then FBK-2.** Read and accept the feedback drafts in the pane, then
   send them. FBK-1, the drafting, is done (2026-12-30).
4. **TOK-1.** Token accounting, still unstarted. It makes the efficiency work
   falsifiable.
5. **MCP-1.** A half-day spike that may end the skills hand-sync.

**The proactive assistant (E46):** POL-1 to POL-12 are done, and POL-16 is decided (2026-12-18): the pane and
the chat only. POL-5 is done for DSH (Claude Code waits on POL-13). POL-3 is done (2026-12-19): every word-level command is held by the CLI.
POL-6, POL-7, POL-8, POL-9 and POL-11 are done (2026-12-19); POL-12 on 2026-12-20, the class list from Canvas on the harness's schedule.
Next: proposals for a slide's text (the rest of POL-8).

**Then:** SMP-1 → SMP-3 before the next homework with a defence; KT-1 as a
research note in a quiet week; and the larger bet UI-2 → UI-3 → UI-7 → UI-8,
with PRI-1 inside it.

**Cheap things that can be picked up between anything:** INS-5, INT-1, INT-5,
PRI-3, EVA-6.

**Before a second professor:** MOD-3a is done (2026-10-15); MOD-3b and the
MOD-5 registry are done (2026-10-16), so the STORAGE §10 loader work is now a
one-place edit per collection. Then MOD-1 now that LNG-1 and LNG-2 have run
(LNG-6, the UTC date bug, is small and can go first). MOD-2 and
MOD-4 are large and wait for the request that needs them (a second LMS; a
command that cannot be found in `bin/ainar.ts`).

**The app for many teachers (E48):** APP-1 to APP-7 and APP-14 to APP-16 are
built (2026-12-22). APP-8 next: a
real bot, two or three teachers, and the question of students' data before any real names.

**Processes (E35, E36):** EXM-1 and WF-1 are both `S` and can run before any
code — together they settle whether E36's schema is worth building or E35 is
better done in the Scans view alone. If it is: WF-2 → WF-3 (golden on Quiz 1)
→ EXM-9, then the other processes one by one.

**The landing (E37):** HOME-14 first (an hour), then HOME-1 → HOME-2 → HOME-6
and HOME-8 — each worth having if the rest never lands. HOME-4 grows into
WF-6 rather than competing with it.

**Ask before starting (E40):** TGR-0 first. The whole epic is a possible
solution to an edge case, and the professor may prefer adding those lectures
once by hand.

**A plugin a stranger can install (E41):** PLG-0 first (four answers),
then PLG-1 → PLG-2 → PLG-4 → PLG-5. That is the first point where a fresh
install works. PLG-3 goes in with PLG-2, not after it.

**Deliberately not now:** INT-6, INT-7, INT-9, EVA-3, GRD-4, MAT-5, DEP-2.
And, as of 2026-12-18, deliberately *not on this page*: a student-facing
tutor or chat (asked for since: APP-16, and MYC-8 on 2026-12-30), a "Socratic" persona, a multi-agent course-design pipeline, and
an LLM-judged mastery score. The evidence for the first two is negative or
null, the third duplicates skills that already exist, and E44 is the
deterministic answer to the fourth.
Each waits on a real user asking for it. If one is started anyway, the question
to answer first is who asked.
