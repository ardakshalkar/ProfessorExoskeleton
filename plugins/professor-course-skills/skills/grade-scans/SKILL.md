---
name: grade-scans
description: Take scanned paper exams — one PDF per student or one batch PDF of the whole class, with or without variants — split them into one paper per student, match each to the roster, read the answers off the pages, and hand them to grading. Use when the user uploads, drops or points at scanned exams, scans, a PDF of handwritten papers, a scanner batch, or asks to grade paper exams, quizzes or midterms that were written by hand.
stage: assess
requires: [assessments, items, enrollments]
produces: [submissions, item_responses]
writes: records
---

> **Non-negotiables.** This skill proposes; a person decides.
>
> - Write into the course, where the record belongs — the file for its
>   collection under `courses/<COURSE>/`, with its real identifier — and mark
>   every record you write `approval: draft` (a grade: `status: suggested`).
>   Nothing is moved afterwards, and nothing student-facing reads a draft.
> - **Never accept your own work.** Do not write `approval: approved`, a
>   `professor_decision`, or an approved status. The one exception is a draft named on
>   a question card when the professor presses Accept on it
>   (`/ainar-records`, *Ask on a card*); never a grade.
> - **No student name, email or institutional number in any file under the
>   workspace,** and none in your report either — name a paper by its file and
>   page range, or by its pseudonym. Names live only in the private folder.
> - Before reporting anything: `bin/ainar validate <COURSE>`, and fix every error.
> - Never do by hand what a command does exactly — splitting, matching a number
>   to the roster, `score-items`.

> **Needs the Course pane for review.** Splitting, matching, reading and
> scoring run from the CLI. The professor's own steps, confirming a near-miss
> name, spoiled copies and reviewing the answers (**Scans → Grade the
> answers**), are in the pane. Without it, give the professor the exact
> `ainar scans assign … --student / --reject / --skip` command for each
> unresolved paper and the `ainar grade status RUN --assessment A` output for review. Do not
> point them at a tab they do not have.

# Grade scanned paper exams

A scan carries names and handwriting, so it never enters the repository. It
lives in the private submissions folder — `~/.ainar/submissions/<RUN>/<ASSESSMENT>/`
(or `AINAR_SUBMISSIONS_DIR`) — and the course gets only pseudonymous records.
`STORAGE.md` has the layout; `ainar-node/src/scans.ts` has the rules.

**Where the commands run.** Every step that writes the private folder —
`scans file`, `plan`, `names`, `apply` — goes through the **`scan_pile` tool**
when you have it (`step: "plan", run, assessment, pages_per_student: 4`, and
so on). It runs them in the harness's process; your shell's sandbox cannot
write `~/.ainar/` and would ask the professor to approve each one. The
`bin/ainar scans …` lines below are the same steps for a shell with no such
tool. `status` and `identify` only read, and work anywhere.

The work is two passes, and they are kept apart on purpose: **first read what
is on the page, then grade it.** A reader who is also grading starts seeing the
answer they expect.

```
_inbox/*.pdf ──plan──► _inbox/plan.yaml ──apply──► <STUDENT>/scan.pdf + transcript.yaml
                        (you fill: pages,           + records/submissions.yaml
                         who, variant)                         │
                                                  you read ◄───┘
                                                  transcript.yaml ──record──► records/item-responses.yaml
                                                                                   │
                                                          score-items (choice) ◄───┤
                                                          /grade-batch (written) ◄─┘
```

## 0. Which exam, and where things stand

**If nobody has said which assessment the pile is** — "here are the scans, grade
them" — it goes to the run's unfiled inbox, `~/.ainar/submissions/<RUN>/_inbox/`,
and `/import-assessment` §1 works it out: read the covers, `scans identify`,
ask the professor, `scans file`. Never pick the assessment yourself.

Once it is filed:

```bash
bin/ainar scans status CSS-4008-2026-FALL --assessment ASSESSMENT-MIDTERM
```

