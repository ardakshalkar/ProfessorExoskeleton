---
name: revise
description: Make a small change to something that already exists — fix a word on a slide, correct a figure in a handout, reword a brief, change a deadline — without regenerating the whole thing. Use when the user asks to change, fix, correct, reword, replace, update or tweak part of a deck, handout, brief, quiz or any recorded detail, or points at a specific slide, question, week or field. Producing a material that does not exist yet is /make-materials; sending the corrected version out is /publish.
stage: any
requires: []
produces: [documents, resources]
writes: record
---

> **Non-negotiables.** This skill proposes; a person decides.
>
> - **The smallest edit that does the job.** A word is a word. Never regenerate
>   a deck, a brief or an assessment because one line of it is wrong — the
>   professor's own edits are in that file, and a regeneration silently
>   discards them.
> - **Never invent a new identifier, and never write `supersedes` by hand.** A
>   recorded material is edited in place; the record catches up when it is
>   published. Both of those were the old answer and both are wrong now.
> - **Claims come from the professor.** Correcting a typo is yours; changing a
>   weight, a deadline, an outcome or a mark is theirs. Propose, show, wait.
> - **Never accept your own work** — never write `approval: approved`, a
>   `professor_decision` or an approved status — and never `ainar lms push
>   --target canvas-api` or `--target sheets-api`. `ainar publish … --confirm`
>   publishes only what the professor has accepted; only `/publish` runs it, on
>   explicit instruction.
> - **No student name, email or institutional number** in any file you touch.
> - After editing anything the record describes: `bin/ainar validate <COURSE>`.

# Revise something that already exists

**Needs:** `bin/ainar impact`, which answers what the thing is — a material, a
topic (`MODULE-…`) or a piece of graded work (`ASSESSMENT-…`) — and what hangs
off it. Without the CLI you can still edit the file; what you lose is knowing
what the edit breaks, so say that plainly rather than guessing.

## 1. Decide what kind of change this is, first

Four kinds, and they have four different answers. Getting this wrong is the
whole failure mode this skill exists to prevent.

| What they asked to change | What it is | What to do |
| --- | --- | --- |
| a word, a figure, a slide, a paragraph | **the content of a material** | edit that file in place — §2 |
| a deadline, a weight, a room, a title | **a field of a record** | §4. It is not a material and there is no file to edit |
| "this question is wrong" | **an item in an assessment** | the item is a record; §4, and the brief may need §2 as well |
| "we should cover X instead" | **not a revision** | that is `/plan-term` or `/make-materials`. Say so |

If the request is ambiguous — *"fix week 7"* — ask which. Do not pick the
largest reading, and do not pick the smallest one silently.

## 1a. A change the professor already made — *Save + check*

The pane's course page saves a title or a description itself and then sends
this skill the change: the item, the old value, the new value, and the list of
what points at it (`ainar impact MODULE-07` or `ASSESSMENT-HW-04` prints the
same list). The change is **already saved and is the professor's decision** —
do not undo it, re-ask it, or edit that field again. Your work is what it
leaves behind.

**First, say what kind of change it is**, in one line, with the reason:

| Kind | Looks like | What it leaves behind |
| --- | --- | --- |
| **rename** | same subject, new words — *MCP & Integrations → MCP and Tool Use* | only what prints the title: the course page, the Canvas assignment, a deck's title slide |
| **refocus** | same area, a different angle or scope — *Agents → Agents in Production* | the concepts, the slides, perhaps the brief |
| **different topic** | another subject — *Agents → Robotics* | concepts, outcomes, materials, and graded work that measures the old subject |

Read the old and new values against the topic's concepts and its graded work,
not against each other alone: a new title that still names every concept is a
rename however different the words look. When you cannot tell, say so and ask
— that question is the whole of this step.

**Then go through the groups in the list**, in the order given, and say for
each whether it still fits. Ask about the groups that need changing **one at a
time**; never batch every proposal into one message. A change to a concept, a
module's description or an outcome is a proposal: write it as a draft
(`approval: draft`) and ask on a card (`ask_user_question`: *Accept*, *Change
it*, *Leave as draft*), one card per group. A press on *Accept* accepts the
records that card named; then go on to the next group. A material is §2 and §3. Graded work that has
results keeps its questions — say what no longer matches and leave it.

**Last, name what is behind**: places that printed the old title until the next
publication. Name them and the command (`ainar publish update RUN`); do not run
it — that is `/publish`, on instruction.

A rename with nothing behind it is a one-line answer. Say so and stop.

## 2. Ask what the thing is before touching it

```bash
bin/ainar impact DOC-4410 --run CSS-4008-2026-FALL
```

It writes nothing. It says which file, whether that file is a draft or a
record, whether anything has been rendered from it, what points at it, where it
has already been published, and what follows. Read it before editing, because
two of those change what you should do:

- **`a draft`** — its record says `approval: draft` and nobody has accepted
  it. Edit it freely; it is a proposal either way, and it stays marked draft.
- **`a record`** — the course stands behind it and students may already have
  it. Edit it in place anyway: that is now supported and is the intended path.
  Say in your report that the change is live once it is published.
- **`rendered … STALE`** — a `.pptx` or `.pdf` built from the file you are
  about to edit. Your edit does not reach it. Name it, and name the rebuild.
