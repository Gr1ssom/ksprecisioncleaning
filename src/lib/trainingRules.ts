/**
 * Hiring and training rules (pure, tested): SOP quizzes, sign-off checks, onboarding progress.
 * Server code loads the rows; nothing here touches the database.
 */

export type QuizQuestion = { q: string; options: string[]; answer: number };

/** Share of questions that must be right to pass (rounded up: 3 questions → all 3, 5 → 4). */
export const PASS_SHARE = 0.8;
export const MAX_QUESTIONS = 20;
export const MAX_OPTIONS = 6;

/**
 * Managers type a quiz as plain text, one question per block (blank line between):
 *
 *   What colour cloth is for toilets?
 *   - Blue
 *   * Red
 *   - Green
 *
 * The first line is the question; options start with "-", the right one with "*".
 */
export function parseQuiz(text: string): { ok: true; quiz: QuizQuestion[] } | { ok: false; error: string } {
  const blocks = text.replace(/\r/g, "").split(/\n\s*\n/).map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
  if (blocks.length > MAX_QUESTIONS) return { ok: false, error: `Keep the quiz to ${MAX_QUESTIONS} questions or fewer.` };
  const quiz: QuizQuestion[] = [];
  for (const [i, lines] of blocks.entries()) {
    const n = i + 1;
    const [first, ...rest] = lines;
    if (/^[-*]/.test(first)) return { ok: false, error: `Question ${n}: start with the question, then the answers.` };
    const options: string[] = [];
    let answer = -1;
    for (const l of rest) {
      const m = /^([-*])\s*(.+)$/.exec(l);
      if (!m) return { ok: false, error: `Question ${n}: start each answer with - (or * for the right one).` };
      if (m[1] === "*") {
        if (answer >= 0) return { ok: false, error: `Question ${n}: mark only one right answer with *.` };
        answer = options.length;
      }
      options.push(m[2].slice(0, 200));
    }
    if (options.length < 2) return { ok: false, error: `Question ${n}: give at least two answers.` };
    if (options.length > MAX_OPTIONS) return { ok: false, error: `Question ${n}: keep it to ${MAX_OPTIONS} answers.` };
    if (answer < 0) return { ok: false, error: `Question ${n}: mark the right answer with * instead of -.` };
    quiz.push({ q: first.slice(0, 300), options, answer });
  }
  return { ok: true, quiz };
}

/** The editing text for a saved quiz (round-trips with parseQuiz). */
export const quizToText = (quiz: QuizQuestion[]) =>
  quiz.map((x) => [x.q, ...x.options.map((o, i) => `${i === x.answer ? "*" : "-"} ${o}`)].join("\n")).join("\n\n");

/** Saved quiz JSON, ignoring anything malformed. */
export function readQuiz(raw: unknown): QuizQuestion[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is QuizQuestion =>
    !!x && typeof x.q === "string" && Array.isArray(x.options) && x.options.length >= 2 && x.options.every((o: unknown) => typeof o === "string")
    && Number.isInteger(x.answer) && x.answer >= 0 && x.answer < x.options.length);
}

export const passMark = (total: number) => Math.ceil(total * PASS_SHARE);

/** Grade answers (option index per question; missing = wrong). `wrong` lists question numbers from 1. */
export function gradeQuiz(quiz: QuizQuestion[], answers: (number | null | undefined)[]) {
  const wrong = quiz.flatMap((x, i) => (answers[i] === x.answer ? [] : [i + 1]));
  const total = quiz.length;
  const score = total - wrong.length;
  return { score, total, passed: total > 0 && score >= passMark(total), wrong };
}

/** Owner setting: are sign-offs ignored, preferred when scheduling, or required before someone works a site alone? */
export type TrainingRule = "off" | "prefer" | "require";
export const TRAINING_RULES: { value: TrainingRule; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "Sign-offs are kept for the record only." },
  { value: "prefer", label: "Prefer", hint: "Suggestions put signed-off people first and flag the rest." },
  { value: "require", label: "Require", hint: "Staff can't be given, or ask for, a work order at a location they aren't signed off for." },
];
export const asTrainingRule = (v: unknown): TrainingRule => (v === "off" || v === "require" ? v : "prefer");

/**
 * Does training stop this person working this location on their own? Only staff are held to it
 * (trainers, managers and owners train others). Returns the reason, or null when they may.
 */
export function trainingBlock(rule: TrainingRule, role: string, signedOff: boolean, name = "This person"): string | null {
  if (rule !== "require" || role !== "STAFF" || signedOff) return null;
  return `${name} isn't signed off for this location yet. A trainer or manager signs them off on Training first.`;
}

/** How training shows in "Who's free?": a note and a score penalty (or a block when required). */
export function trainingFit(rule: TrainingRule, role: string, signedOff: boolean): { note: string | null; score: number; blocked: boolean } {
  if (rule === "off" || role !== "STAFF") return { note: null, score: 0, blocked: false };
  if (signedOff) return { note: "Signed off here", score: 0, blocked: false };
  return rule === "require" ? { note: "Not signed off here", score: 1000, blocked: true } : { note: "Not signed off here yet", score: 80, blocked: false };
}

/** Onboarding progress for one person: active steps in order, which are done, and the next one. */
export function onboardingProgress<S extends { id: string; sortOrder: number; active: boolean }>(steps: S[], doneIds: Iterable<string>) {
  const done = new Set(doneIds);
  const list = steps.filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder).map((s) => ({ ...s, done: done.has(s.id) }));
  const count = list.filter((s) => s.done).length;
  return { steps: list, done: count, total: list.length, complete: count === list.length, next: list.find((s) => !s.done) ?? null };
}