It says how many PDFs are in the inbox, how many papers are planned, placed and
transcribed, and who has no scan yet. Start every session here: the pipeline is
resumable, and each step only does what is still waiting.

**Before anything else, check the assessment has its questions recorded** —
`questions N` in the status. No items means nothing to transcribe against, and
`scans plan` refuses: the exam already exists, so its questions are imported
from the paper, not designed — `/import-assessment` §2–§5, then come back. An
exam with versions has each version-specific item marked
`extensions: { variant: A }` (shared questions carry no variant); `status`
prints the variants it found.

## 1. Choose the workflow from what arrived

Put the PDFs in `_inbox/` (ask the professor to, or copy them there if they
point you at them). Then pick the shape that matches the pile:

| What arrived | Plan with | Then |
| --- | --- | --- |
| **One PDF per student** | `scans plan RUN --assessment A --per-file` | `scans names`, then read the covers it could not |
| **One batch, every paper the same length** | `--pages-per-student N` | check the first page of every proposed range is a cover |
| **One batch, papers of different lengths** | `scans plan RUN --assessment A` (no shape) | read the pages, find each cover, write the ranges |
| **Several batches** (sections scanned separately, a late paper) | run `plan` again after each arrives | it adds new files and keeps what you wrote |
| **A rescan of one student** | drop the new PDF in, `--per-file` | `apply --replace` for that student |

**Duplex scans.** A double-sided scan puts both sides in the PDF, so a
two-sheet exam is 4 pages: `--pages-per-student 4`. Back sides that are blank
still count.

**Fixed length is a guess, not a fact.** A student who asked for an extra sheet
shifts every paper after them by a page. Before applying a fixed split, read the
first page of each range; the first range whose first page is not a cover is
where the drift starts — fix the ranges from there.

## 2. Fill the plan

`_inbox/plan.yaml` is private. One entry per paper:

```yaml
sources:
  - file: midterm-batch-1.pdf
    page_count: 61
    papers:
      - pages: 1
        skip: question sheet          # a page that is nobody's: its own entry
      - pages: 2-5
        number: "220103456"           # as written on the cover, in quotes
        variant: A                    # as printed on the cover
      - pages: 6-9
        name: <as written>            # when there is no number
        variant: B
        rotate: { "8": 180 }          # a page scanned upside down
```

**Once the ranges are right, read the covers with `scans names`:**

```bash
bin/ainar scans names CSS-4008-2026-FALL --assessment ASSESSMENT-MIDTERM
```

It sends the top 2.6 inches of each paper's first page to the same vision
model `scans read` uses, and writes `name` or `number` into the plan as
written, `also` for any other name on the cover, with `confidence`, `read_by`,
and a `note` when a person should look: no name found, a low-confidence read, a
name in another hand, or a first page that is not a cover
(where a fixed split has drifted; no name is written for that range). It
prints pages and confidence, never a name. It reads only entries nobody has
filled; `--force` reads the unplaced ones again. A pile of 51 covers costs
about ten cents.

**Sheets out of order.** A range whose first page is not a cover makes
`names` read the tops of its other pages until one is. If it finds the cover
there, it writes `reorder: "2,1,3-4"` beside `pages:`, the same pages with the
cover first, and no name. That is a suggestion: look at the cover page it
names. If only the sheets were swapped, copy `reorder` into `pages`
and run `names` again; it reads the paper then. When neighbouring ranges also
start off their covers, the split has drifted rather than sheets swapped, and
no order is suggested: fix the ranges from the first one that is off.

It places nobody: `apply` still does the matching. On the 2026-10-05 Quiz 2
pile of CSS-4007, every paper it placed matched a reading made by hand, and it
left about one in four waiting that a careful look could place. Those, and every
entry with a `note`, are what you read yourself next.

**Read a cover by looking at it, never with OCR.** Use the Read tool on the PDF
(`pages: "1-5"`; at most 20 a call). If the PDF is too large for that, render
the one page with `pdftoppm -png -r 150 -f N -l N -singlefile` into the
private `_inbox/` and Read the PNG. Do not try Windows OCR, Tesseract or any
text extractor: they cannot read handwriting and return nothing useful. A name
may be written above the title or in a margin, not only on the Name line.

