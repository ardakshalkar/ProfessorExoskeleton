/** A made-up snapshot with one piece of work in each state, its dates around `now`. */

import { type MyCourse, type MyWork, MY_COURSE_VERSION } from "@ainar/core/src/my-course.ts";

const DAY = 86_400_000;

export const demoCourse = (runId: string, studentId: string, now: number): MyCourse => {
  const at = (days: number) => new Date(now + days * DAY).toISOString();
  const day = (days: number) => at(days).slice(0, 10);
  const work = (n: number, title: string, days: number, state: MyWork["state"], more: Partial<MyWork> = {}): MyWork => ({
    assessment_id: `ASSESSMENT-${n}`, title, type: "assignment", description: null, weight: 0.1, block: "HW", maximum: 10, opens_at: null, due_at: at(days),
    in_class: false, state, submitted_at: null, late: false, score: null, before_curve: null, parts: [], feedback: null, ...more,
  });
  return {
    version: MY_COURSE_VERSION, made_at: new Date(now).toISOString(), student_id: studentId,
    course: { run_id: runId, title: "Artificial Intelligence", term: "Spring 2027", timezone: "Asia/Almaty", start_date: day(-21), end_date: day(28), instructors: ["Prof. Demo"] },
    current_week: 4,
    weeks: Array.from({ length: 7 }, (_, i) => ({
      week: i + 1, starts_on: day(-21 + i * 7), ends_on: day(-15 + i * 7), topics: [{ title: `Topic ${i + 1}`, description: "What this week is about.", concepts: [`Idea ${i + 1}A`, `Idea ${i + 1}B`] }],
      meetings: [{ title: `Lecture ${i + 1}`, type: "lecture", scheduled_at: at(-20 + i * 7), duration_minutes: 90, location: "Room 204", preparation: null, materials: [{ title: "Reading", url: "https://example.org/reading" }] }],
    })),
    work: [
      work(1, "Homework 1: search", -14, "graded", { score: 8.5, parts: [{ title: "Code", score: 5, maximum: 6 }, { title: "Report", score: 3.5, maximum: 4 }],
        feedback: { points: [{ part: "Code", score: 5, location: "search.py", text: "The heuristic is never compared with zero, so A* is not shown to help." }], next_step: "Run the search with and without the heuristic and compare the number of nodes." } }),
      work(2, "Homework 2: features", -7, "not_submitted"),
      work(3, "Homework 3: a classifier", -1, "being_graded", { late: true, submitted_at: at(-0.5) }),
      work(4, "Homework 4: tuning", 3, "to_do", { description: "Tune the classifier from Homework 3.\nReport what changed." }),
      work(5, "Midterm", 10, "to_do", { in_class: true, block: "EXAM", weight: 0.3, maximum: 40 }),
    ],
    next: ["ASSESSMENT-4", "ASSESSMENT-5"], missing: ["ASSESSMENT-2"],
    marks: {
      percent_so_far: 85, weight_graded: 0.1, score: null, points: null, complete: false,
      blocks: [
        { id: "HW", title: "Homework", parent: null, weight: 0.4, percent_so_far: 85, score: null, points: null, complete: false },
        { id: "EXAM", title: "Exams", parent: null, weight: 0.6, percent_so_far: null, score: null, points: null, complete: false },
      ],
    },
  };
};
