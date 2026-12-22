---
name: course-status
description: Report where every course in the workspace stands right now — validation errors and warnings, what is waiting on the professor, and what to build next. Use at the start of a session, when the professor asks how things stand across their courses, or what needs them without naming a course. A prioritised inbox for ONE named run is /action-inbox; this is the view across all of them.
stage: orient
requires: []
produces: []
writes: nothing
---

> **Non-negotiables.** This skill reads. It writes nothing anywhere.
>
> - Report what the commands say. Never fix, accept or publish anything because
>   the status suggested it; name the skill or the press that would.
> - Real students are in this data. Report pseudonyms as pseudonyms.

# Say where every course stands

The first question of a session is *where am I*. Run this before asking the
professor what they want: the answer is usually already in it.

## Do this

```bash
bin/ainar validate
```

This walks every course in the workspace and prints its errors and warnings.
Each course's run id is `course_version_id` in `courses/<COURSE>/version.yaml`.
Then, for each run:

```bash
bin/ainar inbox <RUN_ID>
```

It prints JSON. Read these parts of it:

| Field | What it says |
| --- | --- |
| `readiness.phase` | the week the run is in |
| `readiness.next_step` | what to build next, and the skill that builds it (`next`) |
| `pending_evaluations` | grades to decide |
| `assessments` | what is due, and whose work is missing |
| `open_signals`, `interventions_awaiting_approval` | what was noticed about the class, and what waits for a yes |

When the professor asked about one course, run it for that course only.
`--date YYYY-MM-DD` reports as of another day; without it, today is clamped into
the run's own term.

## Report

1. **Where each course stands**, named. They may teach several, and a bare
   number is ambiguous.
2. **What is waiting**: grades to decide, submissions outstanding, open signals,
   interventions to approve.
3. **What is next to build**, with the skill `next_step` names.

Copy the counts; do not work them out again. If a command fails for one course,
say which one and carry on with the rest.

This reads the workspace files only. If the professor asks whether a database
copy or Canvas is up to date, say this skill cannot see that.

## Then

- One run needs a prioritised, actionable list → `/action-inbox`
- The professor wants to see it rather than read it → `/course-dashboard`
- A stage is unfinished and they want to fill it → the skill `next_step` names