- **Who.** Prefer the student number: it resolves exactly. A name is matched
  against the enrolled students with case, punctuation and word order ignored,
  then across scripts (Latin handwriting finds a Cyrillic roster name, and a
  patronymic left off is fine), then by a close spelling when nobody else in
  the run is near it — and must match exactly one. One word alone (a first
  name only) places the paper when exactly one enrolled student has that word.
  Write the name as you read it, in the script it is written in; do not
  transliterate it yourself. A paper placed on a close spelling gets
  `match: close`, and one placed on one word `match: partial`: those are the
  ones the professor checks first. A second name on the cover — a full name
  above the title, a name in a margin — goes in `also: [...]`, never merged
  into `name`; `apply` tries it too, and holds a paper whose names fit two
  different students. If you cannot read either, leave both out and
  write a `note` — `apply` will hold that paper and say why. **Never** guess a
  student, and never look names up in the roster yourself to "help" a match:
  no `student:` from you, ever — that is the professor's word, and a
  `student:` written from a first name is how two papers on Quiz 2 of
  CSS-4007 were pinned to one person.
- **Variant.** Read it off the cover. If the cover does not say, compare the
  first question with each variant's items and write a `note` saying you did —
  and tell the professor, because a wrong variant grades a paper against
  someone else's questions.
- **Every page, exactly once.** Blank sheets, a question sheet, a seating list:
  each is an entry with `skip:`. `apply` refuses a file whose pages do not add
  up, rather than splitting it by a wrong range.

## 3. Apply

```bash
bin/ainar scans apply CSS-4008-2026-FALL --assessment ASSESSMENT-MIDTERM --dry-run
bin/ainar scans apply CSS-4008-2026-FALL --assessment ASSESSMENT-MIDTERM
```

For each paper that resolves: `<STUDENT>/scan.pdf` (its pages, turned where you
said), `scan.json`, a `transcript.yaml` to fill, and a Submission in the course
(`records/submissions.yaml`, pseudonymous, no approval — a paper handed in is a
fact). A batch every page of which is placed moves to `_inbox/done/`.

