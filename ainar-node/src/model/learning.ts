/**
 * Learning-state entities: what the student demonstrated, and what follows.
 * Ported from `ainar/model/learning.py`.
 */

import { z } from "zod";
import {
  Approval,
  AssessmentId,
  CapabilityId,
  ConceptId,
  ConceptStateValue,
  Confidence,
  CourseVersionId,
  CriterionId,
  EvaluationId,
  EvidenceId,
  FeedbackId,
  InterventionId,
  InterventionStatus,
  OutcomeId,
  Provenance,
  Severity,
  SignalId,
  SignalStatus,
  StudentId,
  SubmissionId,
  UserId,
  awareDatetime,
  entity,
} from "./common.ts";

export const LearningEvidence = entity({
  evidence_id: EvidenceId,
  approval: Approval.optional(),
  student_id: StudentId,
  course_version_id: CourseVersionId,
  source_type: z.string(),
  source_id: z.string(),
  outcome_id: OutcomeId.nullish(),
  capability_id: CapabilityId.nullish(),
  concept_id: ConceptId.nullish(),
  demonstrated_level: z.number().int().min(0).nullish(),
  confidence: Confidence.nullish(),
  verified_by: UserId.nullish(),
  recorded_at: awareDatetime().nullish(),
  provenance: Provenance.nullish(),
});

export const StudentConceptState = entity({
  student_id: StudentId,
  approval: Approval.optional(),
  concept_id: ConceptId,
  course_version_id: CourseVersionId,
  state: ConceptStateValue.default("not_observed"),
  mastery_estimate: Confidence.nullish(),
  evidence_ids: z.array(EvidenceId).default([]),
  last_updated_at: awareDatetime().nullish(),
  provenance: Provenance.nullish(),
});

export const StudentCapabilityState = entity({
  student_id: StudentId,
  approval: Approval.optional(),
  capability_id: CapabilityId,
  course_version_id: CourseVersionId.nullish(),
  level: z.number().int().min(0).nullish(),
  source_count: z.number().int().min(0).default(0),
  evidence_ids: z.array(EvidenceId).default([]),
  confidence: Confidence.nullish(),
  verified_by: UserId.nullish(),
  last_updated_at: awareDatetime().nullish(),
  provenance: Provenance.nullish(),
});

export const StudentSignal = entity({
  signal_id: SignalId,
  approval: Approval.optional(),
  student_id: StudentId.nullish(),
  course_version_id: CourseVersionId,
  type: z.string(),
  severity: Severity.default("medium"),
  description: z.string(),
  evidence_ids: z.array(EvidenceId).default([]),
  concepts: z.array(ConceptId).default([]),
  status: SignalStatus.default("open"),
  detected_at: awareDatetime().nullish(),
  provenance: Provenance.nullish(),
});

export const Intervention = entity({
  intervention_id: InterventionId,
  signal_id: SignalId.nullish(),
  student_id: StudentId.nullish(),
  course_version_id: CourseVersionId,
  type: z.string(),
  description: z.string(),
  proposed_by: z.string().nullish(),
  approved_by: UserId.nullish(),
  status: InterventionStatus.default("proposed"),
  scheduled_at: awareDatetime().nullish(),
  completed_at: awareDatetime().nullish(),
  effectiveness_note: z.string().nullish(),
  provenance: Provenance.nullish(),
});

/** One thing said about one criterion of the work. */
export const FeedbackPoint = entity({
  criterion_id: CriterionId,
  /** The decision it rests on; absent when the mark came from scored items. */
  evaluation_id: EvaluationId.nullish(),
  /** The mark as it was when this was written, so a later change shows. */
  score: z.number().min(0),
  /** Where in the student's work: `p.1, question 1`. */
  location: z.string().nullish(),
  text: z.string().min(1),
});

/**
 * What goes back to one student about one hand-in, from decided marks only
 * (src/feedback.ts). A draft until the professor accepts it, and pseudonymous
 * like every record: the copy that names the student is made when it is sent,
 * outside the repository.
 */
export const StudentFeedback = entity({
  feedback_id: FeedbackId,
  approval: Approval.optional(),
  student_id: StudentId,
  course_version_id: CourseVersionId,
  assessment_id: AssessmentId,
  submission_id: SubmissionId,
  points: z.array(FeedbackPoint).min(1),
  next_step: z.string().min(1),
  provenance: Provenance.nullish(),
});
