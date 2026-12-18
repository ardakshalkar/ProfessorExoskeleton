# Agentic and educational AI, December 2026: what it means for the backlog

A short review done on 2026-12-18 to revise [`BACKLOG.md`](../BACKLOG.md).
It covers two areas: what the evidence says about AI in teaching, and where
agent harnesses and protocols are going. Each finding ends with what it
changes here. The new epics are E42 to E45; the re-ranks are noted in place.

Where a number comes from a search summary and not from the paper itself,
the note says so.

---

## 1 · Education: what the trials found

**A course-integrated tutor made grades worse.** Liu et al. (University of
Maryland, EdWorkingPaper 26-1598, Sept 2026; read from the paper). The trial
had 2,379 undergraduates and 30 instructors across disciplines. Among sections
of the same course, giving students access to the tutor lowered final grades
by 0.37 SD and LMS participation by 0.90 SD. The losses were larger for
first-generation students. The authors read this as the tutor displacing
engagement with the course's existing activities, without improving
performance.
→ **STU-1.** This is the strongest evidence so far for staying
professor-facing. A student-facing tutor is not neutral by default.

**Instructor-controlled AI feedback did work.** Michigan, CHI 2026, an RCT
with 354 students. TAs could adopt, edit or discard AI-drafted essay feedback,
and students wrote better revisions. TAs agreed with 88% of the AI's
judgements. A related study found TAs gave almost twice as much feedback in
the same time. (From the news release and the Stanford SCALE review; the
paper itself was not read.)
→ This is the shape of AINAR: drafts, and the professor decides. Two
consequences. **EVA-1/EVA-2** (record accept / edit / reject) measure exactly
what this trial reports, so they move up. **E21 (FBK)** is the use case the
evidence supports best, so it moves up too.

**Other tutor trials were mixed.** A Taipei high-school RCT (770 students)
found +0.15 SD, and the three pedagogical prompt framings it tested made no
significant difference. A vendor-funded UK GCSE trial reported g = 0.33.
→ Prompt-level "pedagogical guardrails" are not a proven lever. Do not build
a Socratic-tutor persona and expect it to carry the result.

**LLM graders drift by score band.** A comparison of six LLMs against human TAs
found acceptable correlation overall. But the models were more lenient than
humans on weak work and stricter on strong work. (From a search summary.)
→ **E42.** AINAR already stores the suggestion beside the
`professor_decision`, so this bias can be measured per band at no cost.

**Oral checks are coming back, and they are sampled.** UCL argues for
*sampled viva moderation*: written work stays the main route, and a sample of
students is asked aloud, presented as moderation and not as detection.
Queen's and Auckland report similar models. Running full oral assessment for
everyone is the known cost problem.
→ **E43.** AINAR has the defence desk (DEF), the live examiner (LVE) and
standing profiles (E38). What it lacks is a policy for *who* gets asked.
Sampling keeps the "never accuses" line of E38.

**LLMs are poor mastery estimators.** In an IEEE Access 2026 paper (arXiv
2512.23036), deep knowledge tracing beat LLMs on next-answer prediction (AUC
0.83). Even fine-tuned LLMs gave inconsistent mastery trajectories. The
authors' recommendation is a hybrid: a dedicated learner model, with the LLM
as the interface. ConceptKT (arXiv 2603.24073) argues for concept-level
deficiency prediction.
→ **E44.** `StudentConceptState` is categorical and set by judgement. A
deterministic estimate beside it fits "the pane does deterministic work".
With ~60 students a run, DKT is out of reach, but Elo- or BKT-style counting
is not.

## 2 · Agents: harness and protocol

**MCP 2026-07-28** is the fifth spec release. It brings a stateless core;
**Tasks** (a tool call returns a handle, which the client polls or cancels)
and **MCP Apps** (server HTML in sandboxed iframes) as versioned extensions;
and **Skills over MCP**, where a server ships its tools together with the
instructions for using them. According to Anthropic's post, Tasks and
elicitation are GA in Claude and Skills over MCP is in public beta. This repo
pins `@modelcontextprotocol/sdk` 1.30.0; whether that version carries these
features has not been checked.
→ **E45.** Skills over MCP would serve the skills from the server, ending the
hand-sync between the repo and `~/.claude/skills`. It would also help E41's
fresh install. Tasks are the protocol shape of E34's jobs. This is a spike
first.

**Context engineering is the main systems problem.** Every 2026 harness
write-up says this in its own words. One finding stands out: machine-generated
context files *lowered* task success compared with no context file, and raised
cost by more than 20%.
→ **TOK-3** (SKILL.md diet) gains a reason beyond cost. It also argues
against generating skill text automatically.

**Evals.** The recurring advice: read transcripts before trusting a score,
watch production drift, and test the harness itself (resume after
interruption, compaction, approval branching, artifact recovery, subagent
hand-offs).
→ **EVA-5, EVA-6** added to E8.

---

## Sources

- Liu et al., *The Effects of Course-Integrated AI Tutoring…*, EdWorkingPaper 26-1598 — https://doi.org/10.26300/y3f8-vh05
- Michigan Engineering, *AI helps instructors give better feedback but can't replace them* — https://news.engin.umich.edu/2026/04/ai-helps-instructors-give-better-feedback-but-cant-replace-them/
- Stanford SCALE, *The Evidence Base on AI in K-12: November 2026* — https://scale.stanford.edu/ai/evidence-base-review/evidence-base-ai-k12-november-review
- metaroles.ai, *AI Tutors: What the Randomized Trials Found* — https://metaroles.ai/posts/ai-tutors-trials
- *Guardrails or Roadblocks? Pedagogical style in AI TAs for programming* — https://arxiv.org/pdf/2609.29995
- Times Higher Education, *Sampled vivas are pivotal in combating AI cheating* — https://www.timeshighereducation.com/opinion/sampled-vivas-are-pivotal-combating-ai-cheating
- Queen's University, *Oral assessments* — https://www.queensu.ca/ctl/ai-mitigation-oral-assessments
- University of Auckland, *The case for oral exams in the age of AI* — https://www.auckland.ac.nz/en/news/2025/10/02/the-case-for-oral-exams-in-the-age-of-ai.html
- LLM vs DKT learner modelling — https://arxiv.org/abs/2512.23036
- ConceptKT — https://arxiv.org/html/2603.24073
- MCP 2026-07-28 release — https://blog.modelcontextprotocol.io/posts/2026-07-28/
- *Bringing MCP 2026-07-28 to Claude* — https://claude.com/blog/bringing-mcp-2026-07-28-to-claude
- *Modern Agent Harness Blueprint 2026* — https://gist.github.com/amazingvince/52158d00fb8b3ba1b8476bc62bb562e3
- marmelab, *The State of AI Harness Engineering 2026* — https://marmelab.com/blog/2026/09/24/the-state-of-ai-harness-engineering-2026.html