A paper that does not resolve — nobody matches, two people match, two papers
resolve to one student, a student already has a different scan — stays in the
plan with a `problem:` beside it. A near miss names the nearest pseudonym; that
is a lead for the professor to confirm — in the pane's **Scans** tab, which
shows each paper's name line beside its candidates, or with `ainar roster
whois` — not one for you to write in. Their answer is
`scans assign RUN --assessment … --pages 13-14 --student STUDENT-…` (or
`--reject STUDENT-…`, or `--skip WHY`), which also takes back a paper placed on
the wrong student and carries its transcript to the right one; run it only on
their word. For a whole class, point them at **Review all name matches** in the
Scans tab — every correspondence as cards, confirmed in one press. Fix what you can from the pages; the rest is the professor's:
tell them which file and which pages, never the name.

**Two papers for one student** are both held, each with `clash:` naming the
other. Usually one is a spoiled copy handed in with the real one (nearly
blank, a crossed-out start); sometimes someone wrote a classmate's name. Which
it is, is the professor's call: look at both, tell them what you see (how much
each has written, whether the hands look alike, any other name on the cover),
and point them at the Scans tab, where the two are drawn whole side by side
with a **Spoiled copy** button. Their answer is `--skip "spoiled copy"` on one,
or `--student` on the one that is someone else's.

## 4. Read the answers

Let the CLI read them. It renders each placed `scan.pdf` at 200 dpi into
overlapping bands, skips blank backs, sends each paper to DeepSeek's vision
route once at reasoning effort `low`, and fills every transcript nobody has
read yet — keeping the model's reply beside it in `reading.json`:

```bash
bin/ainar scans read CSS-4008-2026-FALL --assessment ASSESSMENT-MIDTERM --dry-run
bin/ainar scans read CSS-4008-2026-FALL --assessment ASSESSMENT-MIDTERM
```

Do not read the pages yourself with `read_image` or a workflow of subagents:
that costs more and is no better (measured on Quiz 1, 2026-10-02). The command
prints each paper's status. A paper `partly read`, `unparsed` or `failed` keeps
its unread entries, with a `note` saying why; read those few by hand, below, or
re-run with `--student STUDENT-… --effort high`. Already-read transcripts are
left alone unless `--force` is passed — never pass it over one the professor
corrected.

To fill a transcript by hand: it already lists the questions of that student's
variant, in order. For each:

- **Choice items:** `chosen: [b]` — the options marked. Two marked, or one
  crossed out and another circled: write what you see in `note`, put the final
  one in `chosen` if it is clear, and `confidence: low` if it is not.
- **Written items:** `text:` the answer as written — word for word, not
  corrected, not summarised. Formulas in plain LaTeX (`$\delta = 0.05$`). A
  struck-through passage goes in `note`, not in `text`.
- **Nothing written:** `blank: true`. Only when the space is really empty — a
  wrong answer is not a blank.
- **`page`** — the page of `scan.pdf` (1-based) where the answer is, and
  **`confidence`** — `high`, `medium`, or `low` when the handwriting is
  uncertain. Low is not a failure; it is the list the professor looks at first.
- Set `read_by` to the model you are.

Do not grade while reading. Do not skip a question because it looks easy.

```bash
bin/ainar scans record CSS-4008-2026-FALL --assessment ASSESSMENT-MIDTERM
```

A complete transcript becomes ItemResponses marked `approval: draft` — a model
read that handwriting. An incomplete one is held whole and listed with the
questions still unread; an option that is not on the paper, or a question from
another variant, is refused.

## 5. Grade

```bash
bin/ainar score-items CSS-4008-2026-FALL
```

scores the choice items against the key — never score them yourself. A written
question with no rubric criterion yet — always the case for an imported exam —
gets one proposed from the class's answers first: `/import-assessment` §7,
`scans answers`, the answers grouped into `groups.yaml`, and the professor's
reply. The professor reviews and grades in the pane — **Scans → Grade the
answers**: the rubric with the groups under its levels, then every answer as a
card beside its page, one question at a time. `bin/ainar grade status RUN
--assessment A` says where each question stands. Where a group's score is not
enough, the written items go to `/grade-batch`: criterion by criterion, from the
recorded `raw_response`, checked against the page itself when the transcript was
`low`.
Cite the scan by reference, never by copying it:

```yaml
ai_suggestion:
  evidence:
    - source_ref: private://submissions/CSS-4008-2026-FALL/ASSESSMENT-MIDTERM/STUDENT-4F2A7Q/scan.pdf
      location: "p.3, question 3"
```

(the `ref` on the student's submission is that path.)

## 6. Report

- papers placed, and papers waiting — by file and pages, with the problem;
- enrolled students with no scan;
- answers read with low confidence (`scans record` lists them), and any
  variant you inferred rather than read;
- what `score-items` found (difficulty, a shared wrong answer);
- then `/grade-batch`'s report for the written items.

Hand over plainly: the item responses are `approval: draft`, the evaluations
`status: suggested`; `bin/ainar drafts CSS-4008-2026-FALL` lists them.

Once every answer is decided, the last step is the marks reaching Canvas — the
Scans bar's seventh step. That is `/publish`'s *Grades* section: you preview and
link, the professor presses Send in the pane.

## Rules

- **Scans, page images and transcripts stay in the private folder.** Nothing
  from them is copied into `courses/` except what `scans` itself writes.
- **Never guess an identity or a variant.** A paper held is a paper the
  professor can place in a minute; a paper placed under the wrong student is a
  grade on someone else's record.
- **A transcript is what is on the page,** not what the student meant.
- **Never name a student** in a file under the workspace or in your report.
