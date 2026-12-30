/**
 * The whole CLI, in Node.
 *
 *     node --experimental-strip-types bin/ainar.ts <command> [args]
 *
 * Most commands here are a **surface over already-verified code**: they parse
 * arguments and print, and the payload underneath is one the golden fixtures
 * hold to the implementation this port replaces. No logic is reimplemented in
 * those, so nothing in them can drift in a way `npm run golden` would not catch.
 *
 * There is no `approve` any more (2026-09-29). A record an agent wrote sits in
 * the course marked `approval: draft`, and the professor accepts it by changing
 * the word — see `src/approval.ts`. `drafts` lists what is waiting.
 *
 * ## The write verbs
 *
 * There used to be a `REFUSED` table here: `lms`, `score-items`, `sql` and
 * `export` printed "run `python -m ainar` for that" and exited 1, and `dashboard`
 * and `page` were absent entirely. All six were ported on 2026-09-08 and Python
 * is not a dependency of this project any more — `PROVENANCE.md` records what
 * each was checked against. Each writes something, so each says what it wrote and
 * where; `score-items` and `import-submissions` take `--dry-run`, and the two
 * live `lms` targets take `--confirm` instead, because a dry run of a grade post
 * is a plan and this file already prints one.
 *
 * `lms` is the only command that reaches a third party with a record, and the
 * whole of it lives in `src/lms/` — this file parses its arguments and nothing
 * else. `scans read` sends page images to a vision model and brings back only a
 * draft transcript, kept in the private folder; it lives in `src/scan-read.ts`.
 * `scans names` sends the top of each cover the same way and brings back the
 * name as written, into the private plan; it lives in `src/scan-names.ts`.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { parse } from "yaml";
import {
  allRubrics,
  courseContext,
  enrollmentsOf,
  groupsOf,
  itemById,
  requireGroups,
  runById,
  enrolledIn,
  assessmentsOf,
  type CourseBundle,
} from "../src/bundle.ts";
import { blueprintPayload } from "../src/blueprint.ts";
import { gradebookPayload } from "../src/gradebook.ts";
import { calibrationPayload, pendingPayload, rubricPayload } from "../src/grading.ts";
import { inboxPayload } from "../src/inbox.ts";
import { COLLECTIONS, discoverCourses, loadCourse } from "../src/loader.ts";
import { dashboardPayload, rollUpCapabilities, studentRecord } from "../src/progress.ts";
import { extractEvidence } from "../src/evidence.ts";
import { bundleStats, exportBundle } from "../src/export.ts";
import { buildScript, schemaSql } from "../src/sqlgen.ts";
import { DATABASE_URL_ENV, describeTarget, formatStatus, maintenanceTarget, readStatus } from "../src/db.ts";
import { resolveVariable } from "../src/connections/store.ts";
import { renderHtml } from "../src/dashboard.ts";
import { TARGETS } from "../src/lms/index.ts";
import { MATCH_KEYS } from "../src/lms/base.ts";
import { runLms } from "../src/lms/command.ts";
import { CanvasClient, loadCanvasConfig } from "../src/lms/canvas-api.ts";
import {
  matchSections,
  parseLinks,
  readSections,
  recordCanvasIds,
  syncRows,
} from "../src/lms/roster-sync.ts";
import type { ImportResult } from "../src/roster.ts";
import { runConnections } from "../src/connections/command.ts";
import { runFiles } from "../src/storage/command.ts";
import { outlinePayload } from "../src/outline.ts";
import { loadStructure, loadStyle } from "../src/templates.ts";
import {
  copyMaterials,
  href,
  linkMaterials,
  publishable,
  renderPage,
  renderStatic,
  scanOrRefuse,
} from "../src/page.ts";
import { STUDY, studyFile, studyMaterials } from "../src/study.ts";
// @ts-ignore -- plain .mjs so `node prerender-widget.mjs` still needs no flags
import { prerender } from "./prerender-widget.mjs";
import { alignmentMarkdown, syllabusMarkdown } from "../src/report.ts";
import { coverage, validate, validateLoaded } from "../src/validate.ts";
import { IssueList, describe } from "../src/issues.ts";
import { AGENT_WRITABLE, approvedView, drafts as draftsIn, withRecords } from "../src/approval.ts";
import { dropRecordProposal, PROPOSABLE, proposalsIn, proposeChange } from "../src/record-proposals.ts";
import { candidateFiles, setRecordFields } from "../src/record-edit.ts";
import {
  dominantMisconception,
  emptyResult,
  scoreChoiceItems,
  successRate,
} from "../src/scoring.ts";
import {
  ENROLLMENTS_HEADER,
  type Enrollment,
  RosterStore,
  dropStudents,
  unaddStudents,
  buildRoster,
  loadSalt,
  readRows,
  reconcileEnrollments,
  refuseInsideRepo,
  rosterDir,
} from "../src/roster.ts";
import { defaultMarks, type SheetConfig, configPath, loadSheetConfig, saveSheetConfig } from "../src/grade-sheet.ts";
import { runSync } from "../src/sync/command.ts";
import { syncsOf } from "../src/sync/registry.ts";
import { runMarksSync } from "../src/sync/sheet-marks.ts";
import { dump } from "../src/yaml-out.ts";
import { SCHEMA_NAMES, jsonSchemaFor, shapeText } from "../src/schema.ts";
import {
  explainMissing,
  findConnection,
  loadRegistry,
  tokenFor,
  tokenPresent,
  usable,
} from "../src/connections/index.ts";
import {
  type AuthMode,
  anonymousCall,
  describePlan,
  pagedForks,
  planPublish,
  publish,
  recordedRepo,
  resolveAuth,
  starterChecksums,
} from "../src/homework.ts";
import { forkChoices, forksPath, githubLogin, recordedLogins, toForks, writeForks } from "../src/forks.ts";
import { activityPath, analyseForks, readActivity, writeActivity } from "../src/fork-activity.ts";
import { archiveRun, migrateLayout } from "../src/layout.ts";
import { organizeMaterials } from "../src/material-folders.ts";
import { newCourse, newRun } from "../src/scaffold.ts";
import { measureDeck } from "../src/deck.ts";
import { checkDeck, describeProblems, errorsIn } from "../src/slides/check.ts";
import { canRender, describeRender, PAGE, renderDeck, workspaceOf } from "../src/slides/render.ts";
import { deckForDocument, recordFor, type RecordedDeck } from "../src/slides/recorded.ts";
import { enableTiming, enableTimingFromEnvironment, reportTimings } from "../src/slides/timing.ts";
import { buildMaterials, documentRecord, producerFor, readProducers } from "../src/materials.ts";
import { printPaper, type AnswerLayout, type PaperFormat } from "../src/exam-paper.ts";
import {
  briefText,
  checkDefenceGrade,
  consentStatement,
  checkQuestions,
  cloneAtHandIn,
  codeDigest,
  collectCode,
  defenceEvaluations,
  defenceEvidence,
  defencePlace,
  ensureWholeDefence,
  recordConsent,
  saveAnswer,
  WHOLE_DEFENCE,
  readDefence,
  readPin,
  readSession,
  replay,
  transcribeTake,
  writeDefence,
  writePin,
  recordInPersonSubmission,
  repoUrl,
} from "../src/defence.ts";
import { checkDefence } from "../src/defence-check.ts";
import { resolveProfile, useWorkspaceProfile } from "../src/profile.ts";
import { pulledSubmissionId } from "../src/lms/pull.ts";
import { gradeChanges, realChanges } from "../src/grade-changes.ts";
import { currentProposal, policyDocument } from "../src/grading-policy.ts";
import { dropProposals, proposalsOf, recordProposal } from "../src/grading-proposals.ts";
import { configFromRegistry, describeTranscription, estimate, transcriber } from "../src/transcribe.ts";
import {
  RECORDING_TYPES,
  batchStatement,
  costTable,
  planFile,
  planLength,
  planRecordings,
  readRecordingPlan,
  recordingsInbox,
  writeRecordingPlan,
} from "../src/recordings.ts";
import { importMaterial } from "../src/materials-import.ts";
import { decidedAt, floatPaths, stampDocument } from "../src/records-write.ts";
import { setCurve } from "../src/curve.ts";
import { setMissingWork } from "../src/missing-work.ts";
import { setSetting, settingOf, standingProfile, type SettingName } from "../src/standing.ts";
import { sharedAnswers } from "../src/shared-answers.ts";
import { myCourses } from "../src/my-course.ts";
import { myCourseText } from "../src/my-course-page.ts";
import { assistantText, coursePackage, heldPages, pageAssistant, planSend, planText, sendCourse, setPageAssistant, withdrawCourse } from "../src/my-course-send.ts";
import { casesOf, decideCase, describeCase, integrityDir, openCase } from "../src/integrity.ts";
import { examReport, reportPlace, reportsDir, writeExamReports } from "../src/exam-report.ts";
import { checkFeedback, evidenceText, feedbackBatch, feedbackEvidence, feedbackOf, feedbackText } from "../src/feedback.ts";
import {
  applyScans,
  assignPaper,
  carryTranscript,
  fileScan,
  groupAnswers,
  planScans,
  rankAssessments,
  readPlan,
  recordTranscripts,
  runInbox,
  scanPlace,
  scanStatus,
  scanSubmissionId,
  submissionsDir,
  unfiledScans,
  unplaceScan,
  variantsOf,
  writePlan,
  type Shape,
} from "../src/scans.ts";
import { nameTargets, readNames } from "../src/scan-names.ts";
import { filenameHint, readCoverTitle, uploadedNames, usefulHint } from "../src/scan-identify.ts";
import { DEFAULT_MODEL, deepseekKey, deepseekReader, EFFORTS, readScans, readTargets, type Effort } from "../src/scan-read.ts";
import {
  acceptRubric,
  checkGroups,
  chooseProposal,
  decideGrades,
  spotEligible,
  spotWaiting,
  gradeBoard,
  moveAnswer,
  moveGroup,
  pointsOnlyRubric,
  readGroups,
  writeGroups,
  type DecidedVia,
} from "../src/grade-board.ts";
import { fileURLToPath } from "node:url";
import { importPaper, paperFiles, parseKey, parsePaper, readText, type Paper } from "../src/paper-import.ts";
import {
  // `TARGETS` is taken by the gradebook targets above, and these are a
  // different list of a different kind of thing.
  TARGETS as PUBLISH_TARGETS,
  type Target,
  announcementDigest,
  announcementText,
  carriesDocuments,
  checkAnnouncement,
  describePublication,
  describeRepositoryPublication,
  destinations,
  deleteAnnouncement,
  editAnnouncement,
  isUpdate,
  materialChecksums,
  pagePlan,
  publishPlan,
  unpublishedDrafts,
  readChannel,
  sendAnnouncement,
} from "../src/publish.ts";
import { FetchTransport } from "../src/lms/http.ts";
import {
  describeFreshness,
  fingerprints,
  freshness,
  heldBackForStaleness,
  noFreshness,
  nothingChanged,
  restamp,
} from "../src/freshness.ts";
import { Ledger, type Publication } from "../src/lms/ledger.ts";
import { describeImpact, impact } from "../src/impact.ts";
import { describeRecordImpact, recordImpact } from "../src/record-impact.ts";
import { Workspace } from "../src/workspace.ts";
import { DATABASE_WORKSPACE_ENV, databaseFor, openCourseStore } from "../src/store/open.ts";
import { decidesOrSends, refusal, sameInput, whoIsAsking, wordRequestLine } from "../src/press.ts";
import { auditDecisions, decisionsDir, recordDecisions } from "../src/decision-ledger.ts";
import { acceptancePayload, seenDrafts } from "../src/acceptance.ts";
import { drawSpotCheck, readSpotCheck, skipSpotCheck, writeSpotCheck } from "../src/spot-check.ts";
import { ACTIONS, actionForArgv, mayRun } from "../src/policy.ts";
import { grantFor, noteWord, wordUsedLine } from "../src/word.ts";
import { BOOLEAN_FLAGS, positionalOf } from "../src/argv.ts";



const args = process.argv.slice(2);

const flag = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

/** Every occurrence of a repeatable flag, with comma-separated values split. */
const flagList = (name: string): string[] => {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== `--${name}`) continue;
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) continue;
    for (const entry of value.split(",")) {
      const trimmed = entry.trim();
      if (trimmed) values.push(trimmed);
    }
  }
  return values;
};

/** Positional arguments only — a flag may sit before the command or after it. */
const positional = positionalOf(args);

const command = positional[0] ?? "help";
const rest = positional.slice(1);
// Which of the two produced the root is kept, so a "no courses/ here" answer
// can tell the professor to move or to pass `--root` rather than to fix an
// environment variable this CLI has never read.
const rootFlag = flag("root");
const root = resolve(rootFlag ?? process.cwd());
// Its files, and — when this is the workspace connected to a database —
// that database kept equal to them as each command flushes (src/store/open.ts).
const workspace = new Workspace(
  openCourseStore(root, { say: (line) => console.error(line) }),
  rootFlag ? "flag" : "cwd",
);
// The profile (institution, timezone, grading shapes, marks) every command below reads.
useWorkspaceProfile({ root });

const out = (value: unknown): void =>
  console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));

/** The bundle owning a run. */
const forRun = (courseVersionId: string) => workspace.findRun(courseVersionId);

/**
 * The workspace's only course, for commands that take a drafts directory rather
 * than a run id. Ambiguity is an error rather than a guess: approving into the
 * wrong course would write records a person never reviewed.
 */
const onlyCourse = () => {
  const ids = workspace.courseIds();
  if (ids.length !== 1) {
    throw new Error(
      `this workspace holds ${ids.length} courses (${ids.join(", ")}); name the run with --course-version`,
    );
  }
  return workspace.load(ids[0]!).bundle!;
};

/** The bundle's only run, on the same terms. */
const soleRun = (bundle: ReturnType<typeof onlyCourse>): string => {
  const runs = [...runById(bundle).keys()];
  if (runs.length !== 1) {
    throw new Error(
      `this course has ${runs.length} runs (${runs.join(", ")}); name one with --course-version`,
    );
  }
  return runs[0]!;
};

/**
 * Derive evidence from what the professor has accepted, validate the merged
 * bundle, and write it unless this is a dry run. Shared by `extract-evidence`
 * and by `grade decide`, which runs it after every decision so concept
 * progress follows the marks without a second command.
 *
 * Writing before validating would leave records in `courses/` that `ainar
 * validate` then rejects, with nothing to say which of them were mechanical —
 * so a failed validation writes nothing and returns the errors.
 */
const deriveEvidence = (
  bundle: ReturnType<typeof forRun>,
  runId: string,
  { dryRun = false, list = true }: { dryRun?: boolean; list?: boolean } = {},
): { produced: Record<string, unknown>[]; refreshed: number; errors: string[] } => {
  const courseDir = join(root, "courses", (bundle.course as { course_id: string }).course_id);
  const produced = extractEvidence(approvedView(bundle), runId);
  const existing = new Set((bundle.evidence as any[]).map((e) => e.evidence_id as string));
  const refreshed = produced.filter((e) => existing.has(e.evidence_id as string)).length;
  if (!produced.length) return { produced, refreshed, errors: [] };

  if (list) {
    for (const item of produced) {
      const target = item.outcome_id ?? item.capability_id ?? item.concept_id;
      const level =
        item.demonstrated_level === null || item.demonstrated_level === undefined
          ? ""
          : ` level ${item.demonstrated_level}`;
      const again = existing.has(item.evidence_id as string) ? "  (refreshed)" : "";
      out(`  ${item.evidence_id}  ${item.student_id}  ${target}${level}  from ${item.source_id}${again}`);
    }
  }

  const issues = new IssueList();
  // A refreshed record replaces its old self, as `writeRecords` will: checked
  // beside it instead, every re-derivation is a duplicate id.
  const fresh = new Set(produced.map((e) => e.evidence_id as string));
  const kept = { ...bundle, evidence: (bundle.evidence as any[]).filter((e) => !fresh.has(e.evidence_id)) } as typeof bundle;
  issues.extend(validate(withRecords(kept, { evidence: produced }), { root }));
  if (issues.errors.length) return { produced: [], refreshed: 0, errors: issues.errors.map(describe) };
  if (!dryRun) {
    for (const path of workspace.store.write(basename(courseDir), { evidence: produced as never[] })) {
      out(`wrote ${relative(root, path)}`);
    }
  }
  return { produced, refreshed, errors: [] };
};

const HELP = `ainar — the AINAR course model CLI

  validate [COURSE]        referential checks, ${coverage().implemented} of ${coverage().total}
  stats [COURSE]           how much of the model is filled in
  context RUN [--date D]   the Course Context document
  syllabus RUN             the syllabus, as markdown
  alignment RUN            the constructive alignment report
  gradebook RUN [--assessment A] [--group G]
  pending RUN [--assessment A]
  grade-changes RUN [--assessment A] [--student S] [--all] [--json]
                           when and how each grade changed, oldest first
  grading RUN [--json]     the grading policy as an editable proposal: blocks,
                           every assessment's block and weight, lock, pending
                           proposals
  propose RUN COLLECTION ID --set FIELD=VALUE [--set-json FIELD=JSON] --why WHY
          [--prompted-by WHAT] [--by MODEL]
                           propose a change to an accepted record, kept beside
                           it until the professor accepts it in the pane
                           (POL-8). The record is unchanged. Refused on a draft
  propose list RUN [--json] | propose drop RUN COLLECTION ID RP-…
  grading propose RUN --file P.json [--note WHY] [--request WORDS] [--by WHO]
                           record a proposed policy for the professor to load in
                           the Gradebook's editor; checked like the editor's own
                           write, refused when locked or broken. Changes nothing
  grading discard RUN (ID | --all)
                           take a pending proposal back
  rubric ASSESSMENT
  student RUN STUDENT
  class-progress RUN [--group G]
  standing RUN [--student S] [--group G] [--json]
                           each student's class percentile per assessment, in
                           class (supervised) against at home (unsupervised),
                           and marks out of line with the same student's other
                           work on the same concepts
  my-course RUN [--student S] [--lang en|ru] [--json]
                           what each student is shown about their own course:
                           what is due, where their work stands, accepted marks
                           and the total so far. Pseudonyms only, sends nothing
  my-course send RUN [--confirm --plan CODE] [--connection NAME]
                           what would go to the students' site and what changed
                           since the last time; with --confirm, send it, if it
                           is still what plan CODE said. Replaces what is there
  my-course withdraw RUN [--confirm] [--connection NAME]
                           take the course off the students' site
  my-course assistant RUN [--daily N | --off] [--confirm] [--connection NAME]
                           whether students may ask the assistant on their
                           pages and how much it is used; with --confirm, turn
                           it on for N questions a day each, or off
  shared-answers RUN [--assessment A] [--json]
                           pairs whose recorded exam answers share far more
                           rare wording, or rare wrong choices, than the class;
                           and pairs that do so on more than one exam
  assessment setting RUN (A… | --type T) (supervised | unsupervised | --clear)
                           record whether the work was done under supervision;
                           with none recorded, type and delivery decide where
                           they can (an exam, homework) and a quiz stays unknown
  inbox RUN [--date D] [--group G]
  calibration RUN
  acceptance RUN           what became of each skill's drafts: taken as drafted,
                           edited, rejected or waiting (EVA-1)
  blueprint RUN
  drafts [RUN]             what is marked approval: draft, awaiting you
  impact ID [--run RUN]       what a material, topic or assessment is, and what changing it drags

  roster import FILE.csv [--run RUN] [--id-column C] [--name-column C]
                         [--email-column C] [--group-column C]
                         [--delimiter D] [--group G] [--keep-absent] [--dry-run]
  roster sync [--run RUN] [--group G] [--link CANVAS_ID=STUDENT-X ...]
              [--drop-absent] [--dry-run] [--connection NAME] [--unattended]
                                           the class list from each Canvas course
                                           the run names; adds who is new.
                                           --unattended (the harness's schedule,
                                           POL-12): adds only, holds close
                                           spellings, returns nobody dropped
  roster unadd RUN --student S[,S…]       take back students a sync added (no
                                           work yet); later syncs leave them out
  roster drop RUN --student S[,S…]        mark students dropped (a press)
  roster show [--run RUN] [--out PATH]     PRIVATE: names, to a terminal
  roster whois STUDENT-XXXXXX              PRIVATE: one identity
  roster github STUDENT-XXXXXX [--login NAME | --clear]
                                           PRIVATE: their GitHub account, for
                                           matching their homework forks
  roster groups [--run RUN]                the subgroups, and who is in them
  roster status                            where the identities live

  Scanned papers. The PDFs stay in --submissions-dir (default
  ~/.ainar/submissions, or AINAR_SUBMISSIONS_DIR), outside the workspace:

  scans identify RUN [--title T] [--date D] [--no-read] [--json]
                                           unfiled PDFs in RUN/_inbox, and the
                                           run's assessments ranked against T —
                                           else each file's uploaded name, else
                                           its printed cover title (vision model)
  scans file RUN FILE.pdf --assessment A   move an unfiled PDF under A
  scans status RUN --assessment A          what is in the inbox, placed, read
  scans plan RUN --assessment A [--per-file | --pages-per-student N]
                                           list _inbox/*.pdf, propose the split
  scans names RUN --assessment A [--effort E] [--force] [--model M]
              [--concurrency N] [--dry-run]
                                           read who wrote each paper off its
                                           cover into the plan (vision model)
  scans apply RUN --assessment A [--replace] [--dry-run]
                                           split, match to the roster, record
  scans read RUN --assessment A [--effort off|low|high|max] [--student S]
             [--force] [--all-pages] [--model M] [--concurrency N] [--dry-run]
                                           fill unread transcripts with a vision
                                           model (DeepSeek, effort low) — with
                                           names, the scans steps that leave
                                           the machine
  scans record RUN --assessment A [--dry-run]
                                           complete transcripts -> item responses
  scans answers RUN --assessment A [--item ITEM] [--json]
                                           every recorded answer per question,
                                           identical ones grouped and counted

  Oral defence of a homework fork. The clone stays in --submissions-dir; the
  questions are drafts in output/RUN/defence/A/S.yaml:

  defence prepare RUN --assessment A --student S [--refresh]
                                           clone the handed-in link, pinned to
                                           the last commit before the hand-in
  defence code RUN --assessment A --student S
                                           the brief, the rubric and the code,
                                           lines numbered — what to draft from
  defence questions RUN --assessment A --student S --from FILE.json [--append | --force]
                                           check drafted questions and write them;
                                           --append adds a follow-up
  defence session RUN --assessment A --student S [--json]
                                           PRIVATE: the questions with what was
                                           said, timestamped, low confidence marked
  defence replay RUN --assessment A --student S [--json]
                                           PRIVATE: the whole exchange in order —
                                           consent, why each question came, the
                                           professor's overrides, what was said
  defence evidence RUN --assessment A --student S
                                           PRIVATE: the rubric and the student's
                                           own words by criterion, citable
  defence grade RUN --assessment A --student S --from FILE.json [--by MODEL]
                [--workflow-version V]     check a proposed grade and write it
                                           as suggested evaluations; --by and
                                           --workflow-version go in provenance
  defence transcribe RUN --assessment A --student S [--question Q] [--all]
                     [--connection NAME]   transcribe recorded takes through the
                                           \`transcription\` connection
  defence fork RUN --assessment A --student S (--url URL | --in-person | --clear)
                                           a fork the student brought, not handed
                                           in through Canvas: the link a defence
                                           clones
  defence mark RUN --assessment A --student S --outcome defended|not_defended|clear
                                           the professor's word on whether the
                                           student defended it, on the submission
  defence mark RUN --assessment A --student S --criterion C[,C…]
                     --outcome confirmed|partly|not_confirmed|clear [--score N]
                                           the defence checked against the rubric:
                                           partly halves the written mark, not
                                           confirmed is 0, --score overrides;
                                           clear restores the written mark

  Grading a written exam, question by question (the pane's Grade view). The
  grouping of answers is groups.yaml beside the scans; marks go to the course:

  grade status RUN --assessment A [--json] the rubric, the groups, and how many
                                           answers per question are decided
  grade decide RUN --assessment A --decisions '[{"student":"STUDENT-…","item":"ITEM-…","score":2}, …]'
               [--via one|group|all|sample] [--by USER-…]
                                           the professor's marks: writes
                                           professor_decision, keeps the one it
                                           replaces in extensions.history
  grade spot-check RUN --assessment A [--skip]
                                           before Accept all: draw a few answers
                                           at random for the professor to mark
                                           with the suggestion hidden; --skip
                                           goes on without them, on record
  grade move RUN --assessment A --item ITEM --group N (--score S | --unscored)
                                           put a group of answers at a level
  grade move RUN --assessment A --item ITEM --student S (--to N | --ungroup)
                                           move one answer to another group
  grade choose RUN --assessment A --proposal ID [--item ITEM[,ITEM]] [--keep-marks] [--accept]
                                           take one of the proposed rubrics, for
                                           one question or all; a draft unless
                                           --accept; --keep-marks to revise one
                                           that already has marks
  grade accept-rubric RUN --assessment A   the rubric's approval: draft -> approved
  grade points-only RUN --assessment A     no written rubric: one criterion per
                                           question, worth its marks

  curve RUN --assessment A --anchor N [--exponent E] [--exclude S[,S]] [--note T] [--by USER-…]
                                           stretch the totals: raw t becomes
                                           max x (t / N) ^ E (E 1 = straight,
                                           0.5 = square root); --exclude passes
                                           students over; signed, in force
  curve RUN --assessment A --clear         take the curve off

  integrity open RUN --student S --assessment A[,A] [--note T] [--signal SIGNAL-…] [--by USER-…]
                                           open an academic-integrity case: the
                                           mark is held, off the curve, until
                                           it is decided; private, never sent
  integrity decide RUN --case INTEGRITY-… --state cleared|upheld|open
                   [--outcome no_penalty|adjusted|zero|voided] [--note T] [--by USER-…]
                                           clear it, uphold it (zero makes the
                                           mark 0, voided takes it out of the
                                           total and excuses it in Canvas), or
                                           reopen it
  integrity list RUN [--json]              every case of the run, and its effect

  Deciding, holding, curving or sending a grade (grade decide, defence mark
  --criterion, curve, integrity open|decide, lms push|send-reports --confirm,
  sync run --confirm, decisions adopt), accepting a rubric (grade
  accept-rubric), and publishing or sending to students (publish --confirm,
  homework publish --confirm, my-course send|withdraw|assistant --confirm, lms
  assignment-push --confirm, defence batch transcribe --confirm) runs only on the professor's word: a press in the
  pane or a Telegram card's tap — not a terminal, yours or an assistant's.
  Publishing and sending may also be ordered by name in a DSH chat, for that
  turn (src/policy.ts, src/word.ts).

  policy [--json]                          what the assistant may do alone and
                                           what waits on your word, and what
                                           holds each rule today

  decisions audit RUN [--json]             decided evaluations no decision-writing
                                           command noted on this machine
                                           (~/.ainar/decisions): a hand-written
                                           approval shows here
  decisions adopt RUN                      note what is decided now, once

  report exam RUN --assessment A [--student S[,S]] [--dir DIR] [--no-names]
                                           exam reports as PDFs, outside the
                                           repository (~/.ainar/reports): one
                                           per student — questions, answers,
                                           rubric, marks, the class's full
                                           marks — and class.pdf, a page each
  lms send-reports RUN --assessment A [--group G] [--student S[,S]] [--again] [--confirm]
                                           each student's report to Canvas, as a
                                           comment on their submission with the
                                           PDF attached; a plan until --confirm

  feedback evidence RUN --assessment A [--student S[,S]] [--limit N]
                                           what feedback to a student may rest
                                           on: decided marks, why, where in the
                                           work; up to 5 students at a time,
                                           fewer when their papers are long
  feedback draft RUN --assessment A --from FILE.json [--again]
                                           check the wording and write it as
                                           records marked approval: draft
  feedback show RUN --assessment A [--student S[,S]]
                                           read it as the student would; nothing
                                           here sends it

  import-paper RUN --assessment A --paper PAPER.md [--paper PAPER-B.md]
               [--key KEY.md] [--title T] [--type exam] [--dry-run]
                                           an exam that already exists: the
                                           paper as markdown, its items derived
  paper render ASSESSMENT [--format pdf|docx|both] [--answers under-question|separate-sheet]
               [--variant V] [--page a4|letter] [--pages N] [--out DIR] [--doc-id DOC-X] [--no-register]
                                           print the question paper from the
                                           record (no key), one per variant,
                                           registered as drafts; no browser, no
                                           LibreOffice, no subprocess — runs in
                                           the sandbox

  schema [ENTITY] [--json] [--out DIR]     what a record must look like
  new course COURSE_ID [--title T] [--credits N] [--department D]
  new run COURSE_ID TERM --start YYYY-MM-DD --end YYYY-MM-DD
  homework publish ASSESSMENT [--repo owner/name] [--private] [--confirm]
                                           plan it; --confirm creates and pushes
  homework forks RUN [--assessment A] [--activity] [--json]
                                           look up the starter's public forks, so
                                           a student's own fork can be chosen, not pasted;
                                           --activity also counts each fork's own commits

  Publishing. Each of these reads and prints a plan, and --confirm publishes.
  A record marked \`approval: draft\` is never published — the plan names it
  instead. Accepting one is changing that word in its file:

  publish page RUN [--out DIR] [--template T] [--structure S]
  publish telegram RUN --message TEXT | --message-file PATH [--chat-id C] [--edit]
  publish telegram RUN --delete MESSAGE_ID     take one of the bot's posts back
  publish homework ASSESSMENT --run RUN [--repo owner/name] [--private]
  publish canvas ASSESSMENT --run RUN [--group G] [--overwrite-drift]
  publish update RUN                       everywhere it has already gone
  …any of them with --rebuild             run a stale rendering's producer first

  A material edited in place is noticed: the record is brought back into line
  with the file and its version goes up, and a rendering whose source changed
  is held back rather than published as a picture of the old text. --rebuild
  runs the producer the course declares for it in materials.yaml and publishes
  what it makes. --edit corrects the last announcement in the channel instead
  of posting a second one. update revisits every destination this run has
  already been published to, and never a new one.

  impact DOC-ID says what one material is and what changing it would drag —
  the read to do before a small edit, and the one /revise starts with.
  migrate-layout [COURSE_ID…] [--dry-run]  move off versions/<TERM>/, once
  archive-run [--force] [--dry-run]        pack the finished term into archive/
  files status RUN [--connection NAME]     the run's private files: here, archived, held
  files push RUN [--connection NAME] [--dry-run]
                                           copy what the storage connection lacks;
                                           manifest in ~/.ainar/archive/RUN.json
  organize-materials [COURSE_ID…] [--dry-run]  one folder per material, records rewritten
  deck fit FILE.md [--verbose]            will each slide fit on the page
  deck check FILE.md | --document DOC     is the deck renderable: gate, plan, figures
  deck render FILE.md | --document DOC [--pdf] [--draft] [--out DIR]
      A recorded deck renders beside its markdown in courses/; anything else,
      and every --draft, to output/<deck>/. Pictures always go to output/.

  Enrollments hold pseudonyms only. Names, numbers and emails go to
  --roster-dir (default ~/.ainar/roster, or AINAR_ROSTER_DIR), which must
  stay outside the workspace and must never be committed.

  An import never deletes: a student the export no longer lists is marked
  \`status: dropped\`, and every count in the model reads only \`active\`.
  --group G restricts that to one subgroup, for a class whose exports arrive
  one subgroup at a time; --keep-absent turns the marking off entirely.
  \`roster sync\` is the same import with Canvas as the export. Each Canvas
  student is matched by a link an earlier sync kept, an id the roster holds,
  or their name (the scans matcher); a close spelling is listed to check, an
  ambiguous one is left out until --link settles it, and the rest are new.
  Known students keep the roster's names, and nobody is marked dropped unless
  --drop-absent says so. A student Canvas no longer lists is noted on their
  enrollment instead (\`lms: in_course: false\`, the day, a sentence), once; one
  who comes back is noted back with that day.

  --group narrows gradebook, class-progress and inbox to one subgroup, and
  the term plan to the meetings that subgroup attends — an activity with no
  group is the whole run's and stays in every subgroup's view. It may be
  repeated or given a comma-separated list, and a label this run does not
  have is refused rather than answered with an empty class.

  These derive records and write them into courses/. Each validates the merged
  bundle first and writes nothing if it fails, and each takes --dry-run:

  extract-evidence [RUN] [--dry-run]   evidence from approved decisions and scored items
  roll-up [RUN] [--dry-run]            capability states from that evidence

  These write files. Each says what it wrote and where:

  score-items RUN [--partial] [--rescore] [--dry-run]
  export [COURSE] [--out DIR]              canonical JSON, default dist/
  sql [COURSE] [--out DIR] [--prune]       an idempotent PostgreSQL import
  sql --ddl [--out FILE]                   the schema the import expects

  The same SQL, sent to the database named by DATABASE_URL:

  db status                                reachable, schema, courses vs workspace
  db init                                  create the database, apply the schema
  db push [COURSE]                         import each course, one transaction each

  Two HTML surfaces, and deliberately opposite ones. dashboard draws marks by
  pseudonym and is the professor's; page draws the plan and is the only output
  here written to be hosted where students can read it.

  dashboard RUN [--json] [--out PATH] [--template T]
  page RUN [--date D] [--out DIR] [--template T] [--structure S]
                             also writes study.md: the same plan and materials
                             as text, for a student's own AI assistant

  materials build RUN [--only ID] [--no-pdf] [--dry-run] [--materials DIR]
  materials import RUN FILE.pptx --as DOC-ID [--module M] [--title T] [--dry-run]

  Producing a material and registering it, as one act. The producers a course
  declares in its materials.yaml are run, what they make is converted and
  described, and the Document records are written into the course, validated
  against the schema first and marked \`approval: draft\`. The files stay where
  the producer wrote them. Rebuilding an accepted material keeps it accepted.

  --template is appearance only: a style sheet, refused if it carries markup or
  fetches anything, and refused outright if it declares a different surface.
  --structure is the section layout for page, on the same terms.

  Every road to a service outside the run, in one vocabulary (syncs: in the
  run's version.yaml; links in ~/.ainar/links/). plan never writes; anything
  that changes Canvas, a sheet or a channel needs --confirm:

  sync list RUN                          every sync, written or implied by older settings
  sync show RUN SYNC                     one sync, and how many links it remembers
  sync plan RUN SYNC [flags]             what would change
  sync run RUN SYNC [--confirm]          do it; other flags go to the command it runs
  sync review RUN [SYNC]                 unsure matches waiting for you
  sync confirm RUN SYNC (--line N | --name X | --all) [--to "Name in class list"]
  sync link RUN SYNC "Name as written=Name in class list" [--unlink]
  sync migrate RUN [--dry-run]           write the implied syncs out as syncs:

  The gradebook targets. plan and diff are read-only; push to a -csv target
  writes a file somebody still has to upload, and the two -api targets reach a
  live gradebook, need --confirm, and are not for an agent to run:

  lms plan RUN --assessment A [--target T] [--from export.csv] [--json]
  lms diff RUN --assessment A [--target T] [--from export.csv]
  lms push RUN --assessment A --target canvas-csv --from export.csv --out FILE
  lms push RUN --assessment A --target sheet-csv --out FILE [--with-names]
  lms push RUN --assessment A --target canvas-api --confirm [--comments]
  lms push RUN [--assessment A | --summary | --all] --target sheets-api --confirm
  lms import-submissions RUN --assessment A [--target T] [--out FILE] [--dry-run]

  lms assignment-plan RUN --assessment A [--group G]        what Canvas would get
  lms assignment-push RUN --assessment A [--group G] --confirm [--overwrite-drift]
  lms assignments RUN [--assessment A] [--group G] [--json]
                         each Canvas course's assignments, what each is linked
                         to, and the likeliest match for A; reads only
  lms link RUN --assessment A [--group G] --canvas-assignment ID
                         record that Canvas assignment ID is A in that
                         subgroup's course; changes nothing in Canvas
  lms groups RUN [--group G] [--json] [--accept | --link COMPONENT=ID ...]
                         each course's assignment groups beside the run's
                         grading_scheme components, and the suggested pairing;
                         --accept / --link record it on the run. An assignment
                         push then puts each assessment in its component's group

  The assignment pair moves the DEFINITION — title, points, dates, what may be
  handed in, and the brief as the description — not the marks. It fans out to
  every Canvas course the run names, because one definition serves every
  subgroup; --group narrows it to one. A field a person edited in Canvas is
  reported and left alone unless --overwrite-drift says otherwise.

  --target is canvas-csv (default), canvas-api, sheet-csv or sheets-api.
  --connection NAME picks a host from the connections registry; without it the
  registry's default for that type is used, then lms.toml. --canvas-url still
  overrides everything, for one invocation.
  --group G is required when the run has a Canvas course per subgroup
  (extensions.lms.canvas_courses). One push reaches one Canvas course, so it
  is run once per subgroup and carries only that subgroup's students.
  --by is sis-id (default), login or email — how a target's rows match ours.
  --allow-partial exports a partly graded assessment. --overwrite-drift
  replaces a value somebody edited in the target; without it, a drifted cell is
  reported and left alone.

  Names, numbers and emails come from the private roster at the moment of
  export and are never written back. A file naming students may not land
  inside the workspace, and the command refuses a path that would.

  Every outbound connection, in one registry. A connection is a host, the
  non-secret ids that pin down a course or a channel, and the NAME of the
  variable holding the credential — never the credential itself:

  connections list [--json]                what is configured, and what is broken
  connections show NAME                    one connection, in full
  connections doctor [NAME] [--json]       ask each provider whether it agrees
  connections add NAME --type T [--base-url URL] [--course-id N] [--chat-id C]
                       [--forum-id F] [--key-file P] [--token-env VAR]
                       [--provider openai|elevenlabs] [--model M]
                       [--price-per-minute USD]   (transcription)
                       [--credential oauth] [--account EMAIL]   (sheets, Connect Google)
                       [--default] [--dry-run]
  connections remove NAME [--dry-run]      take one out; its credential is left alone
  connections migrate [--dry-run]          build it from what is already here
  connections path                         where the registry lives

  add writes one connection and refuses anything that could not be used. There
  is no --token: the registry holds the NAME of the variable, never a value.
  An update keeps every field this call does not mention.

  migrate reads lms.toml, the prof-publish profiles and the AINAR_* hosts that
  are set. It only ever adds: an existing connection is never edited and no
  legacy file is touched. A literal token found in one is reported and NOT
  copied — it should be revoked, not relocated.

  --connections FILE       the registry (default: ~/.ainar/connections.json)

  --root DIR               the workspace (default: the current directory)
  --roster-dir DIR         where identities live (default: ~/.ainar/roster)`;

