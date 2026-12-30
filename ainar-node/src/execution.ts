/**
 * Where a Professor Harness action belongs.
 *
 * The split is about authority and state, not implementation language:
 *
 * - skills carry judgement and workflow;
 * - local helpers perform deterministic, files-in/files-out work;
 * - the backend owns shared state, credentials and official side effects.
 *
 * An action may prefer the backend while retaining a personal/offline fallback.
 * That is how the same plugin grows from one professor's YAML workspace into a
 * faculty service without maintaining two workflows.
 */

export type ExecutionTarget = "skill" | "local" | "backend";
export type BackendPolicy = "not-needed" | "preferred" | "required";
export type LocalPolicy = "supported" | "fallback" | "forbidden";
export type ApprovalPolicy = "none" | "human";

export interface ActionPolicy {
  name: string;
  kind: "judgement" | "deterministic" | "stateful" | "integration";
  backend: BackendPolicy;
  local: LocalPolicy;
  approval: ApprovalPolicy;
  credentials: boolean;
  reason: string;
}

export interface ExecutionContext {
  backendAvailable: boolean;
  actor: "agent" | "human";
}

export type ExecutionPlan =
  | { available: true; target: ExecutionTarget; action: ActionPolicy }
  | { available: false; action: ActionPolicy; reason: string };

const policy = (
  name: string,
  values: Omit<ActionPolicy, "name">,
): ActionPolicy => ({ name, ...values });

const SKILL = {
  kind: "judgement",
  backend: "not-needed",
  local: "supported",
  approval: "none",
  credentials: false,
  reason: "Pedagogical judgement belongs in a reviewable skill workflow.",
} as const;

const PORTABLE = {
  kind: "deterministic",
  backend: "preferred",
  local: "fallback",
  approval: "none",
  credentials: false,
  reason: "The same deterministic engine can run over backend state or local files.",
} as const;

const LOCAL_FILE = {
  kind: "deterministic",
  backend: "not-needed",
  local: "supported",
  approval: "none",
  credentials: false,
  reason: "This is a deterministic transformation of explicit local files.",
} as const;

const LOCAL_LOOKUP = {
  kind: "integration",
  backend: "not-needed",
  local: "supported",
  approval: "none",
  credentials: false,
  reason: "A public lookup may run locally because it holds no secret and produces only a draft.",
} as const;

const HUMAN_STATE = {
  kind: "stateful",
  backend: "preferred",
  local: "fallback",
  approval: "human",
  credentials: false,
  reason: "A person may commit the decision locally in personal mode or through the shared backend.",
} as const;

const INTEGRATION = {
  kind: "integration",
  backend: "required",
  local: "forbidden",
  approval: "human",
  credentials: true,
  reason: "Credentials and external side effects belong behind the authenticated backend.",
} as const;

const INTEGRATION_READ = {
  ...INTEGRATION,
  approval: "none",
  reason: "The authenticated backend may read the external system and return data or a proposal.",
} as const;

/**
 * The canonical execution boundary. Names are product actions rather than
 * transport names: CLI, MCP and a future REST surface must resolve identically.
 */
export const ACTIONS: readonly ActionPolicy[] = [
  ...[
    "syllabus-review",
    "course-reflection",
    "onboard-course",
    "find-ideas",
    "propose-concepts",
    "plan-term",
    "prepare-lesson",
    "make-materials",
    "design-assessment",
    "import-assessment",
    "grade-submission",
    "grade-batch",
    "grade-scans",
    "defend-submission",
    "draft-feedback",
    "find-gaps",
    "action-inbox",
    "student-report",
    "visualize-course",
    "visualize-student",
    "publish-telegram",
  ].map((name) => policy(name, SKILL)),

  ...[
    "validate",
    "context",
    "course-outline",
    "assessment-rubric",
    "assessment-blueprint",
    "pending-judgements",
    "score-items",
    "gradebook",
    "calibration",
    "extract-evidence",
    "roll-up",
    "class-progress",
    "standing",
    "action-inbox-data",
    "syllabus",
    "alignment-report",
  ].map((name) => policy(name, PORTABLE)),

  ...[
    "deck-render",
    "render-exam",
    "import-paper",
    "export-bundle",
    "generate-schema",
    "generate-import-sql",
  ].map((name) => policy(name, LOCAL_FILE)),

  policy("find-image", LOCAL_LOOKUP),
  policy("shared-answers", {
    ...LOCAL_FILE,
    reason: "It quotes what students wrote on their papers; it is read on this machine, by the professor.",
  }),

  // Scanned papers carry names and handwriting, so the files never leave the
  // private folder on this machine: local, and never a backend's to hold.
  ...["scans-identify", "scans-file", "scans-plan", "scans-apply", "scans-record", "scans-answers"].map((name) =>
    policy(name, {
      ...LOCAL_FILE,
      reason: "Scans hold names and handwriting; they are split and matched in the private folder on this machine.",
    }),
  ),

  // Accepting a draft: `approval: draft` becoming `approved`, or a grade's
  // professor_decision. There is no command for it since 2026-09-29 — the
  // professor edits the record — but it is still the one act an agent may not
  // perform, and naming it here is what keeps any surface from offering it.
  policy("approve", HUMAN_STATE),
  policy("roster-import", {
    ...HUMAN_STATE,
    reason: "Pseudonymisation is a human-started write; identities remain in the private store.",
  }),

  ...[
    "lms-plan",
    "lms-diff",
    "lms-check",
    "lms-import-submissions",
    "notion-pull",
    "notion-diff",
    "shared-analytics",
  ].map((name) => policy(name, INTEGRATION_READ)),

  ...[
    "lms-push-grades",
    "notion-push",
    "calendar-publish",
    "telegram-publish",
  ].map((name) => policy(name, INTEGRATION)),
];

export const ACTION_BY_NAME = new Map(ACTIONS.map((action) => [action.name, action]));

export const resolveExecution = (
  name: string,
  context: ExecutionContext,
): ExecutionPlan => {
  const action = ACTION_BY_NAME.get(name);
  if (!action) throw new Error(`unknown Professor Harness action '${name}'`);

  if (action.approval === "human" && context.actor !== "human") {
    return {
      available: false,
      action,
      reason: `${name} requires a human decision and is not agent-callable.`,
    };
  }

  if (action.kind === "judgement") {
    return { available: true, target: "skill", action };
  }

  if (action.backend === "required") {
    return context.backendAvailable
      ? { available: true, target: "backend", action }
      : {
          available: false,
          action,
          reason: `${name} requires the authenticated backend; no local fallback is permitted.`,
        };
  }

  if (context.backendAvailable && action.backend === "preferred") {
    return { available: true, target: "backend", action };
  }

  if (action.local !== "forbidden") {
    return { available: true, target: "local", action };
  }

  return {
    available: false,
    action,
    reason: `${name} is unavailable in this execution context.`,
  };
};