- **`published … BEHIND`** — students are reading the old version right now.
  This is the fact the professor most needs and the one they cannot see.

Finding the identifier is yours: `course_outline` for the week, the Slides
table for a deck, `assessment_rubric` for an item. If two things match, list
them and ask. Never edit a document you found by guessing at a filename.

## 3. Make the edit, and only the edit

Change the line. Leave the rest of the file — the formatting, the comments, the
slide order, the professor's wording elsewhere — exactly as it was. A diff that
touches more than the request touched is a diff nobody can review.

Then check what the edit was supposed to leave alone:

```bash
bin/ainar validate CSS-4008
bin/ainar deck fit courses/CSS-4008/materials/MODULE-06-slides.md   # a deck
```

`deck fit` matters for slides specifically: three added words can push a slide
off the page, and the render refuses a deck whose markdown disagrees with its
plan. If the edit changed a slide's title, the plan in the record has to match.

## 4. A field, not a file

A deadline, a weight, a room, an assessment's title, a question's text: these
are records and there is no material to edit. The change is a change to the
record where it lives, and nothing about it needs accepting a second time.

Say which file and which line, show the change, and let the professor make it —
or, where the harness has a control for it, point at that: the pane's Tasks tab
sets a missing deadline, and its Integrations tab holds the LMS ids. Do not
hand-edit `courses/` YAML on their behalf without being asked to; when asked,
change the one key and nothing around it.

**A change that is yours, not theirs, is a proposal (POL-8).** When the
professor named the change — *move HW3 to Friday*, *rename week 6 to "MCP and
Tool Use"* — the words are theirs; make it as above. When the wording is yours
— *fix whatever is unclear in question 3*, a typo you noticed, a description
that no longer matches the slides — never edit an accepted record in place.
Propose it beside the record:

```bash
bin/ainar propose CSS-4008-2026-FALL items ITEM-03-03 \
  --set "prompt=Which of these is a supervised task?" \
  --why "Two options were defensible; the key is now the only answer." \
  --prompted-by "the professor asked to fix what is unclear in Q3" --by <model>
```

The record stays as it was, and students keep reading it. The professor sees
each field as it is and as proposed in Today · *Proposed changes*, and
accepts or rejects it there with a press. Accepting is theirs; you never apply
your own proposal. `--set` always writes text: a number, a true/false, a list or an object goes through `--set-json FIELD=JSON`; one
`--set` per field. A draft is not proposed to: edit the draft. Weights and the
grading scheme stay with `ainar grading propose`. A slide's text is in its
deck file, not a record field: §3, as before. `bin/ainar propose list RUN`
shows what is waiting; `propose drop` takes your own back.

**A weight, a block or the grading scheme is the grading policy.** The
Gradebook is its control: point there first. Before any edit to an
assessment's `weight` or `component`, or to anything under the run's
`grading_scheme`, read `grading_scheme.locked` on the run. When it is `true`,
do not edit — not even when asked — and say, in these words: *the grading
policy is locked; unlock it in the Gradebook.* `ainar validate` notes the lock
(`grading.locked`) and warns about a change made around it
(`grading.locked_changed`).

When it is not locked and you are asked to make the edit yourself, append one
entry to `grading_scheme.extensions.history` (create the list when it is
absent), in the shape the pane's writer uses (`historyEntry`,
`ainar-node/src/grading-policy.ts`), so the Gradebook can show and undo it:

```yaml
- at: 2026-10-15T09:00:00Z         # now
  action: change
  by: revise-skill
  summary: ["ASSESSMENT-HW2 weight 4% → 5%."]
  before:                          # the whole policy as it was before this edit
    components: [ ... ]            # the scheme's components, copied as they were
    points: null
    assignments:                   # every assessment of the run, not only the one touched
      ASSESSMENT-HW2: { component: VSK1, weight: 0.04 }
```

Append; never rewrite or drop an earlier entry.

## 5. Hand over what follows

Copy the `What follows` lines out of `ainar impact` rather than composing your
own — they are assembled from the same facts as the report, so they cannot
recommend a step the report does not justify. In practice it is one of:

```bash
bin/ainar materials build CSS-4008-2026-FALL     # a rendering is stale
bin/ainar publish update CSS-4008-2026-FALL      # somewhere has the old version
```

Both are `/publish`'s to run, and only on an explicit instruction. What you owe
the professor here is the list and the order, not the press.

When the edit left something waiting on them — a draft, a choice — end with a
question card (`ask_user_question`), not a question in prose; `/ainar-records`
says what a press on it lets you do. A finished change with nothing waiting ends
without one.

## Rules

- **Smallest edit, every time.** Regenerating a whole artefact for a wording
  change is the failure this skill exists to prevent.
- **No new identifiers, no `supersedes`, no copies of the file.** Edit in
  place; the record catches up when it is published.
- **Read `impact` before, not after.** A stale rendering and a published copy
  are the two things that make a one-word change bigger than it looks.
- **Say what is now out of date**, even when fixing it is somebody else's
  press. A professor who does not know the page is behind thinks they are done.
- **A claim is not a typo.** Weights, deadlines, outcomes and marks are the
  professor's to change, whatever the request sounded like.
- **Your wording on an accepted record is a proposal** (`ainar propose`),
  never an edit in place. It waits beside the record for the professor's Accept.