/**
 * A path under the workspace shown relative to it, and anything else shown in
 * full. `Path.is_relative_to` in `cmd_export`, which is how `--out ../elsewhere`
 * prints an absolute path rather than a wall of `..`.
 */
const within = (base: string, path: string): string => {
  const rel = relative(base, path);
  return rel && !rel.startsWith("..") ? rel : path;
};

/** `_emit` in `ainar/commands/common.py`: to `--out` if there is one, else stdout. */
const emit = (text: string): void => {
  const target = flag("out");
  if (!target) {
    out(text);
    return;
  }
  const path = resolve(target);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { encoding: "utf-8" });
  out(`wrote ${within(root, path)}`);
};

const today = (): string => new Date().toISOString().slice(0, 10);

const onDate = (courseVersionId: string): string => {
  const given = flag("date");
  if (given) return given;
  const run = runById(forRun(courseVersionId)).get(courseVersionId) as any;
  const now = today();
  return now < run.start_date ? run.start_date : now > run.end_date ? run.end_date : now;
};

/**
 * `--group`, checked against the run before anything is filtered by it.
 *
 * A subgroup nobody is in is almost always a typo, and the shape of the
 * mistake is an empty class rather than an error — every count reads zero and
 * nothing says why. `requireGroups` turns it into a refusal that names the
 * groups the run does have.
 */
const runGroups = (courseVersionId: string): string[] =>
  requireGroups(forRun(courseVersionId), courseVersionId, flagList("group"));

/**
 * The enrollments already written for a term, exactly as the file holds them.
 *
 * Read from the file rather than from the loaded bundle deliberately. The
 * bundle has been through the schema, which fills in every default the author
 * did not write; this list is about to be written straight back out, so
 * sourcing it from the bundle would reformat every row on the first re-import
 * and bury the two or three that actually changed.
 *
 * A file that exists but is not shaped like an enrollments file is a refusal,
 * not an empty list — silently treating it as empty would overwrite it.
 */
const readEnrollments = (path: string): Enrollment[] => {
  if (!existsSync(path)) return [];
  const parsed = parse(readFileSync(path, "utf-8")) as { enrollments?: unknown } | null;
  const entries = parsed?.enrollments ?? null;
  if (entries === null) return [];
  if (!Array.isArray(entries)) {
    throw new Error(`${path} holds no \`enrollments:\` list; refusing to overwrite it`);
  }
  return entries as Enrollment[];
};

/**
 * Write the students' page, and say what went on it.
 *
 * Ported from `cmd_page` in `ainar/commands/page.py`. The public surface, and
 * deliberately the opposite of `dashboard`: it draws the plan, and it is the
 * only output here written to be hosted where students can read it.
 *
 * A function rather than a case body because `publish page` performs the same
 * build after promoting the materials it needs, and a second copy of it would
 * be a second answer to "what may a student be shown".
 */
const buildCoursePage = (runId: string): { lines: string[]; published: string[] } => {
  const lines: string[] = [];
  const say = (line: string): void => void lines.push(line);
  const bundle = forRun(runId);
  // A rendering whose source has changed is a picture of the old text, and the
  // page is where that would reach a student. Held back with the reason rather
  // than published as though it matched — `freshness.ts` says why it is not
  // rebuilt here instead.
  const holdBack = heldBackForStaleness(freshness(bundle, runId, root));
  const on = onDate(runId);
  // The outline is drawn from what the professor has accepted: a drafted
  // meeting or assessment is not on the students' plan until it is approved.
  // The materials below read the whole bundle, so that a drafted one is named
  // as held back rather than silently absent.
  const payload = outlinePayload(approvedView(bundle), runId, on, {
    groups: runGroups(runId),
  }) as Record<string, any>;

  // Before anything is written: a template that cannot be read, or that is a
  // dashboard's, should stop the command rather than half a site.
  const [style, template] = loadStyle(flag("template"), "course-page", root);
  const [markupTemplate, structureName] = loadStructure(flag("structure"), "course-page", root);

  const { published, heldBack, tally } = publishable(bundle, runId, root, holdBack);
  const scanned = scanOrRefuse(published, bundle);
  const materials = scanned.safe;
  const withheld = [...heldBack, ...scanned.heldBack];
  linkMaterials(payload, materials);

  const site = resolve(flag("out") ?? join(root, "dist", "pages", runId));
  copyMaterials(site, materials);

  const title = `${(bundle.course as any).course_id} — ${(bundle.course as any).title}`;
  const document = renderPage(payload, title, style, markupTemplate || undefined);
  const { markup, problems } = prerender(document, "course_outline");
  if (problems.length) {
    // Python fell back to shipping the payload and the view for the browser to
    // run. There is no such fallback here: the prerenderer runs in this very
    // process, so a failure is the view failing, and a page nobody can read is
    // worse than no page.
    throw new Error(
      `the course outline view did not render, so there is no page to write:\n  ` +
        problems.join("\n  "),
    );
  }

  const index = join(site, "index.html");
  writeFileSync(index, renderStatic(markup, payload, title, style, STUDY), { encoding: "utf-8" });

  // The same plan and the same cleared materials, as text for a student's own
  // assistant. `study.ts` is given nothing the page was not.
  const { texts: asText, named } = studyMaterials(payload, materials);
  const study = studyFile(
    payload,
    asText.map((material) => ({ ...material, text: readFileSync(material.source, "utf-8") })),
    named,
  );
  writeFileSync(join(site, STUDY), study, { encoding: "utf-8" });

  say(`wrote ${within(root, index)}`);
  say("  static HTML, no script");
  say(`wrote ${within(root, join(site, STUDY))}`);
  say(`  for a student's own AI assistant: the plan and the text of ${asText.length} material(s), ${Math.ceil(study.length / 1000)}k characters`);
  if (template) {
    say(`  styled with the ${template} template — appearance only, nothing added`);
  }
  if (structureName) {
    say(`  arranged by the ${structureName} structure — the same view, same payload`);
  }
  say(`  the week marked 'this week' is the one containing ${on}`);
  for (const material of materials) {
    say(`  published ${href(material)} — ${material.title}`);
  }
  for (const reason of withheld) say(`  held back ${reason}`);
  for (const [reason, count] of Object.entries(tally)) {
    if (count) say(`  ${count} document(s) not published: ${reason}`);
  }
  if (scanned.unchecked.length) {
    say(`  the answer-key scan could not cover ${scanned.unchecked.length} recorded answer(s):`);
    for (const entry of scanned.unchecked) say(`    ${entry}`);
  }
  say("Student-safe: the outline carries no enrollment, submission or score.");
  // The identifiers as well as the prose: `publish` writes what went out into
  // the ledger, and "what went out" is exactly this list rather than a second
  // guess at it.
  return { lines, published: materials.map((material) => material.documentId) };
};

/**
 * Which producer rebuilds each stale rendering, and what to say when none does.
 *
 * The join nothing could make before: `freshness` knows `DOC-4499` is a
 * picture of old text, `materials.yaml` is keyed by producer id, and the
 * professor was left to work out which of their seven build scripts made that
 * PDF. Both halves are now read together, so the plan either names the command
 * or says plainly why there is not one.
 */
const rebuildable = (
  found: ReturnType<typeof freshness>,
  courseId: string,
): { stale: string; producer: string | null; documentId: string }[] => {
  const producers = readProducers(
    flag("materials") ?? join(root, "courses", courseId, "materials"),
  );
  return found.stale.map((entry) => ({
    stale: entry.storageKey,
    documentId: entry.documentId,
    producer: producers ? (producerFor(producers, entry.documentId)?.id ?? null) : null,
  }));
};

/** The plan's advice about stale renderings, in the professor's own commands. */
const rebuildPlan = (found: ReturnType<typeof freshness>, courseId: string): string[] => {
  if (!found.stale.length) return [];
  const entries = rebuildable(found, courseId);
  const named = entries.filter((entry) => entry.producer !== null);
  const lines: string[] = [];
  if (named.length) {
    lines.push(
      `--confirm --rebuild would run ${named.map((entry) => entry.producer).join(", ")} first, ` +
        "and publish what they make",
    );
  }
  for (const entry of entries) {
    if (entry.producer !== null) continue;
    lines.push(
      `${entry.documentId} has no producer in materials.yaml, so nothing here can rebuild it — ` +
        "rebuild it however it was made, then publish again",
    );
  }
  return lines;
};

/** Every value of a flag given more than once: `--column A=X --column B=Y`. */
const flagAll = (name: string): string[] =>
  args.flatMap((value, index) => (value === `--${name}` && index + 1 < args.length ? [args[index + 1]!] : []));

/** `KEY=VALUE`, split on the first `=` — a sheet header may hold one. */
const pairOf = (text: string, what: string): [string, string] => {
  const at = text.lastIndexOf("=");
  if (at <= 0 || at === text.length - 1) throw new Error(`--${what} takes KEY=VALUE, got '${text}'`);
  return [text.slice(0, at).trim(), text.slice(at + 1).trim()];
};

/**
 * The professor's hand-kept grade sheet: say what it is (`sheet`), or bring it
 * in again (`sync`). The rules are in `src/grade-sheet.ts`; this reads the
 * sheet, matches, writes, and reports. Names are printed here — to the
 * terminal, like `roster whois` — and never written into `courses/`.
 */
const gradeSheet = async (step: string, runId: string | undefined): Promise<void> => {
  if (!runId) throw new Error(`usage: homework ${step} RUN …`);
  const bundle = forRun(runId);
  const run = runById(bundle).get(runId) as any;

  if (step === "sheet") {
    const config: SheetConfig = loadSheetConfig(runId) ?? {
      run: runId,
      url: null,
      tab: null,
      name_column: "Name",
      flag_column: null,
      columns: {},
      marks: defaultMarks(),
      students: {},
    };
    if (flag("url")) config.url = flag("url")!;
    if (flag("tab")) config.tab = flag("tab")!;
    if (flag("name-column")) config.name_column = flag("name-column")!;
    if (flag("flag-column")) config.flag_column = flag("flag-column")!;
    if (flag("github-column")) config.github_column = flag("github-column")!;
    for (const text of flagAll("column")) {
      const [header, assessmentId] = pairOf(text, "column");
      config.columns[header] = assessmentId;
    }
    for (const text of flagAll("mark")) {
      const [word, value] = pairOf(text, "mark");
      const [factor, status] = value.split(":");
      const number = Number(factor);
      if (!Number.isFinite(number) || number < 0 || number > 1) throw new Error(`--mark ${word}: ${factor} is not a factor 0–1`);
      config.marks[word.toUpperCase()] = {
        factor: number,
        status: status === "late" ? "late" : "submitted",
        label: config.marks[word.toUpperCase()]?.label ?? (status === "late" ? "late" : "handed in"),
      };
    }
    for (const text of flagAll("student")) {
      const [name, studentId] = pairOf(text, "student");
      config.students[name] = studentId;
    }
    const changed = ["url", "tab", "name-column", "flag-column", "github-column", "column", "mark", "student"].some((name) => flag(name) !== undefined);
    if (changed) out(`saved ${saveSheetConfig(config)}`);
    else out(`settings ${configPath(runId)}${loadSheetConfig(runId) ? "" : " (none yet)"}`);
    out(`  sheet    ${config.url ?? "—"}${config.tab ? `  tab ${config.tab}` : ""}`);
    out(`  names    "${config.name_column}"${config.flag_column ? `   flag "${config.flag_column}" (kept in the roster)` : ""}`);
    if (config.github_column) out(`  github   "${config.github_column}" (kept in the roster)`);
    for (const [header, assessmentId] of Object.entries(config.columns)) out(`  column   "${header}" → ${assessmentId}`);
    for (const [word, mark] of Object.entries(config.marks)) {
      out(`  mark     ${word} = ×${mark.factor} of each criterion, ${mark.status} (${mark.label})`);
    }
    for (const [name, studentId] of Object.entries(config.students)) out(`  pinned   "${name}" → ${studentId}`);
    return;
  }

  // The sheet is one sync among the run's: written as `syncs:`, or implied by
  // the settings this command keeps. Either way the shared runner reads it,
  // matches through the links, and holds what it is unsure of.
  const sheetSync = syncsOf(bundle, runId).find((entry) => entry.service === "sheets" && entry.stream === "marks");
  if (!sheetSync) {
    throw new Error(`no grade sheet set up for ${runId} — \`homework sheet ${runId} --url URL --column 'H=ASSESSMENT-ID'\` first`);
  }
  if (flag("connection")) sheetSync.connection = flag("connection")!;
  await runMarksSync({
    bundle,
    runId,
    root,
    store: workspace.store,
    sync: sheetSync,
    rosterDirectory: rosterDir(flag("roster-dir")),
    from: flag("from") ?? null,
    dryRun: args.includes("--dry-run"),
    json: args.includes("--json"),
    codes: args.includes("--codes"),
    out,
  });
};

/**
 * Plan or perform a homework starter repository, and return an exit code.
 *
 * A function for `buildCoursePage`'s reason: `publish homework` promotes the
 * brief first and then does exactly this, and the refusals here — a repository
 * nobody named, an answer key inside the folder — are the ones that must still
 * hold when the caller is a button.
 */
interface HomeworkOutcome {
  /** Non-zero when it refused; the caller exits with it. */
  code: number;
  /** `owner/name`, once GitHub has been asked. */
  repo: string | null;
  /** The repository's URL, when a push returned one. */
  url: string | null;
}

const publishHomework = async (
  assessmentId: string,
  confirm: boolean,
  say: (line: string) => void,
): Promise<HomeworkOutcome> => {
  const asked = flag("course-version") ?? flag("run");
  const bundle = asked ? forRun(asked) : onlyCourse();
  const resolvedRun = asked ?? soleRun(bundle);
  const assessment = (bundle.assessments as any[]).find(
    (entry) => entry.assessment_id === assessmentId,
  );
  if (!assessment) throw new Error(`no assessment ${assessmentId} in this workspace`);

  const forced = flag("auth");
  if (forced && forced !== "gh" && forced !== "token") {
    throw new Error("--auth takes gh or token");
  }
  const registry = loadRegistry(flag("connections"));
  const auth = resolveAuth({
    connection: findConnection(registry, { name: flag("connection"), type: "github" }),
    force: (forced as AuthMode | null) ?? null,
  });
  if (!auth.github) {
    console.error(auth.refusal ?? "No way to reach GitHub.");
    return { code: 1, repo: null, url: null };
  }
  for (const note of auth.notes) say(`note: ${note}`);

  // The whole run's items, not the assessment's own. `safety.ts` says a wider
  // set only makes the scan stricter, and a starter repository that quotes
  // another assessment's answer is no less published for it.
  const items = (bundle.items as any[]).filter(
    (item) => item.course_version_id === resolvedRun || item.course_version_id === undefined,
  );
  const shared = {
    root,
    assessment,
    items,
    github: auth.github,
    repo: flag("repo"),
    // Public is the default because a repository students cannot see cannot be
    // forked. `--private` is the way back, for work being staged before a
    // cohort is told about it.
    visibility: (args.includes("--private") ? "private" : "public") as "private" | "public",
  };

  if (!confirm) {
    const plan = await planPublish(shared);
    say(`Publishing ${assessmentId} would do this, and has done nothing:`);
    for (const line of describePlan(plan)) say(`  ${line}`);
    // Non-zero on a refusal, the way `validate` is: a caller that offers a
    // "publish now" button off the back of this must not offer it for a plan
    // that cannot run, and "did it refuse" is not something a reader of the
    // text should have to work out by looking for a word in it.
    if (plan.refusals.length) return { code: 1, repo: plan.repo ?? null, url: null };
    say("\nRun it again with --confirm to publish.");
    return { code: 0, repo: plan.repo ?? null, url: null };
  }

  const result = await publish({ ...shared, message: flag("message") });
  if (result.plan.refusals.length) {
    for (const line of describePlan(result.plan)) console.error(`  ${line}`);
    return { code: 1, repo: result.plan.repo ?? null, url: null };
  }
  for (const line of result.output) say(line);
  if (result.created) say(`\nCreated ${result.plan.repo}, ${result.plan.visibility}.`);
  if (result.url) say(result.url);
  if (result.created) {
    // Not a GitHub template, and nothing here suggests making it one: students
    // fork it, keep the fork public, and hand in the fork's link.
    say(
      "\nStudents fork it and keep their fork public; it is not a template, and " +
        "they should not make a private copy.",
    );
    if (result.plan.visibility === "private") {
      say(
        "It is private, so nobody can fork it yet. Making it public is yours:\n" +
          `  gh repo edit ${result.plan.repo} --visibility public --accept-visibility-change-consequences`,
      );
    }
  }
  say(
    `\nRecord it on the assessment, if it is not there yet:\n` +
      `  extensions.github.template_repo: ${result.plan.repo}`,
  );
  return { code: 0, repo: result.plan.repo ?? null, url: result.url ?? null };
};

// GRD-3, POL-3: a grade decided, held, curved or sent, a rubric accepted,
// and anything published or sent to students is the professor's word —
// pressed in the pane (POL-2, POL-16), or, for what the policy lets chat
// order, asked for in chat by name (POL-5, src/word.ts). Which commands:
// src/policy.ts.
const deciding = decidesOrSends(args);
let asker = deciding ? whoIsAsking(args) : null;
if (deciding && !asker!.via) {
  const action = actionForArgv(args)!;
  if (action.chat) {
    const granted = grantFor(args, process.env, root);
    if (granted.via === "grant") {
      if (mayRun(action, "grant").ok) asker = { via: "grant", grantedBy: granted.grant.message };
    } else asker = { via: null, why: `${asker!.why}, and ${granted.why}` };
  }
}
if (deciding && asker!.via) {
  const used = { event: "used", via: asker!.via, command: deciding, argv: args, message: asker!.grantedBy ?? null };
  noteWord(used);
  // Under DSH's sandbox the line above is lost; the harness notes this one.
  if (asker!.via === "grant") console.error(wordUsedLine(used));
}
if (deciding && refusal(deciding, asker!, actionForArgv(args))) {
  console.error(refusal(deciding, asker!, actionForArgv(args)));
  // TGC-4: the harness reads this and offers the command to the professor.
  // A payload on stdin cannot travel on a card; it says so instead.
  if (args.includes("-")) console.error("No card: this command reads stdin. Pass the payload inline to have it confirmed from Telegram.");
  else console.error(wordRequestLine(args));
  process.exit(3);
}

try {
  switch (command) {
    case "help":
    case "--help":
    case "-h":
      out(HELP);
      break;

    case "validate": {
      let errors = 0;
      let warnings = 0;
      for (const courseDir of discoverCourses(root)) {
        const courseId = courseDir.split(/[\\/]/).pop()!;
        if (rest[0] && rest[0] !== courseId) continue;
        const issues = validateLoaded(loadCourse(courseDir, root), { root });
        errors += issues.errors.length;
        warnings += issues.warnings.length;
        console.log(`  ${courseId}: ${issues.errors.length} error(s), ${issues.warnings.length} warning(s)`);
        for (const issue of issues.items) console.log(`    ${describe(issue)}`);
      }
      console.log(`\n${errors} error(s), ${warnings} warning(s)`);
      console.log(coverage().note);
      process.exit(errors ? 1 : 0);
    }

    case "stats": {
      for (const courseDir of discoverCourses(root)) {
        const courseId = courseDir.split(/[\\/]/).pop()!;
        if (rest[0] && rest[0] !== courseId) continue;
        const { bundle } = loadCourse(courseDir, root);
        if (!bundle) continue;
        console.log(`${courseId} — ${(bundle.course as any).title}`);
        for (const [name, list] of Object.entries(bundle)) {
          if (Array.isArray(list) && list.length) {
            console.log(`  ${name.padEnd(18)} ${list.length}`);
          }
        }
        console.log();
      }
      break;
    }

    case "context":
      out(courseContext(forRun(rest[0]!), rest[0]!, onDate(rest[0]!)));
      break;
    case "syllabus":
      out(syllabusMarkdown(forRun(rest[0]!), rest[0]!));
      break;
    case "alignment":
      out(alignmentMarkdown(forRun(rest[0]!), rest[0]!));
      break;
    case "gradebook":
      out(
        gradebookPayload(forRun(rest[0]!), rest[0]!, {
          assessmentId: flag("assessment") ?? null,
          groups: runGroups(rest[0]!),
        }),
      );
      break;
    case "grade-changes": {
      // Read back out of each evaluation's history (src/grade-changes.ts).
      // Codes, not names: this prints to wherever the output goes.
      if (!rest[0]) {
        console.error("usage: grade-changes RUN [--assessment A] [--student S] [--all] [--json]");
        process.exit(2);
      }
      const every = gradeChanges(forRun(rest[0]), rest[0], { assessment: flag("assessment"), student: flag("student") });
      const changes = args.includes("--all") ? every : realChanges(every);
      if (args.includes("--json")) {
        out(changes);
        break;
      }
      if (!changes.length) {
        out("no decided grades to show");
        break;
      }
      const shown = (value: number | null) => (value === null ? "—" : String(Math.round(value * 100) / 100));
      for (const change of changes) {
        out(
          `${(change.at ?? "(undated)").slice(0, 16).replace("T", " ")}  ${change.student_id}  ${change.assessment_id}  ` +
            `${change.criterion_id}  ${shown(change.from)} → ${shown(change.to)}${change.maximum != null ? ` of ${shown(change.maximum)}` : ""}  ` +
            `${change.how}${change.defence ? ` (${change.defence.replace("_", " ")})` : ""}${change.by ? `  ${change.by}` : ""}`,
        );
      }
      out(`
${changes.length} change(s)${args.includes("--all") ? "" : "; --all also lists decisions that kept the same score"}`);
      break;
    }
    case "propose": {
      // A change proposed beside an accepted record (POL-8, src/record-proposals.ts).
      // Never the change itself: the professor accepts it with a press in the pane.
      const usage =
        "usage: propose RUN COLLECTION ID --set FIELD=VALUE [--set …] [--set-json FIELD=JSON] --why WHY [--prompted-by WHAT] [--by MODEL]\n" +
        "       propose list RUN [--json] | propose drop RUN COLLECTION ID RP-…\n" +
        `       COLLECTION is one of: ${PROPOSABLE.join(", ")}`;
      const sub = rest[0] === "list" || rest[0] === "drop" ? rest[0] : null;
      const runId = sub ? rest[1] : rest[0];
      if (!runId) {
        console.error(usage);
        process.exit(2);
      }
      const bundle = forRun(runId);
      if (sub === "list") {
        const lines = proposalsIn(bundle);
        if (args.includes("--json")) {
          out(JSON.stringify(lines, null, 2));
          break;
        }
        if (!lines.length) out("no proposals");
        for (const line of lines) {
          out(`${line.proposal.id}  ${line.collection} ${line.record}${line.title ? ` «${line.title}»` : ""}${line.stale.length ? `  STALE: ${line.stale.join(", ")} changed since` : ""}`);
          for (const change of line.proposal.changes) out(`    ${change.field}: ${JSON.stringify(change.from)} → ${JSON.stringify(change.to)}`);
          out(`    why: ${line.proposal.why}`);
        }
        break;
      }
      const [collection, id] = sub ? rest.slice(2) : rest.slice(1);
      if (!collection || !id) {
        console.error(usage);
        process.exit(2);
      }
      try {
        if (sub === "drop") {
          const proposal = rest[4];
          if (!proposal) {
            console.error(usage);
            process.exit(2);
          }
          const { written } = dropRecordProposal({ root, bundle, collection, id, proposal, store: workspace.store });
          out(`dropped ${proposal} from ${id}`);
          for (const path of written) out(`wrote ${relative(root, path)}`);
          break;
        }
        // FIELD=VALUE split on the first `=`: a question's text may hold one.
        const split = (pair: string, what: string): [string, string] => {
          const at = pair.indexOf("=");
          if (at <= 0) throw new Error(`${what} takes FIELD=VALUE, got '${pair}'`);
          return [pair.slice(0, at).trim(), pair.slice(at + 1)];
        };
        const set: Record<string, unknown> = {};
        for (const pair of flagAll("set")) {
          const [field, value] = split(pair, "--set");
          set[field] = value.trim() === "" ? null : value;
        }
        for (const pair of flagAll("set-json")) {
          const [field, text] = split(pair, "--set-json");
          try {
            set[field] = JSON.parse(text);
          } catch {
            throw new Error(`--set-json ${field}: not JSON`);
          }
        }
        if (!Object.keys(set).length) throw new Error("name at least one field: --set FIELD=VALUE");
        const { proposal, written } = proposeChange({
          root,
          bundle,
          collection,
          id,
          set,
          why: flag("why") ?? "",
          prompted_by: flag("prompted-by") ?? null,
          by: flag("by") ?? null,
          store: workspace.store,
        });
        out(`proposal ${proposal.id} recorded on ${id}`);
        for (const change of proposal.changes) out(`  ${change.field}: ${JSON.stringify(change.from)} → ${JSON.stringify(change.to)}`);
        for (const path of written) out(`wrote ${relative(root, path)}`);
        out(`${id} itself is unchanged; the professor accepts or rejects the proposal in the pane (Today · Proposed).`);
      } catch (error) {
        console.error(`not recorded: ${String((error as Error).message)}`);
        process.exit(1);
      }
      break;
    }
    case "grading": {
      // The policy and the assistant's proposals for it (src/grading-proposals.ts).
      // A proposal is never the change: the professor applies it in the pane.
      const sub = ["propose", "discard", "missing-work"].includes(rest[0] ?? "") ? rest[0]! : null;
      const runId = sub ? rest[1] : rest[0];
      if (!runId) {
        console.error(
          "usage: grading RUN [--json] | grading propose RUN --file P.json [--note WHY] [--request WORDS] | grading discard RUN (ID | --all)\n" +
            "       grading missing-work RUN (blank | zero | --clear) [--assessment A] [--note WHY] [--by USER-…]",
        );
        process.exit(2);
      }
      const bundle = forRun(runId);
      if (sub === "missing-work") {
        // What work not handed in gets once it is due (src/missing-work.ts).
        // The professor's rule: typed, or said to the session in their words.
        const clear = args.includes("--clear");
        const rule = clear ? null : rest[2];
        if (!clear && rule !== "blank" && rule !== "zero") {
          console.error("usage: grading missing-work RUN (blank | zero | --clear) [--assessment A] [--note WHY] [--by USER-…]");
          process.exit(2);
        }
        const run = runById(bundle).get(runId) as { timezone?: string; instructors?: string[] };
        const assessmentId = flag("assessment") ?? null;
        try {
          const written = setMissingWork({
            root,
            store: workspace.store,
            bundle,
            runId,
            assessmentId,
            rule: (rule ?? null) as "blank" | "zero" | null,
            at: decidedAt(run?.timezone),
            by: flag("by") ?? run?.instructors?.[0] ?? null,
            note: flag("note") ?? null,
          });
          for (const path of written) out(`wrote ${relative(root, path)}`);
          const what = assessmentId ?? runId;
          out(
            !written.length
              ? `${what}: already ${rule ?? (assessmentId ? "on the run's rule" : "blank")}`
              : rule === null && assessmentId
                ? `${assessmentId}: back on the run's rule`
                : `${what}: work not handed in is ${rule ?? "blank"} once due`,
          );
        } catch (error) {
          console.error(`not written: ${String((error as Error).message)}`);
          process.exit(1);
        }
        break;
      }
      if (sub === "propose") {
        const file = flag("file");
        if (!file) {
          console.error("grading propose needs --file P.json: {components: [...], points, assignments: {ASSESSMENT: {component, weight}}}");
          process.exit(2);
        }
        let raw: unknown;
        try {
          raw = JSON.parse(readFileSync(file, "utf-8"));
        } catch (error) {
          console.error(`${file} is not JSON: ${String((error as Error).message)}`);
          process.exit(2);
        }
        try {
          const { entry, written } = recordProposal(root, bundle, runId, raw, {
            note: flag("note") ?? null,
            request: flag("request") ?? null,
            by: flag("by") ?? null,
            store: workspace.store,
          });
          out(`proposal ${entry.id} recorded for ${runId}`);
          for (const line of entry.summary) out(`  - ${line}`);
          for (const path of written) out(`wrote ${path}`);
          out("The policy itself is unchanged; the professor loads the proposal in the Gradebook and applies it there.");
        } catch (error) {
          console.error(`not recorded: ${String((error as Error).message)}`);
          process.exit(1);
        }
        break;
      }
      if (sub === "discard") {
        const id = args.includes("--all") ? null : rest[2];
        if (id === undefined) {
          console.error("usage: grading discard RUN (ID | --all)");
          process.exit(2);
        }
        const { dropped } = dropProposals(root, bundle, runId, id, workspace.store);
        out(dropped ? `discarded ${dropped} proposal(s)` : "nothing to discard");
        break;
      }
      const doc = policyDocument(bundle, runId);
      if (args.includes("--json")) {
        out({ ...doc, proposals: proposalsOf(bundle, runId) });
        break;
      }
      const policy = currentProposal(bundle, runId);
      const children = (parent: string | null, depth: number): void => {
        for (const component of policy.components.filter((c) => (c.parent ?? null) === parent)) {
          out(`${"  ".repeat(depth)}${component.component_id}  ${component.title}  ${+(component.weight * 100).toFixed(4)}%${component.points ? `  out of ${component.points}` : ""}`);
          for (const [id, a] of Object.entries(policy.assignments).filter(([, a]) => a.component === component.component_id)) {
            out(`${"  ".repeat(depth + 1)}· ${id}  ${a.weight == null ? "—" : +(a.weight * 100).toFixed(4) + "%"}`);
          }
          children(component.component_id, depth + 1);
        }
      };
      out(`${runId} grading policy${doc.locked ? " (locked)" : ""}`);
      const scheme = (runById(bundle).get(runId) as any)?.grading_scheme;
      const own = assessmentsOf(bundle, runId).filter((a: any) => a.missing_work).map((a: any) => `${a.assessment_id} ${a.missing_work}`);
      out(`  work not handed in: ${scheme?.missing_work ?? "blank"} once due${own.length ? ` (own rule: ${own.join(", ")})` : ""}`);
      children(null, 1);
      const loose = Object.entries(policy.assignments).filter(([, a]) => !a.component);
      if (loose.length) out("  in no block: " + loose.map(([id, a]) => `${id} ${a.weight == null ? "—" : +(a.weight * 100).toFixed(4) + "%"}`).join(", "));
      for (const issue of doc.issues) out(`  ${issue.level}: ${issue.location ?? ""} ${issue.message}`);
      const pending = proposalsOf(bundle, runId);
      if (pending.length) out(`${pending.length} pending proposal(s): ${pending.map((p) => p.id).join(", ")}`);
      break;
    }
    case "pending":
      out(pendingPayload(forRun(rest[0]!), rest[0]!, flag("assessment")));
      break;
    case "rubric":
      out(rubricPayload(workspace.findAssessment(rest[0]!), rest[0]!));
      break;
    case "student":
      out(studentRecord(forRun(rest[0]!), rest[0]!, rest[1]!));
      break;
    case "class-progress":
      out(dashboardPayload(forRun(rest[0]!), rest[0]!, { groups: runGroups(rest[0]!) }));
      break;
    case "standing": {
      // In class against at home, by percentile (src/standing.ts). Derived, never written.
      const runId = rest[0];
      if (!runId) {
        console.error("usage: standing RUN [--student S] [--group G] [--json]");
        process.exit(2);
      }
      const profile = standingProfile(forRun(runId), runId, { groups: runGroups(runId) });
      const only = flag("student");
      const students = only ? profile.students.filter((s) => s.student_id === only) : profile.students;
      if (only && !students.length) {
        console.error(`${only} has no row in ${runId}`);
        process.exit(1);
      }
      if (args.includes("--json")) {
        out({ ...profile, students });
        break;
      }
      const side = (s: { standing: number | null; count: number }) =>
        s.standing === null ? "—" : `${s.standing} (${s.count})`;
      out(`${runId} standing — class percentile; in class = supervised, at home = unsupervised`);
      for (const a of profile.assessments) {
        out(
          `  ${a.assessment_id}  ${a.setting ?? "unknown"}${a.setting_source === "inferred" ? ` (${a.setting_reason})` : ""}` +
            `  ${a.marked} marked${a.counted ? "" : a.marked ? ", too few to rank" : ""}`,
        );
      }
      const signed = (n: number) => (n > 0 ? "+" : "") + n;
      const lineOf = (o: { assessment_id: string; setting: string | null; distance: number; here: { mid: number }; there: { mid: number }; concepts: string[]; against: string[] }) =>
        `${o.assessment_id} (${o.setting ?? "unknown"})  ${signed(o.distance)}: percentile ${o.here.mid} here, ${o.there.mid} ` +
        `on the same ${o.concepts.length} concept(s) in ${o.against.length} other assessment(s)`;
      out("");
      out("  student            in class     at home      gap      out of line");
      for (const s of students) {
        out(
          `  ${s.student_id.padEnd(18)} ${side(s.supervised).padEnd(12)} ${side(s.unsupervised).padEnd(12)} ` +
            `${(s.gap === null ? "—" : signed(s.gap)).padEnd(8)} ${s.checked ? `${s.out_of_line.length} of ${s.checked}` : "—"}`,
        );
        if (only) {
          for (const e of s.entries) out(`      ${(e.at ?? "undated").slice(0, 10)}  ${e.assessment_id}  ${e.setting ?? "unknown"}  ${e.low === e.high ? `${e.percentile}th` : `${e.low}–${e.high}th (tied)`}  (${e.percent}%)`);
          for (const l of s.left_out) out(`      left out: ${l.assessment_id} — ${l.why}`);
          for (const o of s.out_of_line) out(`      out of line: ${lineOf(o)}`);
          for (const o of s.out_of_line) out(`        concepts: ${o.concepts.join(", ")}; against ${o.against.join(", ")}`);
        }
      }
      // Every mark out of line with the same student's other work on its concepts (STN-9), the widest first.
      const marks = students
        .flatMap((s) => s.out_of_line.map((o) => ({ student_id: s.student_id, ...o })))
        .sort((a, c) => Math.abs(c.distance) - Math.abs(a.distance));
      if (!only) {
        out("");
        out(
          marks.length
            ? `Out of line with the same student's other work on the same concepts (${profile.out_of_line_at}+ percentile points after ties):`
            : `No mark is ${profile.out_of_line_at}+ percentile points from the same student's other work on its concepts.`,
        );
        for (const m of marks) out(`  ${m.student_id}  ${lineOf(m)}`);
        const repeated = students.filter((s) => s.out_of_line.filter((o) => o.distance > 0).length >= 2);
        if (repeated.length) {
          out(`  above their other work on two or more assessments: ${repeated.map((s) => s.student_id).join(", ")}`);
        }
      }
      for (const note of profile.notes) out(`\n${note}`);
      break;
    }
    case "my-course": {
      if (rest[0] === "send" || rest[0] === "withdraw" || rest[0] === "assistant") {
        const [sub, runId] = rest;
        if (!runId) {
          console.error("usage: my-course send RUN [--confirm --plan CODE] | my-course withdraw RUN [--confirm] | my-course assistant RUN [--daily N | --off] [--confirm]");
          process.exit(2);
        }
        const registry = loadRegistry(flag("connections"));
        const site = findConnection(registry, { name: flag("connection"), type: "student-pages" });
        if (!site || site.type !== "student-pages") {
          throw new Error("no students' site is set up: `connections add student-pages --type student-pages --base-url https://…`, then save its key");
        }
        if (!usable(site)) throw new Error(site.issues.find((issue) => issue.severity === "error")!.message);
        const bundle = forRun(runId);
        const confirm = args.includes("--confirm");
        if (sub === "assistant") {
          const typed = flag("daily");
          const off = args.includes("--off");
          if (off && typed !== undefined && typed !== null) throw new Error("--daily N or --off, not both");
          if (typed && !(/^\d{1,2}$/.test(typed) && Number(typed) >= 1 && Number(typed) <= 50)) throw new Error("--daily is 1 to 50 questions a day for each student");
          const wanted = off ? null : typed ? Number(typed) : undefined;
          if (!confirm) {
            out(assistantText(runId, site.baseUrl!, await pageAssistant(site, runId), wanted));
            break;
          }
          if (wanted === undefined) throw new Error("--confirm needs --daily N or --off");
          await setPageAssistant(site, runId, wanted);
          out(wanted === null ? `The assistant is off on the students' pages of ${runId}.` : `The assistant is on for ${runId}: up to ${wanted} questions and checks a day for each student.`);
          break;
        }
        if (sub === "withdraw") {
          const pages = confirm ? await withdrawCourse(site, runId) : await heldPages(site, runId);
          if (pages === null) out(`${site.baseUrl} has nothing of ${runId}.`);
          else if (confirm) out(`Taken off ${site.baseUrl}: ${runId}, ${pages} student page(s) and the class list. Nobody can open them now.`);
          else out(`${site.baseUrl} has ${pages} student page(s) of ${runId}. Taking them off removes them and the class list there; the course here does not change.\nNothing has been taken off.`);
          break;
        }
        const course = coursePackage(bundle, runId, RosterStore.load(rosterDir(flag("roster-dir"))).people);
        if (!confirm) {
          out(planText(await planSend(course, site)));
          break;
        }
        const code = flag("plan");
        if (!code || !/^[0-9a-f]{16}$/.test(code)) throw new Error("--confirm needs --plan CODE, the code of the plan that was read; run it without --confirm first");
        out(`Sent to ${site.baseUrl}: ${await sendCourse(course, code, site)} student page(s) of ${runId}. Whatever was there before is replaced.`);
        break;
      }
      // A student's own view of the course (src/my-course.ts). Derived, never written or sent.
      const runId = rest[0];
      const lang = flag("lang") ?? "en";
      if (!runId || (lang !== "en" && lang !== "ru")) {
        console.error("usage: my-course RUN [--student S] [--lang en|ru] [--json]");
        process.exit(2);
      }
      const only = flag("student");
      const found = myCourses(forRun(runId), runId, { student: only ?? null });
      out(args.includes("--json") ? (only ? found[0] : found) : found.map((entry) => myCourseText(entry, lang)).join("\n\n"));
      break;
    }
    case "shared-answers": {
      // Pairs sharing rare answers on exams (src/shared-answers.ts). Derived, never written.
      const runId = rest[0];
      if (!runId) {
        console.error("usage: shared-answers RUN [--assessment A] [--json]");
        process.exit(2);
      }
      const found = sharedAnswers(forRun(runId), runId, { assessmentId: flag("assessment") ?? null });
      if (args.includes("--json")) {
        out(found);
        break;
      }
      out(`${runId} shared answers — pairs far above the class on rare wording or rare wrong choices`);
      for (const exam of found.exams) {
        out(
          `\n${exam.assessment_id}  ${exam.setting ?? "setting unknown"}  ${exam.answered} answered, ` +
            `${exam.pairs_compared} pairs compared, unusual from ${exam.fence}: ${exam.unusual.length}`,
        );
        for (const pair of exam.unusual) {
          out(`  ${pair.students.join(" & ")}  ${pair.score}  (${pair.items.length} of ${pair.common} common item(s))`);
          for (const item of pair.items) {
            out(`      ${item.item_id}  ${item.weight}${item.both_wrong ? "  both lost marks" : ""}`);
            for (const text of item.shared) out(`        "${text}"`);
          }
        }
      }
      out(
        found.recurring.length
          ? `\nUnusual on more than one exam:\n${found.recurring.map((r) => `  ${r.students.join(" & ")}  ${r.exams.join(", ")}`).join("\n")}`
          : "\nNo pair is unusual on more than one exam.",
      );
      out("Shared wording from a slide or handout both learned looks the same; read the two papers before anything else.");
      for (const note of found.notes) out(`\n${note}`);
      break;
    }
    case "assessment": {
      // The professor's facts about an assessment that move no mark (src/standing.ts).
      const usage = "usage: assessment setting RUN (A… | --type T) (supervised | unsupervised | --clear)";
      if (rest[0] !== "setting" || !rest[1]) {
        console.error(usage);
        process.exit(2);
      }
      const runId = rest[1];
      const bundle = forRun(runId);
      const clear = args.includes("--clear");
      const words = rest.slice(2);
      const setting = clear ? null : (words.at(-1) as string | undefined);
      if (!clear && setting !== "supervised" && setting !== "unsupervised") {
        console.error(usage);
        process.exit(2);
      }
      const type = flag("type");
      const ids = type
        ? assessmentsOf(bundle, runId).filter((a: any) => a.type === type).map((a: any) => a.assessment_id as string)
        : clear ? words : words.slice(0, -1);
      if (!ids.length) {
        console.error(type ? `no ${type} in ${runId}` : usage);
        process.exit(2);
      }
      try {
        const written = setSetting({ root, store: workspace.store, bundle, runId, assessmentIds: ids, setting: (setting ?? null) as SettingName | null });
        for (const path of written) out(`wrote ${relative(root, path)}`);
        const after = forRun(runId);
        for (const id of ids) {
          const found = settingOf(assessmentsOf(after, runId).find((a: any) => a.assessment_id === id));
          out(`${id}: ${found.setting ?? "unknown"}${found.source === "inferred" ? ` (inferred: ${found.reason})` : found.source === null ? ` (${found.reason})` : ""}`);
        }
      } catch (error) {
        console.error(`not written: ${String((error as Error).message)}`);
        process.exit(1);
      }
      break;
    }
    case "inbox":
      out(inboxPayload(forRun(rest[0]!), rest[0]!, onDate(rest[0]!), { groups: runGroups(rest[0]!) }));
      break;
    case "calibration":
      out(calibrationPayload(forRun(rest[0]!), rest[0]!));
      break;
    case "policy": {
      if (args.includes("--json")) {
        out({ actions: ACTIONS });
        break;
      }
      const LEVEL: Record<string, string> = { silent: "does it", report: "does it, says so", word: "your word", never: "never" };
      const when = (trigger: (typeof ACTIONS)[number]["trigger"]): string => {
        if (!trigger) return "";
        const on = trigger.on as Record<string, unknown>;
        const [kind] = Object.keys(on);
        const span = on.days ? `, ${String(on.days)}d` : Array.isArray(on.hours) ? `, ${on.hours.join("h and ")}h` : "";
        return `  · unasked, ${trigger.then === "prepares" ? "prepares it" : "does it"}: ${kind} ${String(on[kind!])}${span}`;
      };
      for (const action of ACTIONS) {
        out(`${action.id.padEnd(26)} ${LEVEL[action.level]!.padEnd(17)} held by ${action.enforced.padEnd(8)} ${action.title}${when(action.trigger)}`);
      }
      break;
    }
    case "acceptance": {
      // Reads the draft ledger the pane keeps; never writes it (acceptance.ts).
      const bundle = forRun(rest[0]!);
      out(acceptancePayload(bundle, seenDrafts(String((bundle.course as { course_id: string }).course_id))));
      break;
    }
    case "blueprint":
      out(blueprintPayload(forRun(rest[0]!), rest[0]!, { weight: Number(flag("weight")) || null }));
      break;

    case "extract-evidence": {
      // Ported from `cmd_extract_evidence` in `ainar/cli.py`. Same five steps as
      // `roll-up` below, and for the same reason: derive, show, validate the
      // merged bundle, honour --dry-run, write. Writing before validating would
      // leave records in `courses/` that `ainar validate` then rejects, with
      // nothing to say which of them were mechanical.
      const asked = rest[0] ?? flag("course-version") ?? flag("run");
      const bundle = asked ? forRun(asked) : onlyCourse();
      const resolvedRun = asked ?? soleRun(bundle);

      // Evidence is derived from what the professor has accepted — a decided
      // evaluation, an approved scored response — never from a draft.
      const dryRun = args.includes("--dry-run");
      const { produced, refreshed, errors } = deriveEvidence(bundle, resolvedRun, { dryRun });
      if (errors.length) {
        console.error("\nvalidation failed; nothing was written");
        for (const error of errors) console.error(`    ${error}`);
        process.exit(1);
      }
      if (produced.length === 0) {
        out("no new evidence — every approved decision is already recorded");
        break;
      }

      const { implemented, total: allChecks } = coverage();
      out(`\nchecked against ${implemented} of ${allChecks} validator checks`);
      const again = refreshed ? ` (${refreshed} refreshing a changed decision)` : "";
      out(
        dryRun
          ? `\ndry run — ${produced.length} record(s) would be written${again}`
          : `\n${produced.length} evidence record(s) derived${again}.`,
      );
      break;
    }

    case "roll-up": {
      // Ported from `cmd_roll_up` in `ainar/cli.py`, step for step: derive,
      // show, validate the merged bundle, and only then write. The order is the
      // safety property — deriving into a bundle that does not validate would
      // put records in `courses/` that `ainar validate` then rejects, and the
      // professor would have to unpick which of them were mechanical.
      const asked = rest[0] ?? flag("course-version") ?? flag("run");
      const bundle = asked ? forRun(asked) : onlyCourse();
      const resolvedRun = asked ?? soleRun(bundle);
      const run = runById(bundle).get(resolvedRun) as { term: string; timezone?: string };
      const courseDir = join(root, "courses", (bundle.course as { course_id: string }).course_id);

      // The same stamp helper every writer uses, so a state derived at the same
      // moment as a decision carries the same instant in the same timezone.
      const now = decidedAt(run.timezone);

      const produced = rollUpCapabilities(approvedView(bundle), resolvedRun, now);
      if (produced.length === 0) {
        out("no new capability states — every capability with evidence already has one");
        break;
      }

      for (const state of produced) {
        out(
          `  ${state.student_id}  ${state.capability_id}  level ${state.level}` +
            `  from ${state.source_count} source(s)`,
        );
      }

      const issues = new IssueList();
      const merged = withRecords(bundle, { capability_states: produced });
      issues.extend(validate(merged, { root }));
      if (issues.errors.length) {
        console.error("\nvalidation failed; nothing was written");
        for (const issue of issues.errors) console.error(`    ${describe(issue)}`);
        process.exit(1);
      }

      // The same disclosure extract-evidence makes, for the same reason: this command
      // writes to the record, and the width of the check it passed is the only
      // honest measure of what that write was held to.
      const { implemented, total: allChecks } = coverage();
      out(`\nchecked against ${implemented} of ${allChecks} validator checks`);

      if (args.includes("--dry-run")) {
        out(`\ndry run — ${produced.length} record(s) would be written`);
        break;
      }

      for (const path of workspace.store.write(basename(courseDir), { capability_states: produced as never[] })) {
        out(`wrote ${relative(root, path)}`);
      }
      out(`\n${produced.length} capability state(s) derived.`);
      break;
    }

    case "connections": {
      // The registry every outbound target reads. No workspace is loaded: a
      // connection is machine configuration and is answerable from a directory
      // holding no courses at all — which is the state a professor is in when
      // they are setting one up.
      const code = await runConnections(
        {
          subcommand: rest[0] ?? "list",
          name: rest[1] ?? null,
          connections: flag("connections") ?? null,
          rosterDir: flag("roster-dir") ?? null,
          profiles: flag("profiles") ?? null,
          json: args.includes("--json"),
          dryRun: args.includes("--dry-run"),
          type: flag("type") ?? null,
          baseUrl: flag("base-url") ?? null,
          courseId: flag("course-id") ?? null,
          chatId: flag("chat-id") ?? null,
          forumId: flag("forum-id") ?? null,
          keyFile: flag("key-file") ?? null,
          tokenEnv: flag("token-env") ?? null,
          provider: flag("provider") ?? null,
          model: flag("model") ?? null,
          pricePerMinute: flag("price-per-minute") ? Number(flag("price-per-minute")) : null,
          makeDefault: args.includes("--default"),
          credential: flag("credential") ?? null,
          account: flag("account") ?? null,
        },
        { out: (line) => out(line) },
      );
      if (code) process.exit(code);
      break;
    }

    case "lms": {
      // Ported from `ainar/commands/lms.py`, which is where the whole group
      // lives — this is argument parsing and nothing else.
      //
      // `await` at the top level of a module, because the two live targets speak
      // HTTP and Node has no synchronous client. Python's `urllib` did, which is
      // the only reason its version of this reads as straight-line code.
      const subcommand = rest[0];
      if (!subcommand || !rest[1]) {
        console.error(
          "usage: lms {plan|push|diff|check|keep|import-submissions|assignment-plan|" +
            "assignment-push|assignments|link|groups} RUN --assessment A [--target T]",
        );
        process.exit(1);
      }
      const by = (flag("by") ?? "sis-id") as "sis-id" | "login" | "email";
      if (!MATCH_KEYS.includes(by)) {
        throw new Error(`--by is one of ${MATCH_KEYS.join(", ")}; got '${by}'`);
      }
      const target = flag("target") ?? "canvas-csv";
      if (!TARGETS.includes(target as never)) {
        throw new Error(`--target is one of ${TARGETS.join(", ")}; got '${target}'`);
      }

      const code = await runLms(
        {
          subcommand,
          run: rest[1]!,
          assessment: flag("assessment") ?? null,
          target,
          by,
          source: flag("from") ?? null,
          column: flag("column") ?? null,
          out: flag("out") ?? null,
          tab: flag("tab") ?? null,
          sheet: flag("sheet") ?? null,
          canvasUrl: flag("canvas-url") ?? null,
          canvasCourse: flag("canvas-course") ?? null,
          canvasAssignment: flag("canvas-assignment") ?? null,
          group: flag("group") ?? null,
          connection: flag("connection") ?? null,
          connections: flag("connections") ?? null,
          rosterDir: flag("roster-dir") ?? null,
          syncDir: flag("sync-dir") ?? null,
          allowPartial: args.includes("--allow-partial"),
          withNames: args.includes("--with-names"),
          noComments: args.includes("--no-comments"),
          comments: args.includes("--comments"),
          confirm: args.includes("--confirm"),
          dryRun: args.includes("--dry-run"),
          quiet: args.includes("--quiet"),
          json: args.includes("--json"),
          overwriteDrift: args.includes("--overwrite-drift"),
          summary: args.includes("--summary"),
          allTabs: args.includes("--all"),
          links: flagList("link"),
          accept: args.includes("--accept"),
          students: (flag("student") ?? "").split(",").map((id) => id.trim()).filter(Boolean),
          again: args.includes("--again"),
          reportsDir: flag("dir") ?? null,
          fields: flagList("field"),
          ours: flag("ours") ?? null,
          theirs: flag("canvas") ?? null,
        },
        forRun(rest[1]!),
        root,
        { out: (line) => out(line), store: workspace.store },
      );
      if (code) process.exit(code);
      break;
    }

    case "dashboard": {
      // Ported from `cmd_dashboard` in `ainar/cli.py`. The private surface: it
      // draws marks, by pseudonym, and is not written for a URL.
      const runId = rest[0]!;
      const bundle = forRun(runId);
      if (args.includes("--json")) {
        emit(JSON.stringify(dashboardPayload(bundle, runId), null, 2));
        break;
      }
      const [style, template] = loadStyle(flag("template"), "course-dashboard", root);
      const target = resolve(
        flag("out") ??
          join(root, "dist", (bundle.course as any).course_id, `${runId}-progress.html`),
      );
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, renderHtml(bundle, runId, { style }), { encoding: "utf-8" });
      out(`wrote ${within(root, target)}`);
      if (template) {
        out(`  styled with the ${template} template — appearance only, nothing added`);
      }
      out("Open it in a browser. Students are shown by pseudonym.");
      break;
    }

    case "materials": {
      // Argument parsing and nothing else; `src/materials.ts` is where the work
      // is, on the same terms as `lms` above.
      if (rest[0] !== "build" && rest[0] !== "import") {
        console.error("usage: materials build RUN [--only ID] [--no-pdf] [--dry-run]");
        console.error("       materials import RUN FILE.pptx --as DOC-ID [--module M] [--title T]");
        process.exit(1);
      }
      const runId = rest[1];
      if (!runId) throw new Error("usage: materials build RUN [--only ID] [--no-pdf]");
      // Resolving the run proves it exists before a single script is executed:
      // a typo in the id should not be discovered after seven decks are built
      // and a draft is written naming a course version nobody has.
      const bundle = forRun(runId);
      if (bundle === null) throw new Error(`no course run '${runId}' in this workspace`);

      if (rest[0] === "import") {
        const file = rest[2];
        if (!file) throw new Error("usage: materials import RUN FILE.pptx --as DOC-ID");
        const as = flag("as");
        if (!as) {
          throw new Error(
            "name the record with --as DOC-ID. The id is the professor's to choose: " +
              "it is what the deck will be called in the course for the rest of its life.",
          );
        }
        // The course's own concepts, title and aliases, as the closed vocabulary
        // the reader may propose from. Nothing outside this can be suggested,
        // which is why an automatic reading is safe to offer at all.
        const vocabulary = new Map(
          ((bundle.concepts as any[]) ?? []).map((concept) => [
            concept.concept_id as string,
            [concept.title as string, ...((concept.aliases as string[]) ?? [])].filter(Boolean),
          ]),
        );
        const report = importMaterial({
          root,
          store: workspace.store,
          courseVersionId: runId,
          file,
          documentId: as,
          title: flag("title") ?? null,
          moduleId: flag("module") ?? null,
          vocabulary,
          courseDir: join(root, "courses", bundle.course.course_id),
          dryRun: args.includes("--dry-run"),
        });
        for (const line of report.lines) console.log(line);
        if (report.written.length) {
          console.log("");
          for (const path of report.written) {
            console.log(`wrote ${relative(root, path).split(sep).join("/")}`);
          }
          console.log(`${as} is marked approval: draft. Read it before accepting it —`);
          console.log("the outline was measured, not written. To accept, set approval: approved.");
        }
        break;
      }

      const course = bundle.course.course_id;
      const report = await buildMaterials({
        root,
        store: workspace.store,
        courseVersionId: runId,
        materialsDir: flag("materials") ?? join(root, "courses", course, "materials"),
        only: flag("only") ?? null,
        pdf: !args.includes("--no-pdf"),
        dryRun: args.includes("--dry-run"),
        courseDir: join(root, "courses", course),
        bundle,
      });
      for (const line of report.lines) console.log(line);
      if (report.written.length) {
        console.log("");
        for (const path of report.written) {
          console.log(`wrote ${relative(root, path).split(sep).join("/")}`);
        }
        console.log(
          `${report.documents.join(", ")}: a new record is marked approval: draft, and a ` +
            "rebuilt one keeps the approval it had. Review, then set approval: approved.",
        );
      }
      if (report.failed > 0) {
        console.error("");
        console.error(`${report.failed} producer step(s) failed; see above.`);
        process.exit(1);
      }
      break;
    }

    case "page": {
      for (const line of buildCoursePage(rest[0]!).lines) out(line);
      break;
    }

    /**
     * What one material is, and what changing it would drag behind it.
     *
     * The read a small change starts with. `src/impact.ts` says why it exists:
     * "fix this word on slide 4" used to have no cheaper answer than
     * regenerating the deck, because the four facts needed to do less than
     * that were in four places. This is a read and nothing else — it writes
     * nothing, reaches nothing, and recommends rather than performs.
     */
    case "impact": {
      const documentId = rest[0];
      if (!documentId) {
        console.error("usage: impact DOC-ID [--run RUN]");
        process.exit(1);
      }
      const asked = flag("run") ?? flag("course-version");
      const bundle = asked ? forRun(asked) : onlyCourse();
      const runId = asked ?? soleRun(bundle);
      // A topic or a piece of graded work: the records that point at it
      // (src/record-impact.ts), the list a rename or a refocus leaves behind.
      const recordKind = /^MODULE-/.test(documentId) ? "module" : /^ASSESSMENT-/.test(documentId) ? "assessment" : null;
      if (recordKind) {
        const followed = recordImpact(bundle, runId, recordKind, documentId);
        if (!followed) throw new Error(`no ${recordKind} ${documentId} in ${runId}`);
        for (const line of describeRecordImpact(followed)) out(line);
        break;
      }
      const found = impact({
        bundle,
        courseVersionId: runId,
        root,
        documentId,
        publications: Ledger.load(runId, flag("sync-dir")).publications,
      });
      if (!found) {
        throw new Error(`no document ${documentId} in ${runId}`);
      }
      for (const line of describeImpact(found)) out(line);
      break;
    }

    /**
     * Publishing.
     *
     * Four targets, one grammar: the command with no `--confirm` reads and
     * prints a plan and writes nothing anywhere; the same command with
     * `--confirm` performs it. A record marked `approval: draft` is never
     * published, and the plan names it — `src/publish.ts` says why publishing
     * no longer approves anything on the professor's behalf.
     *
     * Nothing new is implemented here. The page is `buildCoursePage`, the
     * starter repository is `publishHomework`, and Canvas is `runLms`. This
     * case is the argument parsing, the order, and the refusals.
     */
    case "publish": {
      const target = (rest[0] ?? "") as Target;
      if (!PUBLISH_TARGETS.includes(target)) {
        console.error(
          "usage: publish {page|homework|canvas|telegram|update} … [--confirm]\n" +
            "  publish page RUN [--out DIR] [--template T] [--structure S]\n" +
            "  publish homework ASSESSMENT [--run RUN] [--repo owner/name] [--private]\n" +
            "  publish canvas ASSESSMENT --run RUN [--group G] [--overwrite-drift]\n" +
            "  publish telegram RUN --message TEXT | --message-file PATH [--chat-id C] [--edit]\n" +
            "  publish update RUN\n\n" +
            "Without --confirm each of these reads and prints what it would do.\n" +
            "With it, it publishes. A record marked `approval: draft` is never\n" +
            "published; the plan names it, and accepting it is changing that word.\n\n" +
            "`update` revisits every destination this run has already been published to,\n" +
            "which the ledger knows and nothing else does. It never publishes anywhere\n" +
            "for the first time. `telegram --edit` corrects the last announcement in the\n" +
            "channel instead of posting a second one.",
        );
        process.exit(1);
      }

      const confirm = args.includes("--confirm");
      const named =
        target === "page" || target === "telegram" || target === "update"
          ? rest[1]
          : (flag("run") ?? flag("course-version"));
      const bundle = named ? forRun(named) : onlyCourse();
      const runId = named ?? soleRun(bundle);
      const run = runById(bundle).get(runId) as any;
      const courseId = (bundle.course as { course_id: string }).course_id;
      const courseDir = join(root, "courses", courseId);

      // `telegram --delete ID`: take one of the bot's messages back out of the
      // channel — "What I did"'s Undo for a reminder (POL-7). Its own branch:
      // nothing is published, stamped or recorded.
      if (target === "telegram" && flag("delete") !== undefined) {
        const messageId = String(flag("delete") ?? "");
        if (!/^\d+$/.test(messageId)) {
          console.error(`--delete takes a message id, a number; ${messageId || "nothing"} is not one`);
          process.exit(1);
        }
        const registry = loadRegistry(flag("connections"));
        const connection = findConnection(registry, { name: flag("connection"), type: "telegram" });
        const channel = flag("chat-id") ?? (run?.extensions?.telegram?.chat_id as string) ?? connection?.chatId ?? "";
        if (!connection || !tokenPresent(connection) || !channel) {
          console.error(!connection ? explainMissing(registry, "telegram") : !channel ? "no channel for this run" : `${connection.tokenEnv} holds nothing`);
          process.exit(1);
        }
        if (!confirm) {
          out(`Would delete message ${messageId} from ${channel}. Nothing was deleted. Run it again with --confirm.`);
          break;
        }
        await deleteAnnouncement(tokenFor(connection), channel, messageId, new FetchTransport());
        out(`deleted message ${messageId} from ${channel}`);
        break;
      }

      // What a page or an update would leave out because nobody has accepted
      // it. An announcement is typed, and an assessment's own draft status is a
      // refusal below rather than a line in a list.
      const left = target === "page" || target === "update" ? unpublishedDrafts(bundle, runId) : [];

      // What this particular target would do, and what it would refuse.
      // Computed before anything is sent, because a plan a professor cannot
      // read is a plan they will press past.
      const actions: string[] = [];
      const refusals: string[] = [];
      let announcement: ReturnType<typeof checkAnnouncement> | null = null;
      let channelId = "";
      let telegramToken = "";

      /**
       * A complete `LmsArgs`, because a partial one is how a default nobody
       * chose reaches Canvas. Every field the assignment path reads is named
       * here even where the answer is "nothing was asked for".
       */
      const assignmentArgs = (subcommand: string, write: boolean, assessment = rest[1] ?? null) => ({
        subcommand,
        run: runId,
        assessment,
        target: "canvas-csv",
        by: "sis-id" as const,
        source: null,
        column: null,
        out: null,
        tab: null,
        sheet: null,
        canvasUrl: flag("canvas-url") ?? null,
        canvasCourse: null,
        canvasAssignment: null,
        group: flag("group") ?? null,
        connection: flag("connection") ?? null,
        connections: flag("connections") ?? null,
        rosterDir: flag("roster-dir") ?? null,
        syncDir: flag("sync-dir") ?? null,
        allowPartial: false,
        withNames: false,
        noComments: false,
        comments: false,
        confirm: write,
        dryRun: false,
        quiet: false,
        json: false,
        overwriteDrift: write && args.includes("--overwrite-drift"),
        summary: false,
        allTabs: false,
      });

      // Has anything been edited since it was recorded? Asked once, for every
      // target, because a changed brief matters to Canvas the way a changed
      // deck matters to the page — and because the answer is the same question
      // the professor is really asking when they press Publish a second time.
      // Except where the publication carries none of the run's documents —
      // see `carriesDocuments` — and then nothing is listed or re-stamped.
      const found = carriesDocuments(target) ? freshness(bundle, runId, root) : noFreshness();
      const stale = heldBackForStaleness(found);

      // And has it been sent before? The record cannot say — it holds what the
      // course IS, not what left the machine — so this is the ledger's, beside
      // the one `lms push` keeps, in the same file for the same run.
      const prints = fingerprints(bundle, runId, root);
      const checksums = materialChecksums(prints);
      const titles = new Map(prints.map((print) => [print.documentId, print.title]));
      const ledger = Ledger.load(runId, flag("sync-dir"));
      // The scope of a publication: a page and an announcement are the run's,
      // a repository and a Canvas brief are one assessment's.
      const scope =
        target === "page" || target === "telegram" || target === "update" ? runId : (rest[1] ?? "");
      // A repository is compared on its own folder's files, not the run's
      // documents — see `starterChecksums`.
      const assessmentFor = (id: string, from: CourseBundle = bundle): Record<string, any> =>
        (from.assessments as any[]).find((entry) => entry.assessment_id === id) ?? {};
      // Canvas keeps its history in `assignments` rather than in
      // `publications` — the spec it sent and the id Canvas returned, per
      // course — so the previous state is read from there and never written
      // twice. The newest of them is the one to describe.
      const canvasLast = Object.entries(ledger.assignments)
        .filter(([entryKey]) => entryKey.startsWith(`${scope}|`))
        .map(([entryKey, entry]) => ({
          where: `Canvas course ${entryKey.slice(scope.length + 1)}`,
          at: entry.at,
          reference: `assignment ${entry.canvas_assignment_id}`,
          handle: entry.canvas_assignment_id,
          materials: {},
        }))
        .sort((left, right) => right.at.localeCompare(left.at))[0];
      const last = target === "canvas" ? (canvasLast ?? null) : ledger.lastPublication(target, scope);

      const fanOut = destinations(ledger.publications, runId);

      if (target === "update") {
        if (!fanOut.updating.length) {
          refusals.push(
            "nothing has been published from this machine for this run yet, so there is " +
              "nothing to update. Publish to a target once and this revisits it afterwards.",
          );
        }
        for (const entry of fanOut.updating) {
          const what = entry.target === "page" ? "" : ` (${entry.scope})`;
          actions.push(`${entry.target}${what} — ${entry.where}, last sent ${entry.at}`);
        }
        for (const entry of fanOut.skipped) {
          actions.push(
            `NOT ${entry.target} — ${entry.where}. An announcement is what you typed, ` +
              "and nothing in the record can re-derive it: `publish telegram … --edit`",
          );
        }
      }

      if (target === "page") {
        const plan = pagePlan(bundle, runId, root, stale);
        const site = resolve(flag("out") ?? join(root, "dist", "pages", runId));
        actions.push(`write ${within(root, site)} — static HTML, no script`);
        for (const material of plan.publishing) {
          actions.push(`copy ${material.filename} — ${material.title}`);
        }
        for (const reason of plan.heldBack) actions.push(`hold back ${reason}`);
        for (const [reason, count] of Object.entries(plan.tally)) {
          if (count) actions.push(`${count} document(s) not published: ${reason}`);
        }
      }

      if (target === "telegram") {
        const registry = loadRegistry(flag("connections"));
        const connection = findConnection(registry, { name: flag("connection"), type: "telegram" });
        announcement = checkAnnouncement(
          announcementText(flag("message"), flag("message-file")),
          bundle.items as unknown[],
        );
        refusals.push(...announcement.refusals);
        channelId =
          flag("chat-id") ?? (run?.extensions?.telegram?.chat_id as string) ?? connection?.chatId ?? "";
        if (!connection) {
          refusals.push(explainMissing(registry, "telegram"));
        } else if (!tokenPresent(connection)) {
          refusals.push(
            `${connection.tokenEnv} holds nothing, so the bot cannot authenticate. ` +
              "The pane's Integrations · Credentials writes it, or export it in the shell.",
          );
        } else {
          telegramToken = tokenFor(connection);
        }
        if (!channelId) {
          refusals.push(
            "no channel: give the telegram connection a --chat-id, or put one on the run " +
              "as extensions.telegram.chat_id",
          );
        }
        actions.push(`send ${announcement.text.length} character(s) to ${channelId || "(no channel)"}`);
        for (const warning of announcement.warnings) actions.push(`warning: ${warning}`);
      }

      if (target === "homework" || target === "canvas") {
        const assessmentId = rest[1];
        if (!assessmentId) throw new Error(`usage: publish ${target} ASSESSMENT_ID`);
        const assessment = (bundle.assessments as any[]).find(
          (entry) => entry.assessment_id === assessmentId,
        );
        if (!assessment) throw new Error(`no assessment ${assessmentId} in this workspace`);
        if (assessment.approval === "draft") {
          refusals.push(
            `${assessmentId} is marked approval: draft. Read it, set approval: approved, ` +
              "and publish again — students are not given a brief nobody has accepted.",
          );
        }
        actions.push(
          target === "homework"
            ? `plan and push the starter repository for ${assessmentId} — GitHub answers first`
            : `send ${assessmentId}'s definition to Canvas — the plan below is Canvas's own answer`,
        );
      }

      if (!confirm) {
        for (const line of publishPlan({ target, drafts: left, actions, refusals })) out(line);

        // Not for an update: its own list already says when each destination
        // was last sent, and "nothing has been published here before" about a
        // mode rather than a place is a sentence about nothing.
        if (!isUpdate(target)) {
          out("");
          const described =
            target === "homework"
              ? describeRepositoryPublication(last, starterChecksums(root, assessmentFor(scope)))
              : describePublication(last, checksums, titles);
          for (const line of described) out(line);
        }

        if (!nothingChanged(found)) {
          out("");
          out("Changed since it was last recorded:");
          for (const line of describeFreshness(found)) out(`  ${line}`);
          for (const line of rebuildPlan(found, courseId)) out(`  ${line}`);
        }

        // The two targets whose plan is a question for somebody else's server
        // are asked here rather than described, because "what would change in
        // Canvas" is not knowable from this side of the wire.
        if (target === "homework") {
          out("");
          const { code } = await publishHomework(rest[1]!, false, out);
          if (code) process.exit(code);
        }
        if (target === "canvas") {
          out("");
          const code = await runLms(assignmentArgs("assignment-plan", false), bundle, root, {
            out: (line: string) => out(line),
            store: workspace.store,
          });
          if (code) process.exit(code);
        }
        if (target === "telegram" && telegramToken && channelId) {
          const channel = await readChannel(telegramToken, channelId, new FetchTransport());
          out("");
          out(`Telegram: ${channel.title ?? "(the bot can see it, and it has no title)"} — ${channelId}`);
          out("");
          out(announcement!.text);
        }

        out("");
        out(
          refusals.length
            ? "Nothing was published, and this plan cannot run until the refusals above are fixed."
            : "Nothing was published. Run it again with --confirm to publish.",
        );
        if (refusals.length) process.exit(1);
        break;
      }

      if (refusals.length) {
        console.error("refusing to publish:");
        for (const refusal of refusals) console.error(`    ${refusal}`);
        process.exit(1);
      }

      if (left.length) {
        out(`${left.length} draft(s) left out: ${left.map((draft) => draft.id).join(", ")}`);
        out("");
      }

      // Rebuilding, before anything is stamped or sent.
      //
      // Opt-in rather than automatic, and the reason is what a producer IS: a
      // script this course wrote, possibly Python, possibly followed by
      // LibreOffice. Running somebody's build scripts as a silent side effect
      // of the word "publish" is a surprising amount of machinery for a press
      // that was about putting a page up. The plan names the flag; the flag
      // runs them.
      let rebuilt = found;
      if (args.includes("--rebuild") && found.stale.length) {
        const materialsDir = flag("materials") ?? join(root, "courses", courseId, "materials");
        const jobs = rebuildable(found, courseId);
        for (const job of jobs) {
          if (job.producer === null) {
            out(`${job.documentId}: no producer declares it, so it is still the old text`);
            continue;
          }
          const report = await buildMaterials({
            root,
            store: workspace.store,
            courseVersionId: runId,
            materialsDir,
            only: job.producer,
            pdf: !args.includes("--no-pdf"),
            dryRun: false,
            courseDir,
            bundle,
          });
          for (const line of report.lines) out(`  ${line}`);
          if (report.failed) {
            console.error(`${job.producer} failed, so ${job.documentId} is still the old text.`);
          }
        }
        // Read again: the producers rewrote files in place, which is what
        // turns `stale` into `rebuilt` and lets both halves be recorded
        // together. Without this the run would stamp the pre-rebuild state.
        rebuilt = freshness(named ? forRun(named) : onlyCourse(), runId, root);
        out("");
      }
      const settled = rebuilt;

      // The bytes on disk are what is about to be published, so the record is
      // made to describe them before anything is sent. This is the half that
      // used to be nobody's job: a professor who fixed a word in an approved
      // deck had a record still describing the text before the fix, and
      // nothing anywhere said so.
      if (!nothingChanged(settled)) {
        const stamped = restamp(root, courseId, settled, workspace.store);
        for (const line of describeFreshness(settled)) out(line);
        for (const path of stamped.written) {
          out(`re-stamped ${within(root, path)} — ${stamped.count} record(s)`);
        }
        for (const id of stamped.deferred) {
          out(
            `${id} is NOT re-stamped: something rendered from it is stale, and recording ` +
              "the change would make that rendering look current. Rebuild it, then publish again.",
          );
        }
        out("");
      }

      // Re-read, deliberately. The records written a moment ago are what the
      // publication is about, and the bundle in hand predates them — a page
      // built from it would leave out the very deck this command just promoted.
      const published = named ? forRun(named) : onlyCourse();

      // And the checksums are read again with it. `checksums` above was taken
      // before the producers ran, so writing the ledger from it recorded the
      // OLD bytes as the ones that went out — and the next plan then reported
      // the rebuild as a change that had happened since, about a file this
      // very run had rebuilt and published. What went out is what is on disk
      // at the moment it goes.
      const sentChecksums = materialChecksums(fingerprints(published, runId, root));

      // What came back, noted on a ledger read again at the end rather than on
      // the one loaded above: a Canvas job saves the ledger itself, with the
      // assignment it created, and saving the copy from before it would drop
      // that.
      const noted: { target: string; scope: string; entry: Publication }[] = [];

      /**
       * One publication, performed and noted.
       *
       * A loop rather than a chain of `if`s because `update` runs several in a
       * row, and the alternative is the same four blocks written twice. Each
       * job reports its own outcome and the loop goes on: a fan-out that
       * stopped at the first failure would leave the professor with some
       * destinations current and some not, and no list of which.
       */
      const perform = async (job: { target: Target; scope: string }): Promise<number> => {
        let where = "";
        let reference: string | null = null;
        let handle: string | null = null;
        let sent: string[] = [];
        let payload: string | undefined;

        if (job.target === "page") {
          const built = buildCoursePage(runId);
          for (const line of built.lines) out(line);
          where = within(root, resolve(flag("out") ?? join(root, "dist", "pages", runId)));
          sent = built.published;
        }
        if (job.target === "homework") {
          const result = await publishHomework(job.scope, true, out);
          if (result.code) return result.code;
          where = result.repo ?? "GitHub";
          reference = result.url;
          handle = result.repo;
        }
        if (job.target === "canvas") {
          const code = await runLms(
            assignmentArgs("assignment-push", true, job.scope),
            published,
            root,
            { out: (line: string) => out(line), store: workspace.store },
          );
          if (code) return code;
          // Not recorded as a publication: `lms/ledger.ts` already writes an
          // `assignments` entry per assessment per Canvas course, carrying the
          // spec it sent and the id Canvas returned. That is the same fact, and
          // it is the one `assignment-plan` reads to tell a change from drift.
          // A second copy here would be a second answer to "what did we send".
          where = "";
        }
        if (job.target === "telegram") {
          const previous = ledger.lastPublication("telegram", job.scope);
          const correcting = args.includes("--edit");
          if (correcting && !previous?.handle) {
            console.error(
              "--edit corrects the last announcement, and this machine has not sent one " +
                "to this run. Send it as a new message instead.",
            );
            return 1;
          }
          if (correcting) {
            const result = await editAnnouncement(
              telegramToken,
              channelId,
              previous!.handle!,
              announcement!.text,
              new FetchTransport(),
            );
            out(
              result === "edited"
                ? `edited message ${previous!.handle} in ${channelId} — students now read the new text`
                : `message ${previous!.handle} already says exactly that; nothing was sent`,
            );
            where = channelId;
            handle = previous!.handle;
            reference = `message ${previous!.handle}`;
          } else {
            const messageId = await sendAnnouncement(
              telegramToken,
              channelId,
              announcement!.text,
              new FetchTransport(),
            );
            out(`sent message ${messageId} to ${channelId}`);
            out("A Telegram message cannot be recalled by this command, or by any other.");
            where = channelId;
            handle = String(messageId);
            reference = `message ${messageId}`;
          }
          payload = announcementDigest(announcement!.text);
        }

        // Written last, and only for a publication that came back. The ledger
        // is what the NEXT plan reads to say "last published Tuesday, and
        // these three have changed since" instead of describing every
        // publication as though it were the first.
        if (where) {
          noted.push({
            target: job.target,
            scope: job.scope,
            entry: {
              where,
              at: decidedAt(run?.timezone),
              reference,
              handle,
              // For a page, the materials it actually copied; for a repository,
              // nothing from the run — it carries its folder, recorded as
              // `files`; for the rest, the materials of the run as they stood,
              // which is what a later "has anything changed" is asked about.
              materials:
                job.target === "homework"
                  ? {}
                  : Object.fromEntries(
                      (job.target === "page" ? sent : [...sentChecksums.keys()])
                        .filter((id) => sentChecksums.has(id))
                        .map((id) => [id, sentChecksums.get(id)!]),
                    ),
              ...(job.target === "homework"
                ? { files: Object.fromEntries(starterChecksums(root, assessmentFor(job.scope, published))) }
                : {}),
              ...(payload ? { payload } : {}),
            },
          });
        }
        return 0;
      };

      const jobs = isUpdate(target)
        ? fanOut.updating.map((entry) => ({ target: entry.target, scope: entry.scope }))
        : [{ target, scope }];

      let failures = 0;
      for (const job of jobs) {
        if (jobs.length > 1) out(`--- ${job.target}${job.target === "page" ? "" : ` ${job.scope}`}`);
        // A throw is caught per job for the same reason a non-zero code is
        // tolerated: `runAssignment` throws when a run names no Canvas course,
        // and one misconfigured destination must not stop the three that are
        // fine. A single publication re-throws, because there is nothing to
        // carry on to and the stack is worth seeing.
        try {
          const code = await perform(job);
          if (code) {
            failures += 1;
            console.error(`${job.target} ${job.scope} did not go out (exit ${code}).`);
          }
        } catch (error) {
          if (jobs.length === 1) throw error;
          failures += 1;
          console.error(`${job.target} ${job.scope} did not go out: ${(error as Error).message}`);
        }
      }

      const current = Ledger.load(runId, flag("sync-dir"));
      for (const note of noted) current.recordPublication(note.target, note.scope, note.entry);
      out(`noted in ${within(root, current.save())}`);
      if (failures) {
        console.error(
          `\n${failures} of ${jobs.length} destination(s) did not go out. The rest did, and ` +
            "the ledger records which — running this again retries only what is behind.",
        );
        process.exit(1);
      }
      break;
    }

    case "sql": {
      // Ported from `cmd_sql` in `ainar/cli.py`. `--ddl` prints (or writes) the
      // hand-written schema and stops; otherwise every validating course becomes
      // an idempotent import script under `dist/<COURSE>/import.sql`.
      if (args.includes("--ddl")) {
        const target = flag("out");
        if (!target) {
          out(schemaSql());
        } else {
          mkdirSync(dirname(resolve(target)), { recursive: true });
          writeFileSync(resolve(target), schemaSql(), { encoding: "utf-8" });
          out(`wrote ${within(root, resolve(target))}`);
        }
        break;
      }

      const selected = discoverCourses(root).filter(
        (courseDir) => !rest[0] || rest[0] === courseDir.split(/[\\/]/).pop(),
      );
      const doPrune = args.includes("--prune");
      if (doPrune && selected.length > 1) {
        throw new Error("--prune needs one course; name it");
      }

      const outDir = resolve(flag("out") ?? join(root, "dist"));
      let failed = false;
      for (const courseDir of selected) {
        const courseId = courseDir.split(/[\\/]/).pop()!;
        const loaded = loadCourse(courseDir, root);
        const { bundle } = loaded;
        const issues = validateLoaded(loaded, { root });
        if (!bundle || issues.errors.length) {
          failed = true;
          out(`${courseId}: not exported`);
          for (const issue of issues.errors) out(`    ${describe(issue)}`);
          continue;
        }
        const script = buildScript(bundle, { prune: doPrune });
        const path = join(outDir, (bundle.course as any).course_id, "import.sql");
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, script, { encoding: "utf-8" });
        const statements = script.split(";\n").length - 1;
        out(`wrote ${within(root, path)}  (${statements} statements)`);
      }

      if (failed) {
        out("\nfix the errors above, then generate again");
        process.exit(1);
      }
      out(
        "\nApply with:\n" +
          "  psql -d ainar -f ainar-node/src/sql/schema.sql\n" +
          `  psql -d ainar -f ${outDir.split(/[\\/]/).pop()}/<COURSE>/import.sql`,
      );
      break;
    }

    case "db": {
      // `ainar sql` without the file in between — see src/db.ts. The URL is a
      // credential, so it comes from the environment or the credential store,
      // never a flag that would land in shell history.
      const action = rest[0];
      if (!["status", "init", "push"].includes(action ?? "")) {
        throw new Error("usage: ainar db status | init | push [COURSE]");
      }
      const connectionString = resolveVariable(DATABASE_URL_ENV)?.value;
      if (!connectionString) {
        throw new Error(
          `${DATABASE_URL_ENV} is not set. Set it in the environment, or under \`refs:\` in ` +
            "~/.dsh/.credentials.yaml, e.g. postgresql://postgres:PASSWORD@localhost:5432/ainar",
        );
      }
      const target = describeTarget(connectionString);
      const { default: pg } = await import("pg");

      if (action === "init") {
        // A fresh local server has no `ainar` database yet; Supabase always
        // has its `postgres` one, so this branch never runs there.
        const probe = new pg.Client({ connectionString });
        try {
          await probe.connect();
        } catch (error) {
          if ((error as { code?: string }).code !== "3D000") throw error;
          const { url, database } = maintenanceTarget(connectionString);
          const admin = new pg.Client({ connectionString: url });
          await admin.connect();
          try {
            await admin.query(`CREATE DATABASE "${database.replace(/"/g, '""')}"`);
          } finally {
            await admin.end();
          }
          out(`created database ${database}`);
        } finally {
          await probe.end().catch(() => {});
        }
      }

      const client = new pg.Client({ connectionString });
      await client.connect();
      try {
        if (action === "init") {
          await client.query(schemaSql());
          out(`schema applied to ${target}`);
          break;
        }

        if (action === "push") {
          const status = await readStatus(client);
          if (!status.schemaLoaded) throw new Error(`schema absent on ${target}; run \`ainar db init\` first`);
          const selected = discoverCourses(root).filter(
            (courseDir) => !rest[1] || rest[1] === courseDir.split(/[\\/]/).pop(),
          );
          if (!selected.length) throw new Error(rest[1] ? `no course ${rest[1]}` : "no courses in this workspace");
          let failed = false;
          for (const courseDir of selected) {
            const courseId = courseDir.split(/[\\/]/).pop()!;
            const loaded = loadCourse(courseDir, root);
            const { bundle } = loaded;
            const issues = validateLoaded(loaded, { root });
            if (!bundle || issues.errors.length) {
              failed = true;
              out(`${courseId}: not pushed`);
              for (const issue of issues.errors) out(`    ${describe(issue)}`);
              continue;
            }
            // The script carries its own BEGIN/COMMIT; a failure part-way
            // leaves the transaction aborted, so roll it back before the next.
            try {
              await client.query(buildScript(bundle));
              out(`${courseId}: pushed to ${target}`);
            } catch (error) {
              failed = true;
              await client.query("ROLLBACK").catch(() => {});
              out(`${courseId}: not pushed — ${(error as Error).message}`);
            }
          }
          if (failed) process.exitCode = 1;
          break;
        }

        const workspace = { courses: [] as string[], runs: [] as string[] };
        for (const courseDir of discoverCourses(root)) {
          const { bundle } = loadCourse(courseDir, root);
          if (!bundle) continue;
          workspace.courses.push((bundle.course as any).course_id);
          for (const run of bundle.versions as any[]) workspace.runs.push(run.course_version_id);
        }
        for (const line of formatStatus(target, await readStatus(client), workspace)) out(line);
        // Whether this workspace keeps the database current on its own, or only on `db push`.
        const connected = databaseFor(root);
        out(
          connected
            ? `connected  this workspace, as ${connected.role}: every write and every file change is sent`
            : `connected  no — only \`ainar db push\` sends this workspace (set ${DATABASE_WORKSPACE_ENV} to its root to connect it)`,
        );
      } finally {
        await client.end();
      }
      break;
    }

    case "export": {
      // Ported from `cmd_export` in `ainar/cli.py`. A course that does not
      // validate is not exported, and the run continues to the next one, so a
      // workspace with one broken course still produces the others.
      const outDir = resolve(flag("out") ?? join(root, "dist"));
      let failed = false;
      for (const courseDir of discoverCourses(root)) {
        const courseId = courseDir.split(/[\\/]/).pop()!;
        if (rest[0] && rest[0] !== courseId) continue;
        const loaded = loadCourse(courseDir, root);
        const { bundle } = loaded;
        const issues = validateLoaded(loaded, { root });
        if (!bundle || issues.errors.length) {
          failed = true;
          out(`${courseId}: not exported`);
          for (const issue of issues.errors) out(`    ${describe(issue)}`);
          continue;
        }
        for (const path of exportBundle(bundle, outDir, today())) {
          out(`wrote ${within(root, path)}`);
        }
      }
      if (failed) {
        out("\nfix the errors above, then export again");
        process.exit(1);
      }
      break;
    }

    case "grade": {
      // Grading a written exam question by question: see src/grade-board.ts.
      // `decide` is the one command that writes a professor_decision, and it
      // runs only because the professor said so — typed here, or pressed in the
      // pane, which spawns it. An earlier decision is kept, never overwritten.
      const sub = rest[0] ?? "";
      const runId = rest[1];
      const assessmentId = flag("assessment");
      const SUBS = ["status", "decide", "spot-check", "move", "choose", "accept-rubric", "points-only"];
      if (!SUBS.includes(sub) || !runId || !assessmentId) {
        console.error(
          "usage: grade status RUN --assessment A [--json]\n" +
            "       grade decide RUN --assessment A --decisions '[{\"student\":\"STUDENT-…\",\"item\":\"ITEM-…\",\"score\":2}]' (or - to read it from stdin) [--via one|group|all|sample] [--by USER-…]\n" +
            "       grade spot-check RUN --assessment A [--skip]\n" +
            "       grade move RUN --assessment A --item ITEM (--group N (--score S | --unscored) | --student S (--to N | --ungroup))\n" +
            "       grade choose RUN --assessment A --proposal ID [--item ITEM]\n" +
            "       grade {accept-rubric|points-only} RUN --assessment A",
        );
        process.exit(2);
      }
      const bundle = forRun(runId);
      const run = runById(bundle).get(runId) as { timezone?: string; instructors?: string[] };
      const base = submissionsDir(flag("submissions-dir"));
      refuseInsideRepo(base, root);
      const place = scanPlace(base, runId, assessmentId);
      const board = gradeBoard({ bundle, runId, assessmentId, place });
      const courseDir = join(root, "courses", (bundle.course as { course_id: string }).course_id);

      if (sub === "status") {
        if (args.includes("--json")) {
          out(board);
          break;
        }
        out(`${assessmentId} — ${board.assessment.title}`);
        out(`  rubric   ${board.rubric === "accepted" ? "accepted" : board.rubric === "draft" ? "proposed, not accepted" : "none"}`);
        out(`  groups   ${board.grouped ? place.base + "/groups.yaml" : "none proposed"}`);
        for (const problem of board.group_problems) out(`  PROBLEM  ${problem}`);
        out(`  papers   ${board.totals.papers}`);
        const check = board.spot_check;
        if (check.picks.length) {
          out(
            `  check    ${check.marked} of ${check.picks.length} spot-checked, ${check.agreed} the same as suggested` +
              `${check.waiting ? `, ${check.waiting} waiting` : ""}${check.skipped ? `, skipped with ${check.skipped.waiting} left` : ""}`,
          );
        }
        for (const item of board.items) {
          const c = item.counts;
          out(
            `\n  Q${item.number ?? "?"} ${item.item_id}  ${item.maximum_score} mark(s)  ` +
              `${item.criterion ? item.criterion.criterion_id : "no criterion"}  ` +
              `${c.decided} of ${c.answers} decided${c.changed ? `, ${c.changed} changed from the suggestion` : ""}` +
              `${c.blank ? `, ${c.blank} blank` : ""}${c.unread ? `, ${c.unread} not read yet` : ""}` +
              `${c.ungrouped ? `, ${c.ungrouped} in no group` : ""}`,
          );
          for (const group of item.groups) {
            out(`      ${group.score ?? "?"}  ${String(group.count).padStart(3)}×  ${group.label}${group.unsure ? "  (unsure)" : ""}`);
          }
          for (const proposal of item.proposals) {
            const spread = proposal.levels.map((level) => `${level.score}:${proposal.spread.at[String(level.score)] ?? 0}`).join(" ");
            out(
              `    proposal ${proposal.id}${item.chosen === proposal.id ? " (in use)" : ""}  ${proposal.title}  ` +
                `mean ${proposal.spread.mean ?? "—"}  [${spread}]`,
            );
          }
        }
        break;
      }

      if (sub === "decide") {
        const given = flag("decisions");
        if (!given) throw new Error("--decisions is a JSON list of {student, item, score, comment?}");
        // `-` reads the list from stdin, which the pane uses: thousands of marks
        // do not fit on a Windows command line.
        const text = given === "-" ? readFileSync(0, "utf8") : given;
        // A press covers the marks it was signed with, not others piped in its place.
        if (given === "-" && !sameInput(asker!, text)) throw new Error("these marks are not the ones the pane's press was for");
        const decisions = JSON.parse(text);
        if (!Array.isArray(decisions) || !decisions.length) throw new Error("--decisions is a JSON list of {student, item, score, comment?}");
        const via = (flag("via") ?? "one") as DecidedVia;
        if (!["one", "group", "all", "sample"].includes(via)) throw new Error(`--via is one, group, all or sample, not ${via}`);
        const result = decideGrades({
          board,
          bundle,
          decisions,
          by: flag("by") ?? run?.instructors?.[0] ?? "",
          at: decidedAt(run?.timezone),
          via,
        });
        if (result.evaluations.length) {
          for (const path of workspace.store.write(basename(courseDir), { evaluations: result.evaluations as never[] })) {
            out(`wrote ${relative(root, path)}`);
          }
          recordDecisions((bundle.course as { course_id: string }).course_id, result.evaluations, "grade decide");
        }
        out(
          `${result.written} decided` +
            (result.replaced ? ` (${result.replaced} replacing an earlier decision, kept in its history)` : "") +
            (result.unchanged ? `, ${result.unchanged} already decided the same way` : ""),
        );
        // The evidence follows the marks: concept progress and the gap view read
        // evidence, not evaluations. A failure here leaves the decisions written
        // and says so — `extract-evidence` can be run once the cause is fixed.
        if (result.evaluations.length) {
          const evidence = deriveEvidence(forRun(runId), runId, { list: false });
          if (evidence.errors.length) {
            out(`evidence not derived — validation failed: ${evidence.errors.join("; ")}`);
          } else if (evidence.produced.length) {
            out(
              `${evidence.produced.length} evidence record(s) derived` +
                (evidence.refreshed ? ` (${evidence.refreshed} refreshed)` : ""),
            );
          }
        }
        break;
      }

      if (sub === "spot-check") {
        const by = flag("by") ?? run?.instructors?.[0] ?? "";
        const at = decidedAt(run?.timezone);
        const file = readSpotCheck(place);
        if (args.includes("--skip")) {
          const waiting = spotWaiting(board);
          if (!file || !waiting.size) throw new Error("no spot check is waiting, so there is nothing to skip");
          writeSpotCheck(place, skipSpotCheck(file, waiting, by, at));
          out(`spot check skipped with ${waiting.size} answer(s) not marked`);
          break;
        }
        if (board.rubric !== "accepted") throw new Error(`the rubric of ${assessmentId} is not accepted yet, so there is nothing to mark against`);
        const drawn = drawSpotCheck({ file, assessmentId, eligible: spotEligible(board), by, at });
        writeSpotCheck(place, drawn);
        const last = drawn.draws.at(-1)!;
        out(`spot check: ${last.picks.length} answer(s) drawn at random from ${Object.values(last.pool).reduce((sum, students) => sum + students.length, 0)}. Mark them, then accept the rest.`);
        break;
      }

      if (sub === "move") {
        const groups = readGroups(place);
        if (!groups) throw new Error(`no groups.yaml in ${place.base} — the answers have not been grouped yet`);
        const itemId = flag("item");
        if (!itemId) throw new Error("--item names the question");
        if (flag("student")) {
          const to = args.includes("--ungroup") ? null : Number(flag("to")) - 1;
          if (to !== null && !Number.isInteger(to)) throw new Error("--to takes a group number (1, 2, …), or pass --ungroup");
          moveAnswer(groups, itemId, flag("student")!, to);
          out(`  ${flag("student")} → ${to === null ? "no group" : `group ${to + 1}`}`);
        } else {
          const group = Number(flag("group")) - 1;
          if (!Number.isInteger(group) || group < 0) throw new Error("--group takes a group number (1, 2, …)");
          const score = args.includes("--unscored") ? null : Number(flag("score"));
          if (score !== null && !Number.isFinite(score)) throw new Error("--score takes a number, or pass --unscored");
          moveGroup(groups, itemId, group, score);
          out(`  ${itemId} group ${group + 1} → ${score ?? "unscored"}`);
        }
        const items = (bundle.items as any[]).filter((item) => item.assessment_id === assessmentId);
        const problems = checkGroups(groups, items);
        if (problems.length) throw new Error(`not written: ${problems.join("; ")}`);
        writeGroups(place, groups);
        out(`wrote ${place.base}/groups.yaml`);
        break;
      }

      if (sub === "choose") {
        // One of the proposed rubrics, for one question or all of them. The
        // rubric goes to draft; Accept rubric is still the professor's press.
        const groups = readGroups(place);
        if (!groups?.proposals?.length) throw new Error(`no rubric proposals in ${place.base}/groups.yaml — ask the assistant for them`);
        const items = (bundle.items as any[]).filter((item) => item.assessment_id === assessmentId);
        const problems = checkGroups(groups, items);
        if (problems.length) throw new Error(`groups.yaml has problems: ${problems.join("; ")}`);
        const proposalId = flag("proposal");
        if (!proposalId) throw new Error("--proposal names the proposal to use");
        const only = flag("item") ? flag("item")!.split(",").map((id) => id.trim()).filter(Boolean) : undefined;
        const result = chooseProposal({
          root, store: workspace.store, bundle, board, groups, proposalId, itemIds: only,
          saveGroups: (saved) => writeGroups(place, saved),
          keepMarks: args.includes("--keep-marks"),
          accept: args.includes("--accept"),
        });
        for (const path of result.written) out(`wrote ${relative(root, path)}`);
        out(
          `${assessmentId}: ${result.items.join(", ")} from proposal ${proposalId}` +
            (args.includes("--accept") ? " — accepted" : " — the rubric is a draft until you accept it"),
        );
        break;
      }

      if (sub === "accept-rubric") {
        out(
          acceptRubric({ root, store: workspace.store, bundle, board })
            ? `${assessmentId}: rubric accepted (approval: approved)`
            : `${assessmentId}: the rubric was already accepted`,
        );
        break;
      }

      if (sub === "points-only") {
        const items = (bundle.items as any[]).filter((item) => item.assessment_id === assessmentId);
        for (const path of pointsOnlyRubric({ root, store: workspace.store, bundle, board, items })) out(`wrote ${relative(root, path)}`);
        out(`${assessmentId}: one criterion per question, worth its marks — mark each answer by points`);
        break;
      }
      break;
    }

    case "report": {
      // Exam reports, outside the repository: src/exam-report.ts. Making them
      // sends nothing; `lms send-reports` is the send.
      const sub = rest[0] ?? "";
      const runId = rest[1];
      const assessmentId = flag("assessment");
      if (sub !== "exam" || !runId || !assessmentId) {
        console.error("usage: report exam RUN --assessment A [--student S[,S]] [--dir DIR] [--no-names]");
        process.exit(2);
      }
      const base = reportsDir(flag("dir"));
      refuseInsideRepo(base, root);
      const bundle = forRun(runId);
      const run = runById(bundle).get(runId) as { timezone?: string };
      let names: Record<string, string> | null = null;
      if (!args.includes("--no-names")) {
        try {
          const store = RosterStore.load(rosterDir(flag("roster-dir")));
          names = Object.fromEntries(
            Object.entries(store.people as Record<string, any>)
              .filter(([, person]) => typeof person?.name === "string" && person.name.trim())
              .map(([id, person]) => [id, String(person.name).trim()]),
          );
        } catch {
          out("no roster store here, so the reports carry pseudonyms");
        }
      }
      const report = examReport({ bundle, runId, assessmentId, names });
      const students = (flag("student") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
      const place = reportPlace(base, runId, assessmentId);
      const written = await writeExamReports({ report, dir: place.dir, students, generatedAt: decidedAt(run?.timezone) });
      if (written.classPdf) out(`wrote ${written.classPdf}`);
      out(`wrote ${written.students.length} student report(s) in ${join(place.dir, "students")}`);
      const waiting = report.students.filter((student) => student.total === null && (!students.length || students.includes(student.student)));
      if (waiting.length) out(`${waiting.length} of them are not fully marked yet, and say so`);
      break;
    }

    case "feedback": {
      // Feedback to students on graded work, as drafts: src/feedback.ts.
      // `evidence` is what the session's model reads, `draft --from` checks
      // its wording and writes it, `show` prints it to read. Nothing is sent.
      const sub = rest[0] ?? "";
      const runId = rest[1];
      const assessmentId = flag("assessment");
      if (!["evidence", "draft", "show"].includes(sub) || !runId || !assessmentId) {
        console.error(
          "usage: feedback evidence RUN --assessment A [--student S[,S]] [--limit N]\n" +
            "       feedback draft RUN --assessment A --from FILE.json [--by MODEL] [--workflow-version V] [--again]\n" +
            "       feedback show RUN --assessment A [--student S[,S]]",
        );
        process.exit(2);
      }
      const bundle = forRun(runId);
      const students = (flag("student") ?? "").split(",").map((id) => id.trim()).filter(Boolean);

      if (sub === "show") {
        const records = feedbackOf(bundle).filter(
          (entry) =>
            entry.course_version_id === runId &&
            entry.assessment_id === assessmentId &&
            (!students.length || students.includes(entry.student_id)),
        );
        out(records.length ? records.map((entry) => feedbackText(bundle, entry)).join("\n\n") : `no feedback drafted on ${assessmentId} yet`);
        break;
      }

      const evidence = feedbackEvidence(bundle, runId, assessmentId);
      if (sub === "evidence") {
        const asked = flag("limit");
        const limit = asked === undefined ? undefined : Number(asked);
        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new Error("--limit is a number of students, 1 or more");
        const batch = feedbackBatch(evidence, { students, limit });
        out(evidenceText(batch.evidence, batch.left));
        break;
      }

      const from = flag("from");
      if (!from) {
        throw new Error('--from FILE.json: {"students": [{"student_id", "points": [{"criterion_id", "text"}], "next_step"}]}');
      }
      const { records, notes } = checkFeedback(JSON.parse(readFileSync(from, "utf-8")), {
        evidence,
        again: args.includes("--again"),
        provenance: {
          produced_by: "/draft-feedback",
          model_id: flag("by") ?? null,
          workflow_version: flag("workflow-version") ?? null,
          created_at: decidedAt((runById(bundle).get(runId) as { timezone?: string })?.timezone),
        },
      });
      for (const note of notes) out(`  ${note}`);
      if (!records.length) throw new Error("nothing was written");
      const courseId = (bundle.course as { course_id: string }).course_id;
      const [written] = workspace.store.write(courseId, { feedback: records });
      out(`wrote feedback for ${records.length} student(s), approval: draft: ${relative(root, written!)}`);
      const drafted = new Set(records.map((record) => record.student_id));
      const left = evidence.students.filter((entry) => entry.feedback === "none" && !drafted.has(entry.student_id)).length;
      if (left) out(`${left} graded student(s) have none yet`);
      out(`Read it: ainar feedback show ${runId} --assessment ${assessmentId}`);
      break;
    }

    case "decisions": {
      // The decision ledger: src/decision-ledger.ts. `audit` names every
      // decided evaluation no decision-writing command noted on this machine;
      // `adopt` notes the ones there now, once, on the professor's word.
      const sub = rest[0];
      const runId = rest[1];
      if (!["audit", "adopt"].includes(sub ?? "") || !runId) {
        console.error("usage: decisions audit RUN [--json]  |  decisions adopt RUN");
        process.exit(2);
      }
      const bundle = forRun(runId);
      const audit = auditDecisions(bundle);
      if (sub === "adopt") {
        const ids = new Set(audit.unknown.map((entry) => entry.evaluation_id));
        const noted = recordDecisions(audit.course_id, (bundle.evaluations as any[]).filter((entry) => ids.has(entry.evaluation_id)), "decisions adopt");
        out(`${audit.course_id}: ${noted} decision(s) adopted into ${decisionsDir()}`);
        break;
      }
      if (args.includes("--json")) {
        out(audit);
        break;
      }
      out(`${audit.course_id}: ${audit.decided} decided evaluation(s), ${audit.unknown.length} not written by a decision-writing command on this machine`);
      if (!audit.ledger) out(`  no ledger here yet (${decisionsDir()}): \`ainar decisions adopt ${runId}\` notes what is decided now`);
      for (const entry of audit.unknown) {
        out(`  ${entry.evaluation_id}  ${entry.submission_id}  by ${entry.decided_by ?? "?"} at ${entry.decided_at ?? "?"}`);
      }
      if (audit.unknown.length) process.exitCode = 1;
      break;
    }

    case "curve": {
      // The professor's curve on one assessment's totals: src/curve.ts. Run
      // because the professor said so — typed, or pressed in the pane.
      const runId = rest[0];
      const assessmentId = flag("assessment");
      const clear = args.includes("--clear");
      if (!runId || !assessmentId || (!clear && !flag("anchor"))) {
        console.error(
          "usage: curve RUN --assessment A --anchor N [--exponent E] [--exclude S[,S]] [--note T] [--by USER-…]\n" +
            "       curve RUN --assessment A --clear",
        );
        process.exit(2);
      }
      const bundle = forRun(runId);
      const run = runById(bundle).get(runId) as { timezone?: string; instructors?: string[] };
      const number = (name: string, fallback?: number) => {
        const given = flag(name);
        const value = given === undefined ? fallback : Number(given);
        if (value === undefined || !Number.isFinite(value)) throw new Error(`--${name} takes a number`);
        return value;
      };
      const settings = clear
        ? null
        : {
            anchor: number("anchor"),
            exponent: number("exponent", 1),
            exclude: (flag("exclude") ?? "").split(",").map((id) => id.trim()).filter(Boolean),
            note: flag("note") ?? null,
            by: flag("by") ?? run?.instructors?.[0] ?? "",
            at: decidedAt(run?.timezone),
          };
      const written = setCurve({ root, store: workspace.store, bundle, runId, assessmentId, settings });
      for (const path of written) out(`wrote ${relative(root, path)}`);
      out(
        !settings
          ? written.length ? `${assessmentId}: curve taken off` : `${assessmentId}: had no curve`
          : `${assessmentId}: curved, anchor ${settings.anchor}, exponent ${settings.exponent}` +
              (settings.exclude.length ? `, passing over ${settings.exclude.length}` : ""),
      );
      break;
    }

    case "integrity": {
      // Academic-integrity cases: src/integrity.ts. Run because the professor
      // said so — typed, or pressed in the pane. Nothing here reaches a student.
      const sub = rest[0];
      const runId = rest[1];
      const usage =
        "usage: integrity open RUN --student S --assessment A[,A] [--note T] [--signal SIGNAL-…] [--by USER-…]\n" +
        "       integrity decide RUN --case INTEGRITY-… --state cleared|upheld|open [--outcome no_penalty|adjusted|zero|voided] [--note T] [--by USER-…]\n" +
        "       integrity list RUN [--json]";
      if (!["open", "decide", "list"].includes(sub ?? "") || !runId) {
        console.error(usage);
        process.exit(2);
      }
      const bundle = forRun(runId);
      const run = runById(bundle).get(runId) as { timezone?: string; instructors?: string[] };
      const by = flag("by") ?? run?.instructors?.[0] ?? "";
      const note = flag("note");
      if (sub === "list") {
        const cases = casesOf(bundle, runId);
        if (args.includes("--json")) {
          out(JSON.stringify(cases, null, 2));
        } else if (!cases.length) {
          out(`${runId}: no integrity cases`);
        } else {
          for (const entry of cases) out(describeCase(entry));
        }
        break;
      }
      if (sub === "open") {
        const studentId = flag("student");
        const assessmentIds = (flag("assessment") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
        if (!studentId || !assessmentIds.length) {
          console.error(usage);
          process.exit(2);
        }
        const opened = openCase({
          root,
          store: workspace.store,
          bundle,
          runId,
          studentId,
          assessmentIds,
          note: note ?? null,
          signalId: flag("signal") ?? null,
          by,
          at: decidedAt(run?.timezone),
        });
        for (const path of opened.written) out(`wrote ${relative(root, path)}`);
        out(`${opened.caseId} opened on ${studentId}, ${assessmentIds.join(", ")}: the mark is held until it is decided`);
        out(`Evidence that names anyone belongs in ${integrityDir(runId)}, not in the course.`);
        break;
      }
      const caseId = flag("case");
      const state = flag("state") as any;
      if (!caseId || !state) {
        console.error(usage);
        process.exit(2);
      }
      const decided = decideCase({
        root,
        store: workspace.store,
        bundle,
        runId,
        caseId,
        state,
        outcome: (flag("outcome") as any) ?? null,
        ...(note !== undefined ? { note } : {}),
        by,
        at: decidedAt(run?.timezone),
      });
      for (const path of decided.written) out(`wrote ${relative(root, path)}`);
      out(describeCase(decided.record));
      break;
    }

    case "score-items": {
      // Ported from `cmd_score_items` in `ainar/cli.py`.
      //
      // Scores the item responses in the course's own record files, in place.
      // What it scores is marked `approval: draft`: a score against the answer
      // key is still a score nobody has looked at, and the gradebook and
      // extract-evidence read only approved ones.
      //
      // A file it rewrites is emitted by `dump`, which leaves a timestamp as the
      // text the author wrote; the comment block at the top is kept.
      const runFlag = rest[0] ?? flag("course-version") ?? flag("run");
      if (!runFlag) {
        console.error("usage: score-items RUN [--partial] [--rescore] [--dry-run]");
        process.exit(1);
      }

      const bundle = forRun(runFlag);
      const items = itemById(bundle) as Map<string, any>;
      const files = candidateFiles(
        root,
        (bundle.course as { course_id: string }).course_id,
        COLLECTIONS.item_responses,
      ).filter((path) => existsSync(path));
      if (!files.length) {
        out(`no item-response files in courses/${(bundle.course as any).course_id}/records/`);
        process.exit(1);
      }

      const floats = floatPaths(AGENT_WRITABLE.item_responses, ["item_responses"]);

      const combined = emptyResult();
      const touched: string[] = [];
      for (const path of files) {
        const text = readFileSync(path, "utf-8");
        const document = parse(text) ?? {};
        if (typeof document !== "object" || Array.isArray(document)) continue;
        if (!("item_responses" in document)) continue;

        const responses = ((document as any).item_responses ?? []) as Record<string, any>[];
        const result = scoreChoiceItems(responses, items, {
          partial: args.includes("--partial"),
          rescore: args.includes("--rescore"),
        });
        combined.scored.push(...result.scored);
        combined.alreadyScored.push(...result.alreadyScored);
        combined.unscorable.push(...result.unscorable);
        for (const [itemId, stats] of result.stats) combined.stats.set(itemId, stats);

        const scored = new Set(result.scored);
        for (const response of responses) {
          if (scored.has(response.response_id)) response.approval = "draft";
        }

        if (result.scored.length && !args.includes("--dry-run")) {
          const header = (/^(?:#[^\n]*\r?\n|\r?\n)*/.exec(text)?.[0] ?? "").replace(/\r\n/g, "\n");
          writeFileSync(path, header + dump(document, (p) => floats.has(p.join("."))), {
            encoding: "utf-8",
          });
          touched.push(path);
        }
      }

      out(`Scored ${combined.scored.length} response(s) against the answer key`);
      if (combined.alreadyScored.length) {
        out(`  ${combined.alreadyScored.length} already scored (use --rescore to redo)`);
      }
      for (const note of combined.unscorable) out(`  needs a human: ${note}`);

      if (combined.stats.size) {
        out("\nItem difficulty");
        for (const itemId of [...combined.stats.keys()].sort()) {
          const stats = combined.stats.get(itemId)!;
          if (!stats.responses) continue;
          // A rate is already two decimals, so no value here can land on a half
          // percent and `Math.round` cannot disagree with Python's `:.0%`.
          const percent = Math.round((successRate(stats) ?? 0) * 100);
          out(`  ${itemId}  ${stats.correct}/${stats.responses} correct  (${percent}%)`);
          const dominant = dominantMisconception(stats);
          if (dominant?.misconception) {
            out(
              `      ${dominant.chose} chose (${dominant.label}) — reads as a ` +
                `misconception of ${dominant.misconception}`,
            );
          }
        }
      }

      if (args.includes("--dry-run")) {
        out("\ndry run — nothing written");
        break;
      }
      for (const path of touched) out(`\nupdated ${within(root, path)}`);
      if (combined.scored.length) {
        out(
          `\n${combined.scored.length} scored response(s) are marked approval: draft. ` +
            "Review, then set approval: approved.",
        );
      }
      break;
    }

    /**
     * What is waiting for the professor: every record marked as a draft.
     *
     * The list `ainar approve` used to be the only way to see, now read off the
     * course itself. It changes nothing — accepting a record is changing its
     * `approval` (or, for a grade, adding the decision) in the file it is in.
     */
    case "drafts": {
      const asked = rest[0] ?? flag("run") ?? flag("course-version");
      const bundle = asked ? forRun(asked) : onlyCourse();
      const waiting = draftsIn(bundle);
      if (args.includes("--json")) {
        out(waiting);
        break;
      }
      if (!waiting.length) {
        out("nothing is waiting — no record is marked as a draft");
        break;
      }
      let current = "";
      for (const draft of waiting) {
        if (draft.collection !== current) {
          current = draft.collection;
          out(`${current}:`);
        }
        out(`  ${draft.id}${draft.title ? `  ${draft.title}` : ""}`);
      }
      out(
        `\n${waiting.length} draft(s). Accept one by setting approval: approved in its file; ` +
          "for an evaluation, add the professor_decision with decided_by and decided_at.",
      );
      break;
    }

    case "approve": {
      // Removed on 2026-09-29. A record an agent wrote sits in the course marked
      // `approval: draft`; accepting it is changing that word. Kept as a message
      // rather than an unknown command, because an older copy of a skill may
      // still say to run it.
      console.error(
        "`ainar approve` is gone. Drafts live in the course, marked `approval: draft`\n" +
          "(an evaluation: `status: suggested`). `ainar drafts RUN` lists them; accept one\n" +
          "by setting `approval: approved` in its file, or for a grade by adding the\n" +
          "professor_decision with decided_by and decided_at and setting its status.",
      );
      process.exit(1);
    }

    /**
     * The class list, and the boundary it sits on.
     *
     * Every branch here either keeps identities outside the workspace or
     * refuses. `import` writes pseudonymous enrollments into `courses/` and the
     * names beside them into `--roster-dir`; `show` and `whois` print to a
     * terminal and refuse any output path inside the workspace.
     *
     * The interesting code is in `src/roster.ts` — what is here is the part
     * that says no.
     */
    case "scans": {
      // The deterministic half of grading a scanned exam: see src/scans.ts.
      // Everything this reads or writes about a named person stays under
      // --submissions-dir; what reaches courses/ is pseudonymous.
      // `let`, for `assign`: it says who one paper is, then carries on as `apply`.
      let sub = rest[0] ?? "";
      const runId = rest[1];
      const assessmentId = flag("assessment");
      const SUBS = ["identify", "file", "status", "plan", "names", "apply", "assign", "read", "record", "answers"];
      if (!SUBS.includes(sub) || !runId || (sub !== "identify" && !assessmentId)) {
        console.error(
          "usage: scans identify RUN [--title TEXT] [--date YYYY-MM-DD]\n" +
            "       scans file RUN FILE.pdf --assessment ASSESSMENT-ID\n" +
            "       scans assign RUN --assessment ASSESSMENT-ID --pages 13-14 [--file F.pdf] (--student STUDENT-ID | --skip WHY | --reject STUDENT-ID)\n" +
            "       scans assign RUN --assessment ASSESSMENT-ID --assignments '[{\"pages\":\"13-14\",\"student\":\"STUDENT-…\"}, …]'\n" +
            "       scans names RUN --assessment ASSESSMENT-ID [--effort off|low|high|max] [--force] [--dry-run]\n" +
            "       scans read RUN --assessment ASSESSMENT-ID [--effort off|low|high|max] [--student STUDENT-ID] [--force] [--dry-run]\n" +
            "       scans {status|plan|apply|record|answers} RUN --assessment ASSESSMENT-ID",
        );
        process.exit(2);
      }
      const bundle = forRun(runId);
      const run = runById(bundle).get(runId) as { timezone?: string };
      const base = submissionsDir(flag("submissions-dir"));
      refuseInsideRepo(base, root);
      const unfiled = runInbox(base, runId);
      const runAssessments = (bundle.assessments as any[]).filter((entry) => entry.course_version_id === runId);

      if (sub === "identify") {
        // Which assessment is this pile? Ranked, never decided: the reader puts
        // the top candidate to the professor, and `scans file` acts on the answer.
        // With no --title, each file is ranked on its own hint: the name it was
        // uploaded under, else the title printed on its cover (src/scan-identify.ts).
        // The uploaded name is never printed — it may carry a student's.
        const files = await unfiledScans(unfiled);
        const courseId = (bundle.course as { course_id: string }).course_id;
        const given = flag("title") || flag("date") ? { title: flag("title") ?? null, date: flag("date") ?? null, from: "the cover" } : null;
        const originals = uploadedNames(unfiled);
        let reader: ReturnType<typeof deepseekReader> | null | undefined;
        let usd = 0;
        const ranked: {
          file: string;
          page_count: number;
          hint_from: string | null;
          cover_title: string | null;
          candidates: ReturnType<typeof rankAssessments>;
          note?: string;
        }[] = [];
        for (const entry of files) {
          let hint = given;
          let coverTitle: string | null = null;
          let note: string | undefined;
          const original = originals.get(entry.file);
          if (!hint && original) {
            const fromName = filenameHint(original, courseId);
            if (usefulHint(fromName, runAssessments)) hint = fromName;
          }
          if (!hint && !args.includes("--no-read")) {
            if (reader === undefined) {
              const apiKey = deepseekKey(fileURLToPath(new URL("../../", import.meta.url)));
              reader = apiKey ? deepseekReader({ apiKey, model: flag("model") ?? DEFAULT_MODEL, effort: "low" }) : null;
            }
            if (!reader) note = "no DeepSeek key, so the cover was not read — read it, then pass --title";
            else {
              try {
                const read = await readCoverTitle(join(unfiled, entry.file), {
                  courseId,
                  reader,
                  work: mkdtempSync(join(tmpdir(), "ainar-identify-")),
                });
                usd += read.usd;
                coverTitle = read.printed;
                if (read.hint) hint = read.hint;
                else note = "no printed title found on page 1";
              } catch (error) {
                note = `the cover could not be read: ${(error as Error).message}`;
              }
            }
          }
          ranked.push({
            ...entry,
            hint_from: hint?.from ?? null,
            cover_title: coverTitle,
            candidates: rankAssessments(runAssessments, bundle.items as any[], hint ?? {}),
            ...(note ? { note } : {}),
          });
        }
        // The pile's ranking, as before: the first file's, or the bare list when the inbox is empty.
        const candidates = ranked[0]?.candidates ?? rankAssessments(runAssessments, bundle.items as any[], given ?? {});
        if (args.includes("--json")) {
          out({ inbox: unfiled, files: ranked, candidates });
          break;
        }
        out(`unfiled scans in ${unfiled}`);
        if (!files.length) out("  none — put the uploaded PDFs here, then run this again");
        const show = (list: ReturnType<typeof rankAssessments>) => {
          if (!list.length) out("  none yet — this is a new assessment: /import-assessment");
          for (const entry of list) {
            out(
              `  ${entry.score.toFixed(2)}  ${entry.assessment_id}  ${entry.title} (${entry.type})` +
                `  ${entry.questions ? `${entry.questions} question(s)` : "NO QUESTIONS"}` +
                (entry.variants.length ? `, variants ${entry.variants.join(", ")}` : "") +
                (entry.due_at ? `  due ${String(entry.due_at).slice(0, 10)}` : ""),
            );
            if (entry.reasons.length) out(`        ${entry.reasons.join("; ")}`);
          }
        };
        if (!files.length) {
          out(`\n${runId} assessments:`);
          show(candidates);
        }
        for (const entry of ranked) {
          out(
            `\n${entry.file}  ${entry.page_count} page(s)` +
              (entry.hint_from ? `  — ranked by ${entry.hint_from === "the cover" && given ? `"${flag("title") ?? ""}"` : entry.hint_from}` : "") +
              (entry.cover_title ? `, which reads "${entry.cover_title}"` : ""),
          );
          if (entry.note) out(`  ${entry.note}`);
          show(entry.candidates);
          if (!entry.candidates.some((candidate) => candidate.reasons.some((reason) => reason.startsWith("shares")))) {
            out("  Nothing on this file points at an assessment: ask which it is, and recommend none.");
          }
        }
        if (usd) out(`\nCovers read with the vision model: about $${usd.toFixed(4)}.`);
        out(
          "\nAsk the professor which it is. Then `scans file` it there — or, for an exam " +
            "the course has no record of, or one with no questions, /import-assessment.",
        );
        break;
      }

      const assessment = runAssessments.find((entry) => entry.assessment_id === assessmentId);
      if (!assessment) throw new Error(`${runId} has no assessment ${assessmentId} — /import-assessment records one`);
      const items = (bundle.items as any[]).filter((item) => item.assessment_id === assessmentId);
      const courseDir = join(root, "courses", (bundle.course as { course_id: string }).course_id);
      const place = scanPlace(base, runId, assessmentId!);
      const enrolled = new Set(enrolledIn(bundle, runId).map((entry) => entry.student_id as string));
      const now = decidedAt(run?.timezone);
      const dryRun = args.includes("--dry-run");

      if (sub === "file") {
        const file = rest[2];
        if (!file) throw new Error(`name the file: scans file ${runId} FILE.pdf --assessment ${assessmentId}`);
        const to = fileScan(unfiled, file, place);
        out(`filed ${file} under ${assessmentId}: ${to}`);
        out(
          items.length
            ? `Next: \`scans plan ${runId} --assessment ${assessmentId}\`.`
            : `${assessmentId} has no questions yet — /import-assessment records them before \`scans plan\`.`,
        );
        break;
      }

      if (sub === "answers") {
        // What the class wrote, per question, identical answers collapsed: what
        // a rubric is proposed from. Pseudonyms only — the records hold no names.
        const only = flag("item");
        const scoped = items.filter((item) => !only || item.item_id === only);
        if (only && !scoped.length) throw new Error(`${assessmentId} has no item ${only}`);
        const grouped = groupAnswers(
          scoped,
          (bundle.item_responses as any[]).filter((entry) => scoped.some((item) => item.item_id === entry.item_id)),
        );
        if (args.includes("--json")) {
          out(grouped);
          break;
        }
        for (const entry of grouped) {
          out(
            `\n${entry.item_id}  Q${entry.number ?? "?"}${entry.variant ? ` (variant ${entry.variant})` : ""}  ` +
              `${entry.type}, ${entry.maximum_score} mark(s)  ·  ${entry.answered} answered, ${entry.blank} blank, ` +
              `${entry.groups.length} distinct`,
          );
          out(`  ${entry.prompt.split("\n")[0]!.slice(0, 100)}`);
          for (const group of entry.groups) {
            const mark = group.correct === undefined ? "" : group.correct ? " ✓" : "  ";
            const low = group.low_confidence ? `  (${group.low_confidence} read with low confidence)` : "";
            const text = group.text.replace(/\s+/g, " ");
            out(`  ${String(group.count).padStart(3)}×${mark} ${text.length > 160 ? `${text.slice(0, 157)}…` : text}${low}`);
          }
        }
        if (!grouped.some((entry) => entry.answered)) {
          out(`\nNo answers recorded for ${assessmentId} yet — \`scans record\` writes them.`);
        }
        break;
      }

      if (!items.length && (sub === "plan" || sub === "names" || sub === "apply" || sub === "assign" || sub === "read")) {
        // Every transcript is built from the questions; with none, each paper
        // would be placed with an empty transcript and nothing would say so.
        throw new Error(
          `${assessmentId} has no questions recorded, so there is nothing to read the papers against. ` +
            `Record them first (/import-assessment, or \`import-paper ${runId} --assessment ${assessmentId} --paper …\`).`,
        );
      }

      if (sub === "status") {
        const status = scanStatus(place, enrolled);
        const variants = variantsOf(items);
        out(`${assessmentId} — ${assessment.title}`);
        out(`  private folder  ${place.base}`);
        out(`  questions       ${items.length}${variants.length ? `, variants ${variants.join(", ")}` : ""}`);
        out(
          `  inbox           ${status.inbox.length} PDF(s)` +
            (status.unplanned.length ? `, ${status.unplanned.length} not in the plan yet` : ""),
        );
        out(`  planned         ${status.planned} paper(s)${status.problems ? `, ${status.problems} with a problem` : ""}`);
        out(`  placed          ${status.placed.length} of ${enrolled.size} enrolled`);
        out(`  transcribed     ${status.transcribed.length} of ${status.placed.length}`);
        if (status.missing.length && status.placed.length) {
          const shown = status.missing.slice(0, 8).join(", ");
          out(`  no scan yet     ${status.missing.length}: ${shown}${status.missing.length > 8 ? ", …" : ""}`);
        }
        break;
      }

      if (sub === "names") {
        // Who wrote each paper, read off its cover into the plan: see
        // src/scan-names.ts. Only the top of each first page is sent; matching
        // the name to the roster stays `apply`'s.
        const effort = (flag("effort") ?? "low") as Effort;
        if (!EFFORTS.includes(effort)) throw new Error(`--effort is one of ${EFFORTS.join(", ")}, not ${effort}`);
        const model = flag("model") ?? DEFAULT_MODEL;
        const concurrency = Number(flag("concurrency") ?? 6);
        if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error(`--concurrency takes a whole number, not ${flag("concurrency")}`);
        const force = args.includes("--force");
        const targets = nameTargets(place, { force });
        if (dryRun || !targets.length) {
          for (const entry of targets) out(`  would read  ${entry.file} pages ${entry.pages}`);
          out(
            targets.length
              ? `\n--dry-run: ${targets.length} cover(s) would be sent to ${model} at effort ${effort}; nothing sent or written.`
              : "Every paper in the plan already says who it is, is placed, or is skipped — --force reads the unplaced ones again.",
          );
          break;
        }
        const apiKey = deepseekKey(fileURLToPath(new URL("../../", import.meta.url)));
        if (!apiKey) throw new Error("no DeepSeek key: set DEEPSEEK_API_KEY, or add it to the harness (.dsh/.credentials.yaml)");
        out(`reading ${targets.length} cover(s) of ${assessmentId} with ${model}, effort ${effort}`);
        const results = await readNames({
          place,
          title: assessment.title,
          courseId: (bundle.course as { course_id: string }).course_id,
          variants: variantsOf(items),
          reader: deepseekReader({ apiKey, model, effort }),
          model,
          effort,
          force,
          concurrency,
          now,
          // Pages and confidence only: the names stay in the plan.
          onPaper: (entry) =>
            out(
              `  ${entry.status.padEnd(8)} ${entry.file} pages ${entry.pages}` +
                (entry.confidence ? `  ${entry.confidence}` : "") +
                (entry.problems.length ? `  — ${entry.problems.join("; ")}` : ""),
            ),
        });
        const usd = results.reduce((sum, entry) => sum + (entry.usd ?? 0), 0);
        const count = (status: string) => results.filter((entry) => entry.status === status).length;
        out(
          `\n${count("named")} named, ${count("check")} to check, ${count("unparsed") + count("failed")} not read; ` +
            `about $${usd.toFixed(3)} at list price. Replies kept in ${join(place.inbox, "names.json")}.`,
        );
        const reordered = results.filter((entry) => entry.problems.some((problem) => problem.includes("reorder suggested"))).length;
        if (reordered)
          out(
            `${reordered} paper(s) have their cover inside the range: the plan suggests an order in \`reorder:\`. ` +
              "Look at those pages, copy it into `pages:` if the sheets were only swapped, and run `scans names` again.",
          );
        out(
          `Next: \`scans apply ${runId} --assessment ${assessmentId}\` matches each name to the roster. ` +
            "A paper marked to check carries a note in the plan; the Scans tab shows its crop.",
        );
        break;
      }

      if (sub === "read") {
        // Reading the answers with a model: see src/scan-read.ts. Page
        // images and readings stay in the private folder; the model provider is
        // the only thing outside this machine that sees a page.
        const effort = (flag("effort") ?? "low") as Effort;
        if (!EFFORTS.includes(effort)) throw new Error(`--effort is one of ${EFFORTS.join(", ")}, not ${effort}`);
        const model = flag("model") ?? DEFAULT_MODEL;
        const concurrency = Number(flag("concurrency") ?? 6);
        if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error(`--concurrency takes a whole number, not ${flag("concurrency")}`);
        const only = flag("student");
        const options = { students: only ? only.split(",").map((id) => id.trim()) : undefined, force: args.includes("--force") };
        if (dryRun) {
          const { targets, skipped } = readTargets(place, options);
          for (const student of targets) out(`  would read  ${student}`);
          for (const entry of skipped) out(`  left alone  ${entry.student}: ${entry.why}`);
          out(`\n--dry-run: ${targets.length} paper(s) would be sent to ${model} at effort ${effort}; nothing sent or written.`);
          break;
        }
        const apiKey = deepseekKey(fileURLToPath(new URL("../../", import.meta.url)));
        if (!apiKey) throw new Error("no DeepSeek key: set DEEPSEEK_API_KEY, or add it to the harness (.dsh/.credentials.yaml)");
        // The count first: the pane's job runner reads "12 of 48" off it and
        // the paper lines below (plugins/dsh-professor-pane/server/jobs.js).
        out(`reading ${readTargets(place, options).targets.length} ${assessmentId} paper(s) with ${model}, effort ${effort}`);
        const { results, skipped } = await readScans({
          place,
          title: assessment.title,
          courseId: (bundle.course as { course_id: string }).course_id,
          items,
          reader: deepseekReader({ apiKey, model, effort }),
          model,
          effort,
          ...options,
          allPages: args.includes("--all-pages"),
          concurrency,
          now,
          onPaper: (entry) =>
            out(
              `  ${entry.status.padEnd(11)} ${entry.student}` +
                (entry.ms ? `  ${(entry.ms / 1000).toFixed(0)}s` : "") +
                (entry.usage ? `  ${entry.usage.completion_tokens ?? 0} out` : "") +
                (entry.blank_pages ? `  ${entry.blank_pages} blank page(s) not sent` : "") +
                (entry.name_confidence && entry.name_confidence !== "high" ? `  name read: ${entry.name_confidence}` : "") +
                (entry.problems.length ? `  — ${entry.problems.join("; ")}` : ""),
            ),
        });
        if (skipped.length) out(`  left alone  ${skipped.length} paper(s) already read or not placed — --dry-run lists them`);
        const sent = results.filter((entry) => entry.usage);
        const tokens = (key: "prompt_tokens" | "completion_tokens") => sent.reduce((sum, entry) => sum + (entry.usage?.[key] ?? 0), 0);
        const usd = sent.reduce((sum, entry) => sum + (entry.usd ?? 0), 0);
        out(
          `\n${results.filter((entry) => entry.status === "read").length} read, ` +
            `${results.filter((entry) => entry.status === "partly read").length} partly, ` +
            `${results.filter((entry) => entry.status === "unparsed" || entry.status === "failed").length} not read. ` +
            `${tokens("prompt_tokens")} tokens in, ${tokens("completion_tokens")} out, about $${usd.toFixed(3)} at list price.`,
        );
        out(
          "Each transcript says read_by; the reply is kept beside it in reading.json. " +
            `Next: \`scans record ${runId} --assessment ${assessmentId}\` — a misread is the professor's to catch, so every answer is recorded as a draft.`,
        );
        break;
      }

      if (sub === "plan") {
        const perPaper = flag("pages-per-student");
        if (perPaper !== undefined && args.includes("--per-file")) {
          throw new Error("--per-file and --pages-per-student are two different shapes; pass one");
        }
        const size = perPaper === undefined ? null : Number(perPaper);
        if (size !== null && (!Number.isInteger(size) || size < 1)) {
          throw new Error(`--pages-per-student takes a whole number of pages, not ${perPaper}`);
        }
        const shape: Shape = args.includes("--per-file")
          ? { kind: "per-file" }
          : size !== null
            ? { kind: "fixed", pagesPerPaper: size }
            : { kind: "read" };
        const result = await planScans(place, { courseVersionId: runId, assessmentId }, shape);
        if (!result.added.length && !result.changed.length && !result.kept.length) {
          out(`nothing in ${place.inbox} — put the scanned PDFs there, then run this again`);
          break;
        }
        for (const file of result.added) out(`  added     ${file}`);
        for (const file of result.changed) out(`  CHANGED   ${file} — re-proposed; what was written for it is gone`);
        for (const file of result.kept) out(`  kept      ${file}`);
        out(`\nwrote ${place.plan}`);
        out(
          shape.kind === "read"
            ? "Next: read each file's pages and write one entry per paper (pages, number or name, variant), then `scans apply`."
            : "Next: check each entry's pages, add who it is (number or name) and the variant, then `scans apply`.",
        );
        break;
      }

      // Who one paper is, said by hand — the professor confirming a close match,
      // naming a held paper, or saying it is nobody's. Then the same apply as
      // always, so the paper is placed by the rules every other one was.
      // One paper from the flags, or many from --assignments (a JSON list of
      // {pages, file?, student | skip | reject}) — the pane's "confirm all" —
      // checked whole before anything moves, and applied once at the end.
      const carries: { from: string; student: string }[] = [];
      if (sub === "assign") {
        if (dryRun) throw new Error("scans assign has no --dry-run: it moves a wrong placement aside");
        const given = flag("assignments");
        const answers: any[] = given
          ? JSON.parse(given)
          : [{ pages: flag("pages"), file: flag("file"), student: flag("student"), skip: flag("skip"), reject: flag("reject") }];
        if (!Array.isArray(answers) || !answers.length) throw new Error("--assignments is a JSON list of answers");
        const plan = readPlan(place);
        if (!plan) throw new Error(`no plan at ${place.plan} — run \`scans plan\` first`);
        const undo: { previous: string; student: string | null }[] = [];
        for (const answer of answers) {
          const kinds = ["student", "skip", "reject"].filter((key) => answer[key]);
          if (!answer.pages || kinds.length !== 1) {
            throw new Error("each answer takes pages and one of --student STUDENT-ID, --skip WHY or --reject STUDENT-ID");
          }
          if (answer.student && !enrolled.has(answer.student)) throw new Error(`${answer.student} is not enrolled in ${runId}`);
          const to = answer.student ? { student: answer.student } : answer.skip ? { skip: answer.skip } : { reject: answer.reject };
          const { previous } = assignPaper(plan, { pages: String(answer.pages), file: answer.file || undefined }, to);
          if (previous) undo.push({ previous, student: answer.student ?? null });
          out(`  assigned  pages ${answer.pages} → ${answer.student ?? (answer.skip ? `skip: ${answer.skip}` : `not ${answer.reject}`)}`);
        }
        // Every refusal before any move: a paper already graded stops the lot.
        const records = { evaluations: bundle.evaluations as any[], item_responses: bundle.item_responses as any[] };
        for (const { previous } of undo) {
          const graded = records.evaluations.some((entry) => entry.submission_id === scanSubmissionId(previous, assessmentId!));
          if (graded) throw new Error(`${previous}'s paper is already graded — that is a grade to reconsider, not a placement to undo`);
        }
        for (const { previous, student } of undo) {
          const undone = unplaceScan(place, previous, assessmentId!, records, now);
          const taken = workspace.store.remove(basename(courseDir), "item_responses", undone.responses);
          const papers = workspace.store.remove(basename(courseDir), "submissions", [undone.submission_id]);
          out(`  unplaced  ${previous}: ${papers} submission, ${taken} answer(s) taken back; folder kept at ${undone.moved_to ?? "(none)"}`);
          if (student && undone.moved_to) carries.push({ from: undone.moved_to, student });
        }
        writePlan(place, plan);
        sub = "apply";
      }

      if (sub === "apply") {
        const plan = readPlan(place);
        if (!plan) {
          throw new Error(`no plan at ${place.plan} — run \`scans plan ${runId} --assessment ${assessmentId}\` first`);
        }
        const directory = rosterDir(flag("roster-dir"));
        let salt: Buffer | null = null;
        try {
          salt = loadSalt(directory, { create: false });
        } catch {
          salt = null; // `identify` says so, per paper, when a number needs it
        }
        const result = await applyScans(plan, {
          place,
          courseVersionId: runId,
          assessmentId,
          items,
          enrolled,
          store: RosterStore.load(directory),
          salt,
          replace: args.includes("--replace"),
          dryRun,
          now,
        });
        for (const entry of result.placed) {
          out(
            `  placed    ${entry.student}  ${entry.pages} page(s)` +
              (entry.variant ? `  variant ${entry.variant}` : "") +
              (entry.replaced ? "  (replaced an earlier scan)" : "") +
              (entry.match === "close"
                ? "  (close spelling — check)"
                : entry.match === "partial"
                  ? "  (one word of the name — check)"
                  : entry.match === "words"
                    ? "  (by its words)"
                    : ""),
          );
        }
        const close = result.placed.filter((entry) => entry.match === "close").length;
        if (close) out(`  ${close} placed on a close spelling of the name — marked match: close in the plan; check those first`);
        const partial = result.placed.filter((entry) => entry.match === "partial").length;
        if (partial) out(`  ${partial} placed on one word of the name — marked match: partial in the plan; check those too`);
        if (result.unchanged.length) out(`  unchanged ${result.unchanged.length} already placed from the same pages`);
        if (result.skipped) out(`  skipped   ${result.skipped} page range(s) marked skip`);
        for (const problem of result.problems) {
          out(`  WAITING   ${problem.file}${problem.pages ? ` pages ${problem.pages}` : ""}: ${problem.problem}`);
        }
        if (dryRun) {
          out("\n--dry-run: nothing written.");
          break;
        }
        if (result.submissions.length) {
          for (const path of workspace.store.write(basename(courseDir), { submissions: result.submissions as never[] })) {
            out(`wrote ${relative(root, path)}`);
          }
        }
        out(`wrote ${place.plan}`);
        for (const carry of carries) {
          if (!result.placed.some((entry) => entry.student === carry.student)) continue;
          if (carryTranscript(carry.from, place, carry.student)) {
            out(`carried the transcript read off this paper to ${carry.student} — \`scans record\` records it`);
            result.transcripts = result.transcripts.filter((student) => student !== carry.student);
          }
        }
        if (result.transcripts.length) {
          out(`\n${result.transcripts.length} transcript(s) to fill: ${join(place.base, "<STUDENT>", "transcript.yaml")}`);
        }
        if (result.problems.length) out("The papers marked WAITING stay in the plan with their problem written beside them.");
        break;
      }

      // record
      const submitted = new Set(
        (bundle.submissions as any[])
          .filter((entry) => entry.assessment_id === assessmentId)
          .map((entry) => entry.student_id as string),
      );
      const result = recordTranscripts({ place, assessmentId, items, submitted, now });
      for (const student of result.recorded) out(`  recorded  ${student}`);
      for (const entry of result.incomplete) {
        const shown = entry.unread.slice(0, 5).join(", ");
        out(`  unread    ${entry.student}: ${entry.unread.length} question(s) — ${shown}${entry.unread.length > 5 ? ", …" : ""}`);
      }
      for (const entry of result.invalid) out(`  REFUSED   ${entry.student}: ${entry.problem}`);
      if (result.low.length) {
        out(`\n${result.low.length} answer(s) read with low confidence — look at these first:`);
        for (const entry of result.low) out(`  ${entry.student}  ${entry.item}${entry.page ? `  p.${entry.page}` : ""}`);
      }
      if (result.blank) out(`${result.blank} question(s) left blank.`);
      if (dryRun) {
        out("\n--dry-run: nothing written.");
        break;
      }
      if (!result.responses.length) break;
      for (const path of workspace.store.write(basename(courseDir), { item_responses: result.responses as never[] })) {
        out(`wrote ${relative(root, path)}`);
      }
      out(
        `\nEvery response is marked approval: draft. Next: \`score-items ${runId}\` for the choice ` +
          "items, then /grade-batch for the written ones.",
      );
      break;
    }

    /**
     * An exam that already exists, read into the course: see src/paper-import.ts.
     *
     * The papers and the key are copied to where they belong in the
     * assessment's folder when they are given from elsewhere; a re-import reads
     * them from there. The items are derived and written marked `approval:
     * draft`, the papers registered as Documents, and — for an exam the course
     * has no record of — the assessment itself is written as a draft with the
     * claims only the professor can make (weight, outcomes) left empty.
     */
    case "defence": {
      // An oral defence of a homework fork: see src/defence.ts. `prepare` is
      // the pane's half (no model); `code` and `questions` are the session's,
      // through /defend-submission.
      const sub = rest[0] ?? "";

      if (sub === "batch") {
        // DEF-6: recordings uploaded afterwards, a whole defence each. Plan
        // (lengths read here, students matched, the cost on every provider —
        // nothing sent), apply (filed as each student's Q0, with the consent
        // the professor confirms), transcribe (only with --confirm).
        const step = rest[1] ?? "";
        const batchRun = rest[2];
        const batchAssessment = flag("assessment");
        if (!["plan", "apply", "transcribe"].includes(step) || !batchRun || !batchAssessment) {
          console.error(
            "usage: defence batch plan RUN --assessment A [--json]\n" +
              "       defence batch apply RUN --assessment A --consent-confirmed\n" +
              "       defence batch transcribe RUN --assessment A [--connection NAME] [--confirm]",
          );
          process.exit(2);
        }
        const bundle = forRun(batchRun);
        const assessment = (bundle.assessments as any[]).find(
          (entry) => entry.assessment_id === batchAssessment && entry.course_version_id === batchRun,
        );
        if (!assessment) throw new Error(`${batchRun} has no assessment ${batchAssessment}`);
        const base = submissionsDir(flag("submissions-dir"));
        refuseInsideRepo(base, root);
        const inbox = recordingsInbox(base, batchRun);
        const enrolled = new Set(enrolledIn(bundle, batchRun).map((entry) => entry.student_id as string));
        const submissionOf = (student: string) =>
          (bundle.submissions as any[])
            .filter((entry) => entry.assessment_id === batchAssessment && entry.student_id === student)
            .sort((a, b) => (b.attempt ?? 1) - (a.attempt ?? 1))[0];

        if (step === "plan") {
          const directory = rosterDir(flag("roster-dir"));
          let salt: Buffer | null = null;
          try {
            salt = loadSalt(directory, { create: false });
          } catch {
            salt = null;
          }
          const plan = planRecordings({
            inbox,
            runId: batchRun,
            assessmentId: batchAssessment,
            store: RosterStore.load(directory),
            salt,
            enrolled,
          });
          for (const entry of plan.entries) {
            if (entry.student && !submissionOf(entry.student)) {
              entry.problem = `${entry.student} has no submission for ${batchAssessment}: the defence belongs to one`;
              delete entry.student;
            }
          }
          writeRecordingPlan(inbox, plan);
          const length = planLength(plan);
          const costs = costTable(length.seconds);
          if (args.includes("--json")) {
            out({ plan, length, costs });
            break;
          }
          out(`${plan.entries.length} recording(s) in ${inbox}`);
          for (const entry of plan.entries) {
            const minutes = entry.seconds === null ? "length unknown" : `${(entry.seconds / 60).toFixed(1)} min`;
            out(
              `  ${entry.file}  ${minutes}  ` +
                (entry.filed ? `filed: ${entry.filed}` : entry.skip ? `skip: ${entry.skip}` : entry.student ? `${entry.student}${entry.match ? ` (match: ${entry.match})` : ""}` : `UNPLACED — ${entry.problem}`),
            );
          }
          out(
            `\n${(length.seconds / 60).toFixed(1)} minutes in ${length.files} placed recording(s)` +
              (length.unknown ? `, ${length.unknown} of them of a length that could not be read` : "") +
              (length.unplaced ? `; ${length.unplaced} unplaced (${(length.unplacedSeconds / 60).toFixed(1)} min more once placed)` : "") +
              ". Nothing has been sent.",
          );
          if (!costs.length) out("No transcription connection is configured: `ainar connections add NAME --type transcription …`.");
          for (const line of costs) {
            out(
              `  ${line.default ? "*" : " "} ${line.connection.padEnd(16)} ${line.provider} ${line.model}  ` +
                (line.local ? "on this machine, free" : line.cost === null ? "no price set" : `about $${line.cost.toFixed(2)}`),
            );
          }
          out(`\nPlace any unplaced one with \`student:\` in ${planFile(inbox)}, then: defence batch apply ${batchRun} --assessment ${batchAssessment} --consent-confirmed`);
          break;
        }

        const plan = readRecordingPlan(inbox);
        if (!plan || plan.assessment !== batchAssessment) {
          throw new Error(`no plan for ${batchAssessment}: defence batch plan ${batchRun} --assessment ${batchAssessment}`);
        }

        if (step === "apply") {
          if (!args.includes("--consent-confirmed")) {
            throw new Error(
              "--consent-confirmed: say that every student in this batch agreed to be recorded. It is written as each one's consent.",
            );
          }
          const described = describeTranscription();
          const statement = batchStatement(consentStatement(described));
          const at = new Date().toISOString();
          mkdirSync(join(inbox, "done"), { recursive: true });
          let filed = 0;
          for (const entry of plan.entries) {
            if (entry.filed || entry.skip || !entry.student) continue;
            const submission = submissionOf(entry.student);
            if (!submission) {
              entry.problem = `${entry.student} has no submission for ${batchAssessment}`;
              continue;
            }
            const place = defencePlace(base, root, batchRun, batchAssessment, entry.student);
            const ids = { submission_id: submission.submission_id, assessment_id: batchAssessment, student_id: entry.student };
            const session = readSession(place.session);
            if (!session?.consent?.agreed || session.consent.withdrawn_at) {
              recordConsent(place, ids, { agreed: true, at, statement, provider: described?.name ?? null });
            }
            const pin = readPin(place.pin);
            ensureWholeDefence(place.questions, ids, { url: submission.url ?? "", commit: pin?.commit ?? "" });
            const from = join(inbox, entry.file);
            const { answer } = saveAnswer({
              place,
              ids,
              questionId: WHOLE_DEFENCE,
              bytes: readFileSync(from),
              mime: RECORDING_TYPES[extname(entry.file).toLowerCase()]!,
              seconds: entry.seconds,
            });
            renameSync(from, join(inbox, "done", entry.file));
            entry.filed = `${entry.student} ${WHOLE_DEFENCE} take ${answer.take}`;
            filed += 1;
            out(`  filed ${entry.file} → ${entry.filed}`);
          }
          writeRecordingPlan(inbox, plan);
          const waiting = plan.entries.filter((entry) => !entry.filed && !entry.skip);
          out(`\nfiled ${filed}; ${waiting.length} still unplaced or refused${waiting.length ? `: ${waiting.map((e) => e.file).join(", ")}` : ""}`);
          out(`Next: defence batch transcribe ${batchRun} --assessment ${batchAssessment} — it says what it costs before anything is sent.`);
          break;
        }

        // transcribe
        const due: { student: string; place: ReturnType<typeof defencePlace>; answer: any }[] = [];
        for (const student of new Set(plan.entries.filter((entry) => entry.filed).map((entry) => entry.filed!.split(" ")[0]!))) {
          const place = defencePlace(base, root, batchRun, batchAssessment, student);
          for (const answer of readSession(place.session)?.answers ?? []) {
            if (answer.question_id === WHOLE_DEFENCE && !answer.transcript && !answer.withdrawn) due.push({ student, place, answer });
          }
        }
        if (!due.length) {
          out("every filed recording already has a transcript");
          break;
        }
        const seconds = due.reduce((sum, entry) => sum + (entry.answer.seconds ?? 0), 0);
        // The quote comes from the configuration alone, so it is shown even
        // while the key is missing; the key is needed only to send.
        const lines = costTable(seconds);
        const chosen = flag("connection")
          ? lines.find((line) => line.connection === flag("connection"))
          : lines.find((line) => line.default) ?? (lines.length === 1 ? lines[0] : undefined);
        if (!chosen) {
          throw new Error(
            lines.length
              ? `which connection? --connection ${lines.map((line) => line.connection).join(" | ")}`
              : "no transcription connection is configured: `ainar connections add NAME --type transcription …`",
          );
        }
        out(
          `${due.length} recording(s), ${(seconds / 60).toFixed(1)} min, through ${chosen.connection} (${chosen.provider} ${chosen.model}): ` +
            (chosen.local ? "on this machine, free" : chosen.cost === null ? "no price set for this connection" : `about $${chosen.cost.toFixed(2)}`),
        );
        if (!args.includes("--confirm")) {
          let ready = "";
          try {
            configFromRegistry(chosen.connection);
          } catch (error) {
            ready = ` Before it can: ${(error as Error).message}`;
          }
          out(`Nothing has been sent. Add --confirm to send ${chosen.local ? "them to the local server" : `them to ${chosen.connection}`}.${ready}`);
          break;
        }
        const { config } = configFromRegistry(chosen.connection);
        const transcribe = transcriber(config);
        const languages = ((bundle.course as any).language ?? []) as string[];
        for (const entry of due) {
          const done = await transcribeTake({
            place: entry.place,
            answer: entry.answer,
            transcribe,
            language: languages.length === 1 ? languages[0] : null,
          });
          out(
            `  ${entry.student}: ` +
              (done.transcript
                ? `${done.transcript.segments.length} segment(s)${done.transcript.speakers?.unclear ? " — say which voice is yours on the desk" : ""}`
                : `failed — ${done.error}`),
          );
        }
        out(`\nThen, per student: /defend-submission ${batchAssessment} ${batchRun} STUDENT — propose the grade`);
        break;
      }

      if (sub === "fork") {
        // A fork the student brought in person, not handed in through Canvas.
        // The link goes onto their submission for the homework, or onto a new
        // one under the id the grade sheet gives it, so the sheet's next sync
        // adopts it rather than calling it a submission from elsewhere.
        const forkRun = rest[1];
        const forkAssessment = flag("assessment");
        const forkStudent = flag("student");
        const given = flag("url");
        const clear = args.includes("--clear");
        // No link at all: the student defends in person and nothing was handed
        // in anywhere. The desk needs a submission to file the recording under.
        const inPerson = args.includes("--in-person");
        if (!forkRun || !forkAssessment || !forkStudent || (!given && !clear && !inPerson)) {
          console.error("usage: defence fork RUN --assessment A --student S (--url https://github.com/OWNER/REPO | --in-person | --clear)");
          process.exit(2);
        }
        const bundle = forRun(forkRun);
        const assessment = (bundle.assessments as any[]).find(
          (entry) => entry.assessment_id === forkAssessment && entry.course_version_id === forkRun,
        );
        if (!assessment) throw new Error(`${forkRun} has no assessment ${forkAssessment}`);
        if (!enrolledIn(bundle, forkRun).some((entry) => entry.student_id === forkStudent)) {
          throw new Error(`${forkStudent} is not enrolled in ${forkRun}`);
        }
        const courseId = (bundle.course as any).course_id as string;
        const courseDir = join(root, "courses", courseId);
        const submission = (bundle.submissions as any[])
          .filter((entry) => entry.assessment_id === forkAssessment && entry.student_id === forkStudent)
          .sort((a, b) => (b.attempt ?? 1) - (a.attempt ?? 1))[0];
        if (clear) {
          if (!submission?.url) {
            out(`${forkStudent} has no fork link for ${forkAssessment}`);
            break;
          }
          workspace.store.edit(courseId, "submissions", new Map([[submission.submission_id, (node: any) => node.delete("url")]]));
          out(`${submission.submission_id}: fork link removed`);
          break;
        }
        if (inPerson && !given) {
          const kept = recordInPersonSubmission(root, bundle, forkRun, forkAssessment, forkStudent, workspace.store);
          if (!kept.created) {
            out(`${kept.submission_id}: already recorded — the defence goes under it`);
            break;
          }
          for (const path of kept.written) out(`wrote ${relative(root, path)}`);
          out(`${kept.submission_id}: in person, no link`);
          break;
        }
        const url = repoUrl(given!);
        if (submission) {
          workspace.store.setFields(courseId, "submissions", new Map([[submission.submission_id, { url }]]));
          out(`${submission.submission_id}: fork ${url}`);
        } else {
          const id = pulledSubmissionId(forkStudent, forkAssessment);
          for (const path of workspace.store.write(basename(courseDir), {
            submissions: [
              {
                submission_id: id,
                assessment_id: forkAssessment,
                student_id: forkStudent,
                url,
                status: "submitted",
                note: "Fork brought to the professor, not handed in through Canvas",
                extensions: { source: "fork" },
              },
            ] as never[],
          })) {
            out(`wrote ${relative(root, path)}`);
          }
          out(`${id}: fork ${url} — no hand-in time, so a defence clones the fork as it is now`);
        }
        out(`Next: Start defence in the Students view, or defence prepare ${forkRun} --assessment ${forkAssessment} --student ${forkStudent}`);
        break;
      }

      if (sub === "mark") {
        // The professor's word on the defence, as a fact on the submission —
        // the pane's Defended / Not defended toggle, or said in chat. Nothing
        // private is read: whether a defence was recorded here does not matter.
        const markRun = rest[1];
        const markAssessment = flag("assessment");
        const markStudent = flag("student");
        const outcome = (flag("outcome") ?? "").replace("-", "_");
        const markCriteria = (flag("criterion") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
        const allowed = markCriteria.length ? ["confirmed", "partly", "not_confirmed", "clear"] : ["defended", "not_defended", "clear"];
        if (!markRun || !markAssessment || !markStudent || !allowed.includes(outcome)) {
          console.error(
            "usage: defence mark RUN --assessment A --student S --outcome defended|not_defended|clear\n" +
              "       defence mark RUN --assessment A --student S --criterion C[,C…] --outcome confirmed|partly|not_confirmed|clear [--score N]",
          );
          process.exit(2);
        }
        const bundle = forRun(markRun);
        const submission = (bundle.submissions as any[])
          .filter((entry) => entry.assessment_id === markAssessment && entry.student_id === markStudent)
          .sort((a, b) => (b.attempt ?? 1) - (a.attempt ?? 1))[0];
        if (!submission) throw new Error(`${markStudent} has no submission for ${markAssessment}: the defence belongs to one`);
        const id = submission.submission_id as string;

        if (markCriteria.length) {
          // Criterion by criterion, against the homework's own rubric: the
          // word changes the mark (src/defence-check.ts), the written mark
          // stays in the evaluation's history, and `clear` puts it back.
          const markScore = flag("score");
          const score = markScore == null ? null : Number(markScore);
          if (score != null && !Number.isFinite(score)) throw new Error(`--score takes a number, not ${markScore}`);
          const run = runById(bundle).get(markRun) as { timezone?: string; instructors?: string[] } | undefined;
          const checked = checkDefence({
            bundle,
            submission,
            marks: markCriteria.map((criterion) => ({ criterion, outcome: outcome as any, score })),
            by: flag("by") ?? run?.instructors?.[0] ?? "",
            at: decidedAt(run?.timezone),
          });
          const courseDir = join(root, "courses", (bundle.course as any).course_id);
          if (checked.evaluations.length) {
            for (const path of workspace.store.write(basename(courseDir), { evaluations: checked.evaluations as never[] })) {
              out(`wrote ${relative(root, path)}`);
            }
            recordDecisions((bundle.course as any).course_id, checked.evaluations, "defence mark");
            // A record edited where it was written by hand keeps a key the new
            // one leaves out, so what `clear` took away is deleted by name.
            workspace.store.edit((bundle.course as any).course_id, "evaluations", new Map(
                checked.evaluations.map((evaluation: any) => [
                  evaluation.evaluation_id,
                  (node: any) => {
                    if (!evaluation.professor_decision && node.has("professor_decision")) node.delete("professor_decision");
                    if (!evaluation.extensions) {
                      if (node.has("extensions")) node.delete("extensions");
                      return;
                    }
                    for (const key of ["history", "decided_via"]) {
                      if (!(key in evaluation.extensions) && node.hasIn(["extensions", key])) node.deleteIn(["extensions", key]);
                    }
                    if (node.hasIn(["professor_decision", "defence"]) && !evaluation.professor_decision?.defence) {
                      node.deleteIn(["professor_decision", "defence"]);
                    }
                  },
                ]),
              ),
            );
          }
          if (checked.removed.length) workspace.store.remove(basename(courseDir), "evaluations", checked.removed);
          for (const line of checked.said) out(`  ${line}`);
          if (checked.evaluations.length || checked.removed.length) {
            const evidence = deriveEvidence(forRun(markRun), markRun, { list: false });
            if (evidence.errors.length) out(`evidence not derived — validation failed: ${evidence.errors.join("; ")}`);
          }
          break;
        }
        const { written } = workspace.store.edit(
          (bundle.course as any).course_id,
          "submissions",
          new Map([[id, (node: any) => (outcome === "clear" ? node.delete("defence") : node.set("defence", outcome))]]),
        );
        out(
          outcome === "clear"
            ? `${id}: defence cleared`
            : `${id}: ${outcome === "defended" ? "defended" : "not defended"}`,
        );
        if (written.length) out(`  in ${written.map((path) => relative(root, path)).join(", ")}`);
        break;
      }

      const runId = rest[1];
      const assessmentId = flag("assessment");
      const studentId = flag("student");
      if (!["prepare", "code", "questions", "session", "transcribe", "replay", "evidence", "grade"].includes(sub) || !runId || !assessmentId || !studentId) {
        console.error(
          "usage: defence prepare RUN --assessment A --student S [--refresh]\n" +
            "       defence code RUN --assessment A --student S\n" +
            "       defence questions RUN --assessment A --student S --from FILE.json [--append | --force]\n" +
            "       defence session RUN --assessment A --student S [--json]\n" +
            "       defence replay RUN --assessment A --student S [--json]\n" +
            "       defence evidence RUN --assessment A --student S\n" +
            "       defence grade RUN --assessment A --student S --from FILE.json [--by MODEL] [--workflow-version V]\n" +
            "       defence transcribe RUN --assessment A --student S [--question Q] [--all] [--connection NAME]",
        );
        process.exit(2);
      }
      const bundle = forRun(runId);
      const base = submissionsDir(flag("submissions-dir"));
      refuseInsideRepo(base, root);
      const assessment = (bundle.assessments as any[]).find(
        (entry) => entry.assessment_id === assessmentId && entry.course_version_id === runId,
      );
      if (!assessment) throw new Error(`${runId} has no assessment ${assessmentId}`);
      const submission = (bundle.submissions as any[])
        .filter((entry) => entry.assessment_id === assessmentId && entry.student_id === studentId)
        .sort((a, b) => (b.attempt ?? 1) - (a.attempt ?? 1))[0];
      if (!submission) throw new Error(`${studentId} has no submission for ${assessmentId}`);
      const place = defencePlace(base, root, runId, assessmentId, studentId);

      if (sub === "prepare") {
        if (!submission.url) {
          throw new Error(
            `${submission.submission_id} has no handed-in link. ` +
              `\`lms import-submissions ${runId} --assessment ${assessmentId} --target canvas-api\` fills it from Canvas.`,
          );
        }
        const previous = readPin(place.pin);
        const pin = await cloneAtHandIn({
          url: submission.url,
          repoDir: place.repo,
          submittedAt: submission.submitted_at,
          refresh: args.includes("--refresh"),
          previous,
        });
        writePin(place.pin, pin);
        out(`${pin === previous ? "already cloned" : "cloned"} ${pin.url}`);
        out(
          `  at ${pin.commit.slice(0, 7)} — ` +
            (pin.pinned_by === "submitted_at"
              ? `the last commit before the hand-in (${submission.submitted_at})`
              : `the head of the default branch; ${pin.note ?? "the submission has no time"}`),
        );
        if (pin.head !== pin.commit) out(`  the fork has moved on since, to ${pin.head.slice(0, 7)}`);
        const drafted = readDefence(place.questions);
        out(
          drafted?.questions?.length
            ? `${drafted.questions.length} question(s) already drafted: ${relative(root, place.questions)}`
            : `Next: /defend-submission ${assessmentId} ${runId} ${studentId}`,
        );
        break;
      }

      if (sub === "evidence" || sub === "grade") {
        // DEF-5: the proposed grade from the defence. `evidence` is what the
        // session's model reads; `grade --from` checks what it proposes and
        // writes it as suggested Evaluations on the homework's submission.
        const session = readSession(place.session);
        const questions = readDefence(place.questions)?.questions ?? [];
        const rubric = allRubrics(bundle).get(assessment.rubric_id ?? "") ?? assessment.rubric;
        const criteria = (rubric?.criteria ?? []) as any[];
        if (!criteria.length) throw new Error(`${assessmentId} has no rubric: a defence is graded against its criteria`);
        if (!session?.consent?.agreed) throw new Error("no recorded consent for this defence: there is nothing that may be graded");
        if (sub === "evidence") {
          out(defenceEvidence({ title: assessment.title, assessmentId, studentId, criteria, questions, session }));
          break;
        }
        const from = flag("from");
        if (!from) {
          throw new Error(
            '--from FILE.json: {"criteria": [{"criterion_id", "score", "confidence", "comment", ' +
              '"evidence": [{"question": "Q2", "take": 1, "at": 12.3, "quote": "..."} or {"path": "train.py", "lines": "3-4"}]}]}',
          );
        }
        const pin = readPin(place.pin);
        const files = pin && existsSync(place.repo) ? collectCode(place.repo).files : [];
        const { proposed, notes } = checkDefenceGrade(JSON.parse(readFileSync(from, "utf-8")), {
          criteria,
          session,
          files,
          sourceRef: (audio) => `private://submissions/${runId}/${assessmentId}/${studentId}/defence/${audio}`,
        });
        for (const note of notes) out(`  ${note}`);
        if (!proposed.length) throw new Error("no usable grade was proposed; nothing was written");
        const { evaluations, decided } = defenceEvaluations({
          proposed,
          submission_id: submission.submission_id,
          student_id: studentId,
          existing: bundle.evaluations as any[],
          provenance: {
            produced_by: "/defend-submission",
            model_id: flag("by") ?? null,
            workflow_version: flag("workflow-version") ?? null,
            created_at: decidedAt((runById(bundle).get(runId) as { timezone?: string })?.timezone),
            input_refs: [submission.submission_id, `private://submissions/${runId}/${assessmentId}/${studentId}/defence/session.yaml`, ...(pin ? [`${pin.url}@${pin.commit}`] : [])],
          },
        });
        for (const id of decided) out(`  ${id}: already decided by the professor — left as it is`);
        if (!evaluations.length) {
          out("nothing to write: every criterion proposed is already decided");
          break;
        }
        const courseDir = join(root, "courses", (bundle.course as { course_id: string }).course_id);
        const [written] = workspace.store.write(basename(courseDir), { evaluations });
        out(`wrote ${evaluations.length} suggested evaluation(s), status: suggested: ${relative(root, written!)}`);
        for (const row of evaluations) {
          out(`  ${row.criterion_id}  ${row.ai_suggestion.score}  (${row.ai_suggestion.evidence.length} citation(s))  ${row.evaluation_id}`);
        }
        out(`Check them: ainar validate ${(bundle.course as { course_id: string }).course_id}`);
        break;
      }

      if (sub === "replay") {
        // The whole exchange in order, for an appeal: consent, each question
        // and why it came, the professor's overrides, and what was said.
        const entries = replay(readSession(place.session), readDefence(place.questions)?.questions ?? []);
        if (args.includes("--json")) {
          out(entries);
          break;
        }
        out(`${assessment.title} (${assessmentId}) — ${studentId}, oral defence, as it happened`);
        if (!entries.length) out("nothing recorded yet");
        for (const entry of entries) out(`\n${entry.at}  ${entry.text}`);
        break;
      }

      if (sub === "session") {
        // What was asked and what the student said, for a follow-up or a grade.
        // Reads the private folder; writes nothing.
        const drafted = readDefence(place.questions);
        const session = readSession(place.session);
        if (args.includes("--json")) {
          out({ questions: drafted?.questions ?? [], answers: session?.answers ?? [] });
          break;
        }
        out(`${assessment.title} (${assessmentId}) — ${studentId}, oral defence`);
        if (!drafted?.questions?.length) out("no questions drafted yet");
        for (const question of drafted?.questions ?? []) {
          out(`\n${question.id}${question.follows ? ` (follows ${question.follows})` : ""}: ${question.text}`);
          if (question.criterion_id) out(`  criterion ${question.criterion_id}`);
          const takes = (session?.answers ?? []).filter((answer) => answer.question_id === question.id);
          if (!takes.length) out("  not answered");
          for (const take of takes) {
            const heard = take.transcript;
            out(`  take ${take.take}, ${take.seconds ?? "?"}s${heard ? ` (${heard.provider} ${heard.model})` : ""}:`);
            if (!heard) out(`    no transcript${take.error ? `: ${take.error}` : " yet"}`);
            if (heard?.speakers?.unclear) out(`    VOICES UNCLEAR — not the student's for certain: ${heard.speakers.note ?? ""}`);
            else if (heard?.speakers?.method === "assumed") out(`    (${heard.speakers.note ?? "voices not separated"})`);
            for (const segment of heard?.segments ?? []) {
              const who =
                segment.speaker === "professor" ? "PROFESSOR " : segment.speaker === "assistant" ? "ASSISTANT " : segment.speaker === "unknown" ? "OTHER VOICE " : "";
              out(
                `    [${segment.start.toFixed(1)}s] ${who}${segment.text}` +
                  (segment.confidence === "low" ? "  (LOW CONFIDENCE — listen to it)" : ""),
              );
            }
          }
        }
        break;
      }

      if (sub === "transcribe") {
        // Takes without a transcript, or every take with --all, through the
        // configured transcription connection. It writes the private folder, so
        // it is the pane's or the professor's to run, not the sandboxed session's.
        const session = readSession(place.session);
        if (!session?.answers.length) throw new Error(`nothing recorded for ${studentId} on ${assessmentId}`);
        const questions = new Map((readDefence(place.questions)?.questions ?? []).map((q) => [q.id, q]));
        const only = flag("question");
        const due = session.answers.filter(
          (answer) => (!only || answer.question_id === only) && (args.includes("--all") || !answer.transcript),
        );
        if (!due.length) {
          out("every take already has a transcript; --all transcribes them again");
          break;
        }
        const { config, connection } = configFromRegistry(flag("connection"));
        const languages = ((bundle.course as any).language ?? []) as string[];
        const seconds = due.reduce((sum, answer) => sum + (answer.seconds ?? 0), 0);
        const price = estimate(config.pricePerMinute, seconds);
        out(
          `${due.length} take(s), ${Math.round(seconds)}s, through ${connection.name} ` +
            `(${config.provider} ${config.model})` +
            (price === null ? "" : `, about $${price.toFixed(2)}`),
        );
        const transcribe = transcriber(config);
        for (const answer of due) {
          const done = await transcribeTake({
            place,
            answer,
            transcribe,
            question: questions.get(answer.question_id),
            language: languages.length === 1 ? languages[0] : null,
          });
          const low = done.transcript?.segments.some((segment) => segment.confidence === "low");
          out(
            `  ${answer.question_id} take ${answer.take}: ` +
              (done.transcript
                ? `${done.transcript.segments.length} segment(s)${low ? ", some low confidence" : ""}`
                : `failed — ${done.error}`),
          );
        }
        break;
      }

      const pin = readPin(place.pin);
      if (!pin || !existsSync(place.repo)) {
        throw new Error(`not cloned yet: defence prepare ${runId} --assessment ${assessmentId} --student ${studentId}`);
      }
      const criteria = ((allRubrics(bundle).get(assessment.rubric_id ?? "") ?? assessment.rubric)?.criteria ?? []) as any[];
      const { files, unread } = collectCode(place.repo);

      if (sub === "code") {
        out(
          codeDigest({
            title: assessment.title,
            assessmentId,
            studentId,
            brief: briefText(root, bundle.documents as any[], assessment),
            criteria,
            pin,
            files,
            unread,
          }),
        );
        break;
      }

      // questions
      const from = flag("from");
      if (!from) throw new Error("--from FILE.json: {\"questions\": [{text, criterion_id, why, evidence: [{path, lines}]}]}");
      const existing = readDefence(place.questions);
      const append = args.includes("--append");
      if (append && !existing?.questions?.length) {
        throw new Error("--append adds to drafted questions, and there are none yet");
      }
      if (existing?.questions?.length && !append && !args.includes("--force")) {
        throw new Error(
          `${relative(root, place.questions)} already has ${existing.questions.length} question(s), ` +
            "which may carry the professor's edits. --append adds a follow-up; --force replaces them.",
        );
      }
      if (!append && readSession(place.session)?.answers.length) {
        throw new Error(
          "this student has already answered: replacing the questions would leave those answers " +
            "pointing at different ones. --append adds a follow-up instead.",
        );
      }
      const kept = append ? existing!.questions : [];
      const { questions: added, notes } = checkQuestions(
        JSON.parse(readFileSync(from, "utf-8")),
        criteria,
        files,
        kept,
      );
      if (!added.length) throw new Error(`${from} holds no questions; nothing was written`);
      const questions = [...kept, ...added];
      writeDefence(place.questions, {
        submission_id: submission.submission_id,
        assessment_id: assessmentId,
        student_id: studentId,
        repo: { url: pin.url, commit: pin.commit },
        drafted: {
          ...(flag("by") ? { by: flag("by") } : {}),
          at: decidedAt((runById(bundle).get(runId) as { timezone?: string })?.timezone),
          ...(unread.length ? { unread } : {}),
          ...(notes.length ? { notes } : {}),
        },
        questions,
      });
      out(
        (append ? `added ${added.length}, ` : "wrote ") +
          `${questions.length} question(s), each approval: draft: ${relative(root, place.questions)}`,
      );
      for (const note of notes) out(`  ${note}`);
      break;
    }

    case "paper": {
      // The printed question paper, from the record. Exists as a command so an
      // agent finds it in `--help` instead of reaching for headless Chrome,
      // which needs pipes a sandboxed session refuses — and every paper it
      // printed that way asked the professor to escalate. `printPaper` starts
      // no process at all.
      const assessmentId = rest[1];
      if (rest[0] !== "render" || !assessmentId) {
        console.error(
          "usage: paper render ASSESSMENT [--format pdf|docx|both] [--answers under-question|separate-sheet]\n" +
            "                    [--variant V] [--page a4|letter] [--pages N] [--out DIR] [--doc-id DOC-X] [--no-register]",
        );
        process.exit(1);
      }
      const report = await printPaper({
        assessmentId,
        root,
        store: workspace.store,
        rootSource: rootFlag ? "flag" : "cwd",
        format: (flag("format") ?? "both") as PaperFormat | "both",
        answers: (flag("answers") ?? "under-question") as AnswerLayout,
        out: flag("out") ?? null,
        docId: flag("doc-id") ?? null,
        register: !args.includes("--no-register"),
        variant: flag("variant") ?? null,
        pageSize: (flag("page") ?? null) as "a4" | "letter" | null,
        maxPages: flag("pages") ? Number(flag("pages")) : null,
      });
      for (const line of report.warnings) console.error(line);
      for (const line of report.lines) console.log(line);
      break;
    }

    case "import-paper": {
      const runId = rest[0];
      const assessmentId = flag("assessment");
      const given = flagList("paper");
      if (!runId || !assessmentId || !given.length) {
        console.error(
          "usage: import-paper RUN --assessment ASSESSMENT-ID --paper PAPER.md [--paper PAPER-B.md]\n" +
            "                    [--key KEY.md] [--title TEXT] [--type exam|quiz|…] [--dry-run]",
        );
        process.exit(2);
      }
      const bundle = forRun(runId);
      const run = runById(bundle).get(runId) as { timezone?: string };
      const courseId = (bundle.course as { course_id: string }).course_id;
      const courseDir = join(root, "courses", courseId);
      const now = decidedAt(run?.timezone);
      const dryRun = args.includes("--dry-run");
      const existing = (bundle.assessments as any[]).find((entry) => entry.assessment_id === assessmentId);
      if (existing && existing.course_version_id !== runId) {
        throw new Error(`${assessmentId} belongs to ${existing.course_version_id}, not ${runId}`);
      }
      if (!existing && !flag("title")) {
        throw new Error(`${runId} has no assessment ${assessmentId}; to record a new one, give it a --title as printed on the paper`);
      }

      const papers: { paper: Paper; from: string }[] = given.map((path) => {
        const from = resolve(path);
        return { paper: parsePaper(readText(from), path), from };
      });
      const keyPath = flag("key");
      const keyFrom = keyPath ? resolve(keyPath) : join(courseDir, paperFiles(assessmentId, null).key);
      const key = existsSync(keyFrom) ? parseKey(readFileSync(keyFrom, "utf-8")) : null;
      if (keyPath && !key) throw new Error(`${keyPath} does not exist`);

      const result = importPaper({ assessmentId, papers: papers.map((entry) => entry.paper), key, now });
      // What the paper does not say, a re-import keeps: the criterion a question
      // was linked to when its rubric was proposed, the concepts and outcome it
      // was tagged with. The paper owns the question; the course owns the rest.
      const before = new Map(
        (bundle.items as any[]).filter((item) => item.assessment_id === assessmentId).map((item) => [item.item_id, item]),
      );
      for (const item of result.items) {
        const previous = before.get(item.item_id);
        if (!previous) continue;
        for (const field of ["criterion_id", "outcome_id", "concepts", "difficulty", "role", "item_model_id", "marking_guidance"]) {
          const value = previous[field];
          const empty = value === undefined || value === null || (Array.isArray(value) && !value.length);
          if (!empty && item[field] === undefined) item[field] = value;
        }
      }
      for (const [variant, total] of result.totals) {
        const count = result.items.filter((item) => ((item.extensions as any).variant ?? "") === variant).length;
        out(`  ${variant ? `variant ${variant}` : "paper"}: ${count} question(s), ${total} mark(s)`);
      }
      for (const problem of result.problems) out(`  PROBLEM  ${problem}`);
      if (result.unkeyed.length) {
        out(`  NO KEY   ${result.unkeyed.join(", ")} — choice questions need the professor's answer before anything is written`);
      }
      if (result.noModelAnswer.length) {
        out(`  note     no model answer for ${result.noModelAnswer.join(", ")} — the rubric step will ask`);
      }
      if (existing && existing.maximum_score && result.totals.size) {
        const total = [...result.totals.values()][0]!;
        if (total !== existing.maximum_score) {
          out(`  note     the paper adds up to ${total}, the assessment says maximum_score ${existing.maximum_score}`);
        }
      }
      const kept = new Set(result.items.map((item) => item.item_id));
      const orphans = (bundle.items as any[]).filter((item) => item.assessment_id === assessmentId && !kept.has(item.item_id));
      if (orphans.length) {
        out(`  note     on record but not on these papers: ${orphans.map((item) => item.item_id).join(", ")} — remove them from items.yaml if the paper dropped them`);
      }
      if (result.problems.length || result.unkeyed.length) {
        out("\nNothing written.");
        process.exit(1);
      }
      if (dryRun) {
        out("\n--dry-run: nothing written.");
        break;
      }

      // The papers and the key, into the folder they belong in — every clash
      // checked before the first file is copied, so a refusal writes nothing.
      const moves: [string, string][] = [
        ...(key && keyPath ? [[keyFrom, paperFiles(assessmentId, null).key] as [string, string]] : []),
        ...papers.map(({ paper, from }) => [from, paperFiles(assessmentId, paper.variant).paper] as [string, string]),
      ];
      for (const [from, relativeTo] of moves) {
        const to = join(courseDir, relativeTo);
        if (resolve(to) !== from && existsSync(to) && readFileSync(to, "utf-8") !== readFileSync(from, "utf-8")) {
          throw new Error(
            `${relative(root, to)} already exists and differs from ${relative(root, from) || from} — ` +
              "edit the one in the assessment's folder and import it from there",
          );
        }
      }
      const place = (from: string, relativeTo: string): string => {
        const to = join(courseDir, relativeTo);
        if (resolve(to) === from) return to;
        mkdirSync(dirname(to), { recursive: true });
        writeFileSync(to, readFileSync(from));
        out(`wrote ${relative(root, to)}`);
        return to;
      };
      if (key && keyPath) place(keyFrom, paperFiles(assessmentId, null).key);
      const documents: Record<string, unknown>[] = [];
      for (const { paper, from } of papers) {
        const files = paperFiles(assessmentId, paper.variant);
        place(from, files.paper);
        const document: Record<string, unknown> = {
          document_id: files.documentId,
          approval: "draft",
          title: `${existing?.title ?? flag("title")} — question paper${paper.variant ? `, variant ${paper.variant}` : ""}`,
          storage_key: `courses/${courseId}/${files.paper}`,
          mime_type: "text/markdown",
          course_id: courseId,
          course_version_id: runId,
          created_at: now,
          generated_by: { produced_by: "ainar import-paper", input_refs: [assessmentId], created_at: now },
          extensions: { origin: "imported" },
        };
        stampDocument(document, root);
        documents.push(documentRecord(document));
      }

      const records: Record<string, Record<string, unknown>[]> = { items: result.items, documents };
      if (!existing) {
        const variants = papers.map((entry) => entry.paper.variant).filter(Boolean);
        records.assessments = [
          {
            assessment_id: assessmentId,
            approval: "draft",
            course_version_id: runId,
            title: flag("title"),
            type: flag("type") ?? "exam",
            maximum_score: [...result.totals.values()][0],
            // The professor's: what it is worth, and what it measures.
            weight: null,
            outcomes: [],
            delivery: "paper_exam",
            submission_type: ["pdf"],
            // One version: the paper is its instructions. With variants there is
            // no single paper to point at, and the Documents name themselves.
            ...(papers.length === 1 ? { instructions_document_id: documents[0]!.document_id } : {}),
            extensions: {
              ...(variants.length ? { paper: { variants } } : {}),
              provenance: { produced_by: "ainar import-paper", created_at: now },
            },
          },
        ];
      }
      for (const path of workspace.store.write(basename(courseDir), records as never)) out(`wrote ${relative(root, path)}`);
      out(
        `\nEverything written is approval: draft.${existing ? "" : " The weight and the outcomes are yours to fill in."}\n` +
          `Next: \`ainar validate ${courseId}\`, then the scans — \`scans plan ${runId} --assessment ${assessmentId}\`.`,
      );
      break;
    }

    // The resolved profile, for skills and for a professor asking "what does it assume?".
    // `--course` and `--term` add those layers; `layers` says which files said what.
    case "profile": {
      const resolved = resolveProfile({ root, courseId: flag("course"), term: flag("term") });
      out({ institution: resolved.profile.institution, institution_source: resolved.institutionSource, layers: resolved.layers, profile: resolved.profile });
      break;
    }

    case "roster": {
      const sub = rest[0] ?? "";
      const directory = rosterDir(flag("roster-dir"));

      if (sub === "status") {
        const store = RosterStore.load(directory);
        const inside = (resolve(directory) + sep).startsWith(resolve(root) + sep);
        out(`roster directory   ${directory}`);
        out(`inside the repo    ${inside ? "YES — MOVE IT" : "no"}`);
        out(`salt               ${existsSync(join(directory, "salt")) ? "present" : "not created yet"}`);
        out(`people known       ${Object.keys(store.people).length}`);
        // `runs` is the key `record()` writes. Python reads `versions` here and
        // so never prints this line; the bug is not worth carrying across.
        const runs = [
          ...new Set(Object.values(store.people).flatMap((person) => person.runs ?? [])),
        ].sort();
        if (runs.length) out(`course runs        ${runs.join(", ")}`);
        out("\nOverride the location with --roster-dir or the AINAR_ROSTER_DIR variable.");
        break;
      }

      /*
       * The subgroups, and how many are in each.
       *
       * Every other command that takes `--group` refuses a label this run does
       * not have, so this is the list to look at first. It counts active
       * students only — a subgroup everyone dropped out of shows as 0 rather
       * than disappearing, which is the more useful of the two.
       */
      if (sub === "groups") {
        const courseVersionId = flag("run") ?? flag("course-version");
        const bundle = courseVersionId ? forRun(courseVersionId) : onlyCourse();
        const resolvedRun = courseVersionId ?? soleRun(bundle);
        const labels = groupsOf(bundle, resolvedRun);
        if (!labels.length) {
          out(`${resolvedRun} has no subgroups: no enrollment or activity carries a group.`);
          break;
        }
        out(resolvedRun);
        const enrolled = enrollmentsOf(bundle, resolvedRun);
        for (const label of labels) {
          const active = enrolled.filter(
            (entry) =>
              entry.status === "active" &&
              ["student", "auditor"].includes(entry.role) &&
              String(entry.group ?? "").trim() === label,
          ).length;
          const meetings = (bundle.activities as any[]).filter(
            (activity) =>
              activity.course_version_id === resolvedRun &&
              String(activity.group ?? "").trim() === label,
          ).length;
          out(`  ${label.padEnd(16)} ${String(active).padStart(3)} active  ${meetings} meeting(s)`);
        }
        const ungrouped = enrolled.filter(
          (entry) =>
            entry.status === "active" &&
            ["student", "auditor"].includes(entry.role) &&
            !String(entry.group ?? "").trim(),
        ).length;
        if (ungrouped) out(`  ${"(no group)".padEnd(16)} ${String(ungrouped).padStart(3)} active`);
        break;
      }

      if (sub === "whois") {
        const studentId = rest[1];
        if (!studentId) throw new Error("usage: roster whois STUDENT-XXXXXX");
        const person = RosterStore.load(directory).whois(studentId);
        if (person === null) {
          console.error(`${studentId} is not in the local roster`);
          process.exit(1);
        }
        out(`PRIVATE — ${studentId}`);
        for (const key of ["name", "institutional_id", "email", "first_seen"] as const) {
          if (person[key]) out(`  ${key.padEnd(18)} ${person[key]}`);
        }
        if (person.runs?.length) out(`  ${"runs".padEnd(18)} ${person.runs.join(", ")}`);
        if (person.github) out(`  ${"github".padEnd(18)} ${person.github}`);
        break;
      }

      /*
       * The GitHub account a student works under, recorded once.
       *
       * The fork picker in the pane learns an account from a link a student
       * handed in; a course whose marks come off a sheet has no such link, so
       * this says it outright. It ties a pseudonym to a person, so it goes in
       * the roster store beside their name and never into `courses/`. The
       * sheet's GitHub column (`homework sheet --github-column`, or a sync's
       * `map.rows.github`) writes the same field.
       */
      if (sub === "github") {
        const studentId = rest[1];
        if (!studentId) throw new Error("usage: roster github STUDENT-XXXXXX [--login NAME | --clear]");
        const store = RosterStore.load(directory);
        const person = store.whois(studentId);
        if (person === null) {
          console.error(`${studentId} is not in the local roster — \`roster whois\` names the ones it holds`);
          process.exit(1);
        }
        const wanted = flag("login");
        if (wanted !== undefined) {
          const login = githubLogin(wanted);
          if (!login) throw new Error(`"${wanted}" is not a GitHub account — letters, digits and single hyphens, up to 39`);
          const taken = Object.entries(store.people).filter(
            ([other, entry]) => other !== studentId && typeof entry.github === "string" && entry.github.toLowerCase() === login.toLowerCase(),
          );
          person.github = login;
          out(`saved ${store.save()}`);
          out(`  ${studentId} github ${login}`);
          if (taken.length) {
            out(
              `  note   ${taken.map(([other]) => other).join(", ")} has the same account recorded; ` +
                "until one is corrected, its forks are offered to neither",
            );
          }
        } else if (flag("clear") !== undefined) {
          if (person.github) {
            delete person.github;
            out(`saved ${store.save()}`);
          }
          out(`  ${studentId} github —`);
        } else {
          out(`  ${studentId} github ${person.github ?? "— (record one with --login NAME)"}`);
        }
        break;
      }

      if (sub === "show") {
        const target = flag("out");
        // Checked before anything is read, so a bad path cannot first pull names
        // into memory and then fail.
        refuseInsideRepo(target, root);
        const courseVersionId = flag("run") ?? flag("course-version");
        const bundle = courseVersionId ? forRun(courseVersionId) : onlyCourse();
        const resolvedRun = courseVersionId ?? soleRun(bundle);
        const store = RosterStore.load(directory);
        const enrolled = enrollmentsOf(bundle, resolvedRun);
        const lines = [
          "PRIVATE — contains student identities. Do not paste into the repository,",
          "an issue tracker, or any shared document.",
          "",
          resolvedRun,
          "",
        ];
        for (const enrollment of enrolled) {
          const person = store.whois(enrollment.student_id) ?? {};
          const name = person.name ?? "(unknown — not in the local roster)";
          const institutional = person.institutional_id ?? "";
          const group = enrollment.group ? `  [${enrollment.group}]` : "";
          // Since an import marks departures rather than deleting them, this
          // list holds people who are no longer in the class. Saying which is
          // the difference between a class list and a list of everyone who was
          // ever on it.
          const status = enrollment.status === "active" ? "" : `  (${enrollment.status})`;
          lines.push(`  ${enrollment.student_id}  ${name}  ${institutional}${group}${status}`);
        }
        const active = enrolled.filter((entry) => entry.status === "active").length;
        lines.push(
          "",
          active === enrolled.length
            ? `${active} enrolled`
            : `${active} enrolled, ${enrolled.length - active} no longer active`,
        );
        const text = lines.join("\n");
        if (target) {
          mkdirSync(dirname(resolve(target)), { recursive: true });
          writeFileSync(resolve(target), text + "\n", { encoding: "utf-8" });
          out(`wrote ${resolve(target)}`);
        } else {
          out(text);
        }
        break;
      }

      /**
       * Reconcile one run's imported enrollments with the file, report, write.
       *
       * Shared by `import` and `sync`, which differ only in where the rows
       * came from and in whether absence means a drop.
       */
      const writeRoster = (
        bundle: ReturnType<typeof forRun>,
        resolvedRun: string,
        store: RosterStore,
        result: ImportResult,
        {
          groups,
          markDropped,
          presence = null,
          keepDropped = false,
          unsure = null,
        }: {
          groups: string[];
          markDropped: boolean;
          presence?: { source: string; today: string } | null;
          keepDropped?: boolean;
          unsure?: ReadonlySet<string> | null;
        },
      ): { merged: ReturnType<typeof reconcileEnrollments>; wrote: string | null } => {
        out(`  ${result.added.length} new to the roster, ${result.known.length} already known`);
        for (const note of result.skipped) out(`  skipped ${note}`);
        if (!result.enrollments.length) {
          console.error("\nnothing to write");
          process.exit(1);
        }

        // The course directory, where the loader reads enrollments.
        const courseId = (bundle.course as { course_id: string }).course_id;
        const courseDir = join(root, "courses", courseId);
        const path = join(courseDir, "enrollments.yaml");

        /*
         * A course taught to two sections is two CourseVersions with one `term`
         * between them, and they share this one file. Reconciling has to see
         * only the rows belonging to the run being imported, and writing has to
         * put the other run's rows back untouched.
         */
        const onDisk = readEnrollments(path);
        const mine = onDisk.filter((entry) => entry.course_version_id === resolvedRun);
        const others = onDisk.filter((entry) => entry.course_version_id !== resolvedRun);

        const merged = reconcileEnrollments(mine, result.enrollments, { groups, markDropped, presence, keepDropped, unsure });

        const say = (label: string, ids: string[]): void => {
          if (!ids.length) return;
          // Twenty, not five: these are the pseudonyms somebody acts on — whom
          // to add in Canvas, whose mark has nowhere to go — and a list cut at
          // five hid exactly the two a push could not deliver.
          const shown = ids.slice(0, 20).join(", ") + (ids.length > 20 ? ", …" : "");
          out(`  ${label.padEnd(19)}${String(ids.length).padStart(4)}  ${shown}`);
        };
        out("");
        if (groups.length) out(`  reconciling group(s): ${groups.join(", ")}`);
        say("newly enrolled", merged.arrived);
        say("marked dropped", merged.dropped);
        say("back from dropped", merged.returned);
        // The one number a professor should look at twice. An export that
        // covers only part of the class leaves the rest here rather than
        // dropping them, and saying so is how they find out the scope was
        // wrong before it becomes a grade nobody counted.
        say("absent, left active", merged.held);
        // Written on each of them as `lms`, which the Students tab shows by
        // their name: a removal from Canvas is no longer only this line.
        if (presence) {
          say(`newly not in ${presence.source}`, merged.missing);
          say(`back in ${presence.source}`, merged.back);
        }
        say("still dropped", merged.stillDropped);

        if (args.includes("--dry-run")) {
          out("\ndry run — nothing written");
          for (const enrollment of merged.enrollments.slice(0, 5)) {
            out(`  ${enrollment.student_id}  ${enrollment.status}  ${enrollment.group ?? ""}`);
          }
          if (merged.enrollments.length > 5) {
            out(`  … and ${merged.enrollments.length - 5} more`);
          }
          return { merged, wrote: null };
        }

        const written = [...others, ...merged.enrollments];
        const text = ENROLLMENTS_HEADER + dump({ enrollments: written });
        const saved = store.save();
        // The same class as before is no write at all: an hourly or daily sync
        // that found nothing must not leave the file touched (POL-12).
        // Line endings aside: a Windows checkout's CRLF copy is the same file.
        if (existsSync(path) && readFileSync(path, "utf-8").replace(/\r\n/g, "\n") === text.replace(/\r\n/g, "\n")) {
          out(`\n${relative(root, path).split(/[\\/]/).join("/")} unchanged`);
          out(`wrote ${saved}  (identities, outside the repository)`);
          return { merged, wrote: null };
        }
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text, { encoding: "utf-8" });
        const active = merged.enrollments.filter((entry) => entry.status === "active").length;
        out(
          `\nwrote ${relative(root, path).split(/[\\/]/).join("/")}  ` +
            `(${merged.enrollments.length} enrollments for ${resolvedRun}, ` +
            `${active} active, pseudonyms only)`,
        );
        out(`wrote ${saved}  (identities, outside the repository)`);

        const issues = validateLoaded(loadCourse(courseDir, root), { root });
        if (issues.errors.length) {
          console.error("\nthe course no longer validates:");
          for (const issue of issues.errors) console.error(`    ${describe(issue)}`);
          process.exit(1);
        }
        return { merged, wrote: relative(root, path).split(/[\\/]/).join("/") };
      };

      if (sub === "import") {
        const file = rest[1];
        if (!file) {
          throw new Error(
            "usage: roster import FILE.csv [--run RUN] [--group G] [--keep-absent] [--dry-run]",
          );
        }
        const courseVersionId = flag("run") ?? flag("course-version");
        const bundle = courseVersionId ? forRun(courseVersionId) : onlyCourse();
        const resolvedRun = courseVersionId ?? soleRun(bundle);

        const salt = loadSalt(directory);
        const store = RosterStore.load(directory);
        const rows = readRows(resolve(file), flag("delimiter"));
        const result = buildRoster(rows, {
          courseVersionId: resolvedRun,
          store,
          salt,
          idColumn: flag("id-column"),
          nameColumn: flag("name-column"),
          emailColumn: flag("email-column"),
          groupColumn: flag("group-column"),
          today: today(),
        });

        const chosen = Object.entries(result.columns)
          .filter(([, value]) => value)
          .map(([key, value]) => `${key}=${value}`)
          .join(", ");
        out(`Read ${rows.length} row(s) from ${file}`);
        out(`  columns: ${chosen}`);
        writeRoster(bundle, resolvedRun, store, result, {
          groups: flagList("group"),
          markDropped: !args.includes("--keep-absent"),
        });
        break;
      }

      /*
       * The same import, with Canvas as the export.
       *
       * Each Canvas course the run names is read, every student is placed — by
       * a recorded link, an identifier the roster holds, or their name — and
       * the rows go through `buildRoster` and `reconcileEnrollments` exactly as
       * a file's would. `roster-sync.ts` has the matching and why.
       *
       * Absence is NOT marked by default, unlike `import`: a Canvas course
       * routinely lacks someone the registrar lists — not yet added, or added
       * to the wrong shell — and a sync is run often, so `--drop-absent` is the
       * deliberate act.
       */
      if (sub === "sync") {
        const courseVersionId = flag("run") ?? flag("course-version");
        const bundle = courseVersionId ? forRun(courseVersionId) : onlyCourse();
        const resolvedRun = courseVersionId ?? soleRun(bundle);
        const run = runById(bundle).get(resolvedRun);
        if (!run) throw new Error(`no course run '${resolvedRun}' in this workspace`);
        const links = parseLinks(flagList("link"));

        const config = loadCanvasConfig(directory, {
          baseUrl: flag("canvas-url"),
          connection: flag("connection"),
          connectionsPath: flag("connections"),
        });
        const client = new CanvasClient(config, new FetchTransport());
        const sections = await readSections(client, run, flag("group") ?? null);

        const salt = loadSalt(directory);
        const store = RosterStore.load(directory);
        const enrolled = new Set(
          enrollmentsOf(bundle, resolvedRun)
            .filter((entry) => entry.status === "active" || entry.status === "dropped")
            .map((entry) => entry.student_id),
        );
        // POL-12: the harness's own sync, on its schedule. It adds who is new
        // and nothing else: a close spelling waits for the professor, nobody
        // is dropped, and a student they dropped stays dropped.
        const unattended = args.includes("--unattended");
        if (unattended && args.includes("--drop-absent")) throw new Error("--unattended never drops anyone; leave out --drop-absent");
        const matches = matchSections(sections, { store, salt, enrolled, links, run: resolvedRun, holdClose: unattended });
        // Said again with --link: no longer taken back.
        for (const student of links.values()) {
          const back = store.people[student]?.taken_back as Record<string, string> | undefined;
          if (back?.[resolvedRun]) delete back[resolvedRun];
        }

        out(`Canvas ${config.base_url} (from ${config.source})`);
        for (const section of sections) {
          out(`  ${(section.group ?? resolvedRun).padEnd(16)} course ${section.courseId.padEnd(8)} ${String(section.users.length).padStart(3)} student(s)`);
        }
        const count = (how: string) => matches.filter((match) => match.how === how).length;
        out(
          `  matched ${count("linked")} by recorded link, ${count("id")} by id, ` +
            `${count("name")} by name, ${count("close")} by a close spelling; ${count("new")} new`,
        );
        // The two lists a professor acts on. Pseudonym and Canvas id only: the
        // Canvas id is what `--link` takes and what Canvas's People page shows.
        for (const match of matches.filter((entry) => entry.how === "close")) {
          out(`  check   Canvas user ${match.canvasId} → ${match.student}  (close spelling, ${match.group ?? ""})`);
        }
        const unplaced = matches.filter((entry) => !entry.student);
        for (const match of unplaced) {
          out(`  left out Canvas user ${match.canvasId}${match.group ? ` in ${match.group}` : ""}: ${match.problem}`);
        }
        if (unplaced.length) {
          out("  settle one with --link CANVAS_USER_ID=STUDENT-XXXXXX (`roster whois` says who a pseudonym is)");
        }

        const result = buildRoster(syncRows(matches), {
          courseVersionId: resolvedRun,
          store,
          salt,
          idColumn: "id",
          nameColumn: "name",
          emailColumn: "email",
          groupColumn: "group",
          today: today(),
        });
        // After `buildRoster`, which is what creates the newcomers' entries.
        recordCanvasIds(matches, store);
        const held = matches.filter((match) => match.held);
        const { merged, wrote } = writeRoster(bundle, resolvedRun, store, result, {
          // Only the sections read can speak for who is absent from them.
          groups: sections.map((section) => section.group).filter((label): label is string => !!label),
          markDropped: !unattended && args.includes("--drop-absent"),
          presence: { source: "Canvas", today: today() },
          keepDropped: unattended,
          // A close spelling held back may well be the student it resembles:
          // not noted missing for it.
          unsure: new Set(held.map((match) => match.held!)),
        });
        if (unattended) {
          // One line the harness reads (server/scheduler.js): pseudonyms, Canvas ids, counts.
          out(
            "ainar-roster-sync: " +
              JSON.stringify({
                run: resolvedRun,
                wrote,
                added: merged.arrived,
                missing: merged.missing,
                back: merged.back,
                still_dropped: merged.stillDropped,
                held: held.map((match) => ({ canvas_id: match.canvasId, student: match.held, group: match.group })),
                left_out: matches.filter((match) => !match.student && !match.held && !match.takenBack).length,
                taken_back: matches.filter((match) => match.takenBack).length,
              }),
          );
        }
        break;
      }

      /*
       * Two presses on the class list, one per student (POL-12). Both are the
       * professor's word, held by the CLI (policy `roster.unadd`, `roster.remove`).
       *
       * `unadd` takes back a student a sync added: their row in this run goes,
       * and they are noted in the private roster as taken back, so the next
       * sync leaves them out until `--link` says who they are. Only a student
       * with nothing recorded against them yet: once there is work, it is a drop.
       *
       * `drop` marks a student `dropped`. Nothing is deleted.
       */
      if (sub === "unadd" || sub === "drop") {
        const runId = rest[1];
        const students = flagList("student").flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
        if (!runId || !students.length) throw new Error(`usage: roster ${sub} RUN --student STUDENT-X[,STUDENT-Y]`);
        for (const student of students) if (!/^STUDENT-[A-Z0-9]+$/.test(student)) throw new Error(`not a pseudonym: ${student}`);
        const bundle = forRun(runId);
        const courseId = (bundle.course as { course_id: string }).course_id;
        const courseDir = join(root, "courses", courseId);
        const path = join(courseDir, "enrollments.yaml");
        const onDisk = readEnrollments(path);
        const day = today();
        // For unadd: anything else in the course that names them — a submission, a mark, evidence.
        const { enrollments: kept, done, refused } =
          sub === "unadd"
            ? unaddStudents(onDisk, runId, students, JSON.stringify(Object.entries(bundle).filter(([name]) => name !== "enrollments")))
            : dropStudents(onDisk, runId, students, day);
        if (sub === "unadd" && done.length) {
          const store = RosterStore.load(directory);
          for (const student of done) {
            const person = store.people[student];
            if (person) person.taken_back = { ...((person.taken_back as Record<string, string>) ?? {}), [runId]: day };
          }
          store.save();
        }

        for (const line of refused) out(`  not ${sub === "unadd" ? "taken back" : "dropped"}  ${line}`);
        if (!done.length) {
          console.error(`\nnothing ${sub === "unadd" ? "taken back" : "dropped"}`);
          process.exit(1);
        }
        writeFileSync(path, ENROLLMENTS_HEADER + dump({ enrollments: kept }), { encoding: "utf-8" });
        out(`${sub === "unadd" ? "took back" : "dropped"} ${done.join(", ")} on ${runId}`);
        out(`wrote ${relative(root, path).split(/[\\/]/).join("/")}`);
        break;
      }

      console.error(`unknown roster subcommand '${sub}'\n`);
      console.error(HELP);
      process.exit(1);
    }

    /**
     * What a record must look like, read out of the validator's own schemas.
     *
     * Written because the alternative was watched happening: an agent asked to
     * start a course searched the filesystem for an unrelated workspace and
     * copied its files, then minted an identifier the model refuses. The shape
     * is derivable and now it is answerable.
     */
    case "schema": {
      const wanted = rest[0];
      const outDir = flag("out");

      if (outDir) {
        // The JSON Schema form, which is what Python's `schema` writes.
        const names = wanted ? [wanted] : SCHEMA_NAMES;
        let count = 0;
        for (const name of names) {
          const document = jsonSchemaFor(name);
          if (document === null) throw new Error(`${name} is not an entity`);
          const path = join(resolve(outDir), `${name}.schema.json`);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, JSON.stringify(document, null, 2) + "\n", { encoding: "utf-8" });
          count += 1;
        }
        out(`wrote ${count} schema file(s) to ${resolve(outDir)}`);
        break;
      }

      if (!wanted) {
        out("Entities. `schema <name>` for one of them:\n");
        out("  " + SCHEMA_NAMES.join("\n  "));
        break;
      }

      if (args.includes("--json")) {
        const document = jsonSchemaFor(wanted);
        if (document === null) throw new Error(`${wanted} is not an entity`);
        out(document);
        break;
      }

      out(shapeText(wanted));
      break;
    }

    /**
     * A course, or an offering of one, as files that already validate.
     *
     * Nothing is overwritten: a file that exists is reported and left alone.
     */
    case "new": {
      const what = rest[0];

      if (what === "course") {
        const courseId = rest[1];
        if (!courseId) throw new Error("usage: new course COURSE_ID [--title T]");
        const written = newCourse({
          root,
          courseId,
          title: flag("title"),
          credits: flag("credits") ? Number(flag("credits")) : undefined,
          department: flag("department"),
        });
        out(`Scaffolding ${courseId} in ${join(root, "courses", courseId)}`);
        for (const entry of written) {
          out(`  ${entry.created ? "created" : "skipped (exists)"} ${relative(root, entry.path).split(/[\\/]/).join("/")}`);
        }
        out(
          "\nNo offering yet, so this will not validate until you add one:\n" +
            `  new run ${courseId} <TERM> --start YYYY-MM-DD --end YYYY-MM-DD`,
        );
        break;
      }

      if (what === "run") {
        const courseId = rest[1];
        const term = rest[2];
        const start = flag("start");
        const end = flag("end");
        if (!courseId || !term || !start || !end) {
          throw new Error("usage: new run COURSE_ID TERM --start YYYY-MM-DD --end YYYY-MM-DD");
        }
        const written = newRun({ root, courseId, term, start, end });
        out(`Scaffolding offering ${courseId}-${term}`);
        for (const entry of written) {
          out(`  ${entry.created ? "created" : "skipped (exists)"} ${relative(root, entry.path).split(/[\\/]/).join("/")}`);
        }
        break;
      }

      console.error("usage: new course COURSE_ID  |  new run COURSE_ID TERM --start … --end …");
      process.exit(1);
    }

    /**
     * Publish a homework starter repository, or say what publishing would do.
     *
     * A plan by default and a push only with `--confirm`, which is the same
     * shape `publish` and `lms push` have and for the same reason: the outward
     * facing half of this belongs to a person, and the flag is where they say
     * so. The rules live in `src/homework.ts`; this is the seam.
     */
    case "sync": {
      // Every road to a service outside the run, in one vocabulary. The rules
      // are in `src/sync/`; this is argument parsing.
      const subcommand = rest[0];
      if (!subcommand || (!rest[1] && subcommand !== "help")) {
        console.error(
          "usage: sync list RUN | show RUN SYNC | plan RUN SYNC [flags] | run RUN SYNC [--confirm] | check RUN [SYNC]\n" +
            "       sync review RUN [SYNC] | confirm RUN SYNC (--all | --line N | --name X) [--to NAME]\n" +
            '       sync link RUN SYNC "Name as written=Name in class list" [--unlink] | migrate RUN [--dry-run]\n' +
            '       sync map RUN SYNC "Header=ASSESSMENT-…"',
        );
        process.exit(1);
      }
      // Flags `sync` reads itself; everything else is handed to the command a
      // sync delegates to — `--assessment`, `--group`, `--message`, `--by`.
      const own = new Set(["confirm", "dry-run", "line", "name", "to", "unlink", "links-dir", "root", "codes"]);
      const passthrough: string[] = [];
      for (let index = 0; index < args.length; index += 1) {
        const value = args[index]!;
        if (!value.startsWith("--")) continue;
        const name = value.slice(2);
        const takesValue = !BOOLEAN_FLAGS.has(name);
        if (!own.has(name)) passthrough.push(value, ...(takesValue && args[index + 1] !== undefined ? [args[index + 1]!] : []));
        if (takesValue) index += 1;
      }
      const code = await runSync(
        {
          subcommand,
          run: rest[1]!,
          sync: rest[2] ?? null,
          extra: rest.slice(3),
          confirm: args.includes("--confirm"),
          dryRun: args.includes("--dry-run"),
          json: args.includes("--json"),
          codes: args.includes("--codes"),
          all: args.includes("--all"),
          line: flag("line") ? Number(flag("line")) : null,
          name: flag("name") ?? null,
          to: flag("to") ?? null,
          unlink: args.includes("--unlink"),
          from: flag("from") ?? null,
          rosterDir: rosterDir(flag("roster-dir")),
          linksDir: flag("links-dir") ?? null,
          passthrough,
        },
        forRun(rest[1]!),
        root,
        {
          out,
          store: workspace.store,
          onWritten: (evaluations) =>
            recordDecisions((forRun(rest[1]!).course as { course_id: string }).course_id, evaluations, "sync run"),
        },
      );
      if (code) process.exit(code);
      break;
    }

    case "homework": {
      if (rest[0] === "sheet" || rest[0] === "sync") {
        await gradeSheet(rest[0], rest[1]);
        break;
      }
      if (rest[0] === "forks") {
        // Every public fork of each homework's starter repository, written
        // beside the run's submissions for the Students view to match against
        // the accounts students' links name (src/forks.ts). Reads GitHub,
        // records nothing in the course.
        const forksRun = rest[1];
        if (!forksRun) throw new Error("usage: homework forks RUN [--assessment ASSESSMENT_ID] [--activity] [--json]");
        const bundle = forRun(forksRun);
        const only = flag("assessment");
        const targets = (bundle.assessments as any[]).filter(
          (entry) => entry.course_version_id === forksRun && recordedRepo(entry) && (!only || entry.assessment_id === only),
        );
        if (!targets.length) {
          throw new Error(
            only
              ? `${only} records no starter repository (extensions.github.template_repo)`
              : `no assessment in ${forksRun} records a starter repository (extensions.github.template_repo)`,
          );
        }
        // A configured connection or `gh` when there is one — five thousand
        // reads an hour — and otherwise GitHub with no credential, which
        // the forks of a public repository need none of.
        const forced = flag("auth");
        const auth = resolveAuth({
          connection: findConnection(loadRegistry(flag("connections")), { name: flag("connection"), type: "github" }),
          force: forced === "gh" || forced === "token" ? forced : null,
        });
        const base = submissionsDir(flag("submissions-dir"));
        refuseInsideRepo(base, root);
        const summary: Record<string, any>[] = [];
        const runAssessments = new Set(
          (bundle.assessments as any[]).filter((entry) => entry.course_version_id === forksRun).map((entry) => entry.assessment_id),
        );
        const submissions = (bundle.submissions as any[]).filter((entry) => runAssessments.has(entry.assessment_id));
        const enrolled = enrolledIn(bundle, forksRun).map((entry: any) => String(entry.student_id));
        // The accounts recorded with `roster github`: counted here as the pane
        // will count them, and never printed.
        const recorded = recordedLogins(RosterStore.load(rosterDir(flag("roster-dir"))).people);
        for (const assessment of targets) {
          const repo = recordedRepo(assessment)!;
          const listed = auth.github ? await auth.github.forks(repo) : await pagedForks(repo, anonymousCall);
          const forks = toForks(listed);
          const cache = {
            assessment_id: assessment.assessment_id,
            template_repo: repo,
            looked_up_at: new Date().toISOString(),
            forks,
          };
          writeForks(forksPath(base, forksRun, assessment.assessment_id), cache);
          const missing = enrolled.filter(
            (student) => !submissions.some((entry) => entry.assessment_id === assessment.assessment_id && entry.student_id === student),
          );
          const found = missing.filter((student) => forkChoices(cache, submissions, assessment.assessment_id, student, recorded).theirs).length;
          const line: Record<string, any> = { assessment_id: assessment.assessment_id, repo, forks: forks.length, nothing_handed_in: missing.length, their_fork_found: found };
          if (args.includes("--activity")) {
            // Each fork's own commits, compared against the starter: one read
            // per fork that was pushed since the last analysis
            // (src/fork-activity.ts). Sixty anonymous reads an hour cannot
            // cover a class, so this one needs a login.
            if (!auth.github) {
              throw new Error(
                "counting commits reads GitHub once per fork — more than the sixty reads an hour it allows without a login. " +
                  (auth.refusal ?? "Set up a github connection, or `gh auth login`."),
              );
            }
            const get = auth.github.get;
            const starter = await get(`/repos/${repo}`);
            if (starter.status !== 200) throw new Error(`GitHub would not read ${repo}: ${starter.message ?? starter.status}`);
            const where = activityPath(base, forksRun, assessment.assessment_id);
            const { report } = await analyseForks({
              get,
              template: repo,
              baseBranch: String(starter.body?.default_branch ?? "main"),
              forks,
              previous: readActivity(where),
              assessmentId: assessment.assessment_id,
              save: (activity) => writeActivity(where, activity),
              say: out,
            });
            line.activity = report;
            if (report.left) {
              out(`note: GitHub's hourly limit ran out with ${report.left} fork(s) not read; analyse again later and only those are read`);
            }
          }
          summary.push(line);
        }
        if (args.includes("--json")) {
          out(JSON.stringify(summary, null, 2));
          break;
        }
        if (!auth.github) out("note: read GitHub without a login — public forks only, sixty reads an hour");
        for (const line of summary) {
          out(
            `${line.assessment_id} (${line.repo}): ${line.forks} public fork(s); ` +
              `${line.nothing_handed_in} student(s) handed nothing in, ${line.their_fork_found} of them with a fork under their own account`,
          );
          if (line.activity) {
            out(
              `  commits: ${line.activity.read} fork(s) read, ${line.activity.skipped} unchanged, ` +
                `${line.activity.failed} could not be read, ${line.activity.left} left for later`,
            );
          }
        }
        break;
      }
      if (rest[0] !== "publish") {
        console.error(
          "usage: homework publish ASSESSMENT_ID [--repo owner/name] [--auth gh|token] " +
            "[--private] [--confirm]\n" +
            "       homework forks RUN [--assessment ASSESSMENT_ID] [--activity] [--json]\n" +
            "       homework sheet RUN [--url URL] [--tab TAB] [--name-column H] [--flag-column H] [--github-column H]\n" +
            "                          [--column 'H=ASSESSMENT-ID']… [--mark 'WORD=FACTOR[:late]']… [--student 'NAME=STUDENT-ID']…\n" +
            "       homework sync RUN [--from export.csv] [--dry-run] [--json]",
        );
        process.exit(1);
      }
      const assessmentId = rest[1];
      if (!assessmentId) throw new Error("usage: homework publish ASSESSMENT_ID [--repo owner/name]");
      const { code } = await publishHomework(assessmentId, args.includes("--confirm"), out);
      if (code) process.exit(code);
      break;
    }

    /**
     * The one-way move off `versions/<TERM>/`.
     *
     * Run once per workspace. `--dry-run` lists every move first, which is what
     * anyone should do on a workspace holding a real term's records.
     */
    case "migrate-layout": {
      const dryRun = args.includes("--dry-run");
      const courseDirs = rest.length
        ? rest.map((id) => join(root, "courses", id))
        : discoverCourses(root);
      if (!courseDirs.length) throw new Error("no courses found under courses/");

      for (const courseDir of courseDirs) {
        const name = relative(root, courseDir).split(/[\\/]/).join("/");
        const result = migrateLayout(courseDir, { dryRun });
        if (!result.moved.length && !result.left.length) {
          out(`${name}: already flat, nothing to move`);
          continue;
        }
        out(`${name}${dryRun ? " (dry run)" : ""}`);
        for (const { from, to } of result.moved) {
          out(
            `  ${dryRun ? "would move" : "moved"} ` +
              `${relative(courseDir, from).split(/[\\/]/).join("/")} -> ` +
              `${relative(courseDir, to).split(/[\\/]/).join("/")}`,
          );
        }
        for (const { path, references } of result.rewritten) {
          out(
            `  ${dryRun ? "would rewrite" : "rewrote"} ${references} recorded path(s) in ` +
              `${relative(courseDir, path).split(/[\\/]/).join("/")}`,
          );
        }
        // Named rather than moved or deleted: `.superseded/` and `.bak-*` files
        // are the professor's own filing, and guessing at what they meant by
        // them is exactly the kind of tidying nobody asked for.
        for (const { path, why } of result.left) {
          out(`  left alone (${why}): ${relative(courseDir, path).split(/[\\/]/).join("/")}`);
        }
      }
      break;
    }

    /**
     * Regroup a flat `materials/` into one folder per material.
     *
     * Rewrites every recorded path and every figure link, and restamps the
     * checksum of a deck whose links changed. `--dry-run` first, always.
     */
    case "organize-materials": {
      const dryRun = args.includes("--dry-run");
      const ids = rest.filter((a) => !a.startsWith("--"));
      const courseDirs = ids.length ? ids.map((id) => join(root, "courses", id)) : discoverCourses(root);
      if (!courseDirs.length) throw new Error("no courses found under courses/");
      for (const courseDir of courseDirs) {
        const name = relative(root, courseDir).split(/[\\/]/).join("/");
        const result = organizeMaterials({
          root,
          courseDir,
          courseKey: `${name}/materials/`,
          dryRun,
        });
        out(`${name}${dryRun ? " (dry run)" : ""}`);
        const inCourse = (path: string): string => relative(courseDir, path).split(/[\\/]/).join("/");
        for (const { from, to } of result.moved) {
          out(`  ${dryRun ? "would move" : "moved"} ${inCourse(from)} -> ${inCourse(to)}`);
        }
        for (const { path, references } of result.rewritten) {
          out(`  ${dryRun ? "would rewrite" : "rewrote"} ${references} spot(s) in ${inCourse(path)}`);
        }
        for (const id of result.restamped) out(`  restamped size and checksum of ${id}`);
        for (const { path, why } of result.left) out(`  left alone (${why}): ${inCourse(path)}`);
      }
      break;
    }

    /**
     * Pack a finished offering away and clear the live record for the next one.
     *
     * Text in full, binaries as a checksum manifest — see `src/layout.ts` for
     * why that split and not another.
     */
    case "files": {
      // A run's private files to a storage connection (BACKLOG E31); the rules are in `src/storage/`.
      const code = await runFiles(
        {
          subcommand: rest[0] ?? "",
          run: rest[1] ?? null,
          connection: flag("connection") ?? null,
          connections: flag("connections") ?? null,
          submissions: flag("submissions-dir") ?? null,
          archive: flag("archive-dir") ?? null,
          dryRun: args.includes("--dry-run"),
          json: args.includes("--json"),
          workspaceRoot: root,
          syncs: () => syncsOf(forRun(rest[1]!), rest[1]!),
        },
        { out },
      );
      if (code) process.exit(code);
      break;
    }

    case "archive-run": {
      const dryRun = args.includes("--dry-run");
      const bundle = onlyCourse();
      const runs = bundle.versions as { course_version_id: string; term: string; status?: string }[];
      if (runs.length !== 1) {
        throw new Error(`this workspace holds ${runs.length} runs; it should hold one`);
      }
      const [run] = runs;
      if (run.status !== "completed" && !args.includes("--force")) {
        throw new Error(
          `${run.course_version_id} is ${run.status ?? "not marked completed"}. ` +
            "Set `status: completed` in version.yaml when the term is over, or pass --force.",
        );
      }
      const courseDir = join(root, "courses", (bundle.course as { course_id: string }).course_id);
      const result = archiveRun({ root, courseDir, term: run.term, dryRun });

      out(`${dryRun ? "Would archive" : "Archived"} ${run.course_version_id}`);
      out(`  to ${relative(root, result.archiveDir).split(/[\\/]/).join("/")}`);
      out(`  ${result.copied.length} text file(s) ${dryRun ? "would be copied" : "copied"}`);
      if (result.manifested.length) {
        const bytes = result.manifested.reduce((total, entry) => total + entry.bytes, 0);
        out(
          `  ${result.manifested.length} binary file(s) recorded by checksum, ` +
            `not copied (${(bytes / 1024 / 1024).toFixed(1)} MB left where they are)`,
        );
      }
      if (!dryRun) {
        for (const name of result.cleared) out(`  cleared ${name}`);
        out("\nThe course keeps its outcomes, concepts, modules and people.");
        out("Give it the next offering with `ainar new run`.");
      }
      break;
    }

    /**
     * Decks: will it fit, is it renderable, and render it — one engine.
     *
     * `check` and `render` were `pres check` and `pres render` in the slides
     * plugin, and `render` was also `bin/render-deck.ts` here; the two
     * renderers disagreed about fonts, layouts and where output went, and only
     * one of them built what the course records. See `src/slides/render.ts`.
     *
     * `fit` is answered by the code that lays the deck out. The alternative was
     * watched happening: an agent redesigning a deck said "let me read the
     * exact textHeight formula so I can compute what actually fits" and opened
     * the source. Arithmetic in a model's head is expensive, unverifiable, and
     * stale the moment a font size moves. So `fit` lays the deck out with the
     * renderer itself, into a temporary folder, and reports what it measured —
     * and falls back to the dependency-free estimate only when it cannot.
     */
    case "deck": {
      const sub = rest[0];
      const usage =
        "usage: deck fit FILE.md [--verbose]\n" +
        "       deck check FILE.md | --document DOC [--course-version RUN]\n" +
        "       deck render FILE.md | --document DOC [--course-version RUN] [--pdf] [--draft] [--out DIR]";
      if (sub !== "fit" && sub !== "check" && sub !== "render") {
        console.error(usage);
        process.exit(1);
      }
      // Where the seconds went — checks, layout, PDF — to stderr, as `pres`
      // did with the same flag and the same variable.
      enableTimingFromEnvironment();
      if (args.includes("--timing")) enableTiming(true);
      process.on("exit", () => reportTimings());

      // Which deck, and what the course record says about it.
      const documentId = flag("document");
      let deck: RecordedDeck;
      let deckRoot = root;
      if (documentId) {
        const runId = flag("course-version") ?? flag("run");
        deck = deckForDocument(runId ? forRun(runId) : onlyCourse(), root, documentId);
      } else {
        const file = rest[1];
        if (!file) throw new Error(usage);
        const deckPath = resolve(file);
        // A deck named by path carries its workspace with it, so this works
        // from anywhere — `--root` still wins when given.
        if (!rootFlag) deckRoot = workspaceOf(deckPath) ?? root;
        const inCourses = relative(join(deckRoot, "courses"), deckPath).split(/[\\/]/);
        let found: RecordedDeck | null = null;
        if (inCourses.length > 1 && inCourses[0] !== ".." && !/^[A-Za-z]:/.test(inCourses[0]!)) {
          try {
            const bundle = new Workspace(deckRoot).load(inCourses[0]!).bundle!;
            found = recordFor(bundle, deckRoot, deckPath);
          } catch {
            // A course that does not load still has decks worth checking.
          }
        }
        deck = found ?? { deckPath, documentId: null, recordPlan: null, figures: {} };
      }
      const recordOptions = {
        figures: deck.figures,
        ...(deck.recordPlan ? { recordPlan: deck.recordPlan } : {}),
      };

      if (sub === "check") {
        const checked = checkDeck(deck.deckPath, recordOptions);
        out(
          `${checked.deck}: ${checked.slides.length} slides, plan ${checked.planPath}` +
            (deck.documentId ? `, recorded as ${deck.documentId}` : ""),
        );
        out(describeProblems(checked.problems));
        if (errorsIn(checked.problems).length) process.exitCode = 1;
        break;
      }

      if (sub === "render") {
        const pdf = args.includes("--pdf");
        const result = await renderDeck(deck.deckPath, {
          root: deckRoot,
          pdf,
          draft: args.includes("--draft"),
          ...(flag("out") ? { outDir: flag("out")! } : {}),
          ...recordOptions,
        });
        const report = describeRender(result, pdf);
        for (const line of report.err) console.warn(line);
        for (const line of report.out) out(line);
        // Only when this render replaced the recorded one, in the deck's own
        // folder — a render to `--out` or to output/ changed nothing recorded.
        if (deck.documentId && dirname(result.pptx) === dirname(deck.deckPath)) {
          out(
            `\nThis replaced the rendering recorded beside ${deck.documentId}, so its record's size ` +
              "and checksum no longer describe the file. `ainar publish` names what is stale " +
              "and restamps a changed rendering before it sends anything.",
          );
        }
        break;
      }

      // fit
      const verbose = args.includes("--verbose");
      let measuredBy: "renderer" | "estimate" = "estimate";
      let reason = "";
      type Row = { slide: number; title: string; bottom: number; fits: boolean; approximate: boolean; overflow: number; blocks: { kind: string; at: number; height: number; text: string }[] };
      let rows: Row[] = [];
      if (canRender()) {
        const scratch = mkdtempSync(join(tmpdir(), "ainar-deck-fit-"));
        try {
          const result = await renderDeck(deck.deckPath, { root: deckRoot, outDir: scratch, assetsDir: scratch, ...recordOptions });
          measuredBy = "renderer";
          rows = result.measured.map((slide) => ({
            slide: slide.slide,
            title: slide.title,
            bottom: slide.bottom,
            fits: slide.bottom <= PAGE.floor,
            approximate: false,
            overflow: Math.max(0, slide.bottom - PAGE.floor),
            blocks: [],
          }));
        } catch (error) {
          reason = String((error as Error).message ?? error).split("\n")[0]!;
        } finally {
          rmSync(scratch, { recursive: true, force: true });
        }
      } else {
        reason = "pptxgenjs and sharp are not installed";
      }
      if (measuredBy === "estimate") rows = measureDeck(readFileSync(deck.deckPath, "utf-8"));

      out(
        `${rows.length} slide(s), ${PAGE.floor}" of usable page — ` +
          (measuredBy === "renderer"
            ? "laid out by the renderer"
            : `ESTIMATED, not laid out (${reason}); the renderer's own numbers can differ`) +
          "\n",
      );
      for (const slide of rows) {
        // An estimated image is measured at the most it can take — the renderer
        // shrinks it to the space left — so a slide holding one is an UPPER
        // bound. Say "may" there rather than reporting a bound as a fact.
        const state = slide.fits
          ? `fits, ${(PAGE.floor - slide.bottom).toFixed(2)}" to spare`
          : slide.approximate
            ? `may overflow, by up to ${slide.overflow.toFixed(2)}"`
            : `OVERFLOWS by ${slide.overflow.toFixed(2)}"`;
        out(
          `  ${String(slide.slide).padStart(2)}  ${slide.approximate ? "≤" : " "}` +
            `${slide.bottom.toFixed(2).padStart(5)}"  ${state}  ${slide.title}`,
        );
        if (verbose) {
          for (const block of slide.blocks) {
            out(
              `        ${block.kind.padEnd(10)} at ${block.at.toFixed(2).padStart(5)}" ` +
                `+${block.height.toFixed(2).padStart(5)}"  ${block.text.replace(/\s+/g, " ").slice(0, 46)}`,
            );
          }
        }
      }
      if (verbose && measuredBy === "renderer") out("\n(--verbose block detail is only available from the estimate.)");

      const certain = rows.filter((slide) => !slide.fits && !slide.approximate);
      const maybe = rows.filter((slide) => !slide.fits && slide.approximate);
      out("");
      if (certain.length) {
        out(
          `${certain.length} slide(s) run past the page: ` +
            `${certain.map((entry) => entry.slide).join(", ")}. Shorten or split them.`,
        );
      }
      if (maybe.length) {
        out(
          `${maybe.length} slide(s) may run past it — ${maybe.map((entry) => entry.slide).join(", ")} — ` +
            "each holds an image, and an image's real height is only known once it is placed.",
        );
      }
      if (!certain.length && !maybe.length) out("Every slide fits.");
      // A measurement, so a failure here is a warning and not an exit code: the
      // fonts are finally rendered by PowerPoint, not by this.
      break;
    }

    default:
      console.error(`unknown command '${command}'\n`);
      console.error(HELP);
      process.exit(1);
  }
  // Whatever a command wrote is durable before the process ends — at once for
  // YAML, here for a store that holds its writes until it is flushed.
  await workspace.store.flush();
} catch (error) {
  console.error(String((error as Error).message ?? error));
  process.exit(1);
}
