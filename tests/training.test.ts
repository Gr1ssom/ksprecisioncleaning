import { describe, expect, it } from "vitest";
import { gradeQuiz, onboardingProgress, parseQuiz, passMark, quizToText, readQuiz, trainingBlock, trainingFit } from "../src/lib/trainingRules";
import { rankPeople, type PersonDay } from "../src/lib/schedule";

const text = `What colour cloth is for toilets?
- Blue
* Red
- Green

Where does the mop bucket go after a shift?
* Rinsed and upside down in the closet
- Left full by the door`;

describe("SOP quizzes", () => {
  it("reads the typed quiz and writes it back the same", () => {
    const r = parseQuiz(text);
    expect(r).toEqual({ ok: true, quiz: [
      { q: "What colour cloth is for toilets?", options: ["Blue", "Red", "Green"], answer: 1 },
      { q: "Where does the mop bucket go after a shift?", options: ["Rinsed and upside down in the closet", "Left full by the door"], answer: 0 },
    ] });
    expect(r.ok && parseQuiz(quizToText(r.quiz))).toEqual(r);
    expect(parseQuiz("  \n ")).toEqual({ ok: true, quiz: [] });
  });
  it("says which question is wrong and why", () => {
    expect(parseQuiz("Q?\n- a\n- b")).toEqual({ ok: false, error: "Question 1: mark the right answer with * instead of -." });
    expect(parseQuiz("Q?\n* a\n* b")).toMatchObject({ ok: false, error: expect.stringContaining("only one") });
    expect(parseQuiz("Q?\n* a")).toMatchObject({ ok: false, error: expect.stringContaining("two answers") });
    expect(parseQuiz(`${text}\n\nThird?\nnot an answer`)).toMatchObject({ ok: false, error: expect.stringContaining("Question 3") });
  });
  it("ignores malformed saved questions", () => {
    expect(readQuiz([{ q: "ok", options: ["a", "b"], answer: 1 }, { q: "bad", options: ["a"], answer: 0 }, { q: "bad", options: ["a", "b"], answer: 5 }, null])).toHaveLength(1);
    expect(readQuiz("nope")).toEqual([]);
  });
  it("passes at 80%, rounded up, and lists the wrong ones", () => {
    expect([1, 3, 5, 10].map(passMark)).toEqual([1, 3, 4, 8]);
    const quiz = parseQuiz(text);
    if (!quiz.ok) throw new Error();
    expect(gradeQuiz(quiz.quiz, [1, 0])).toEqual({ score: 2, total: 2, passed: true, wrong: [] });
    expect(gradeQuiz(quiz.quiz, [1])).toEqual({ score: 1, total: 2, passed: false, wrong: [2] });
    expect(gradeQuiz([], []).passed).toBe(false);
  });
});

describe("training sign-offs", () => {
  it("only blocks staff, and only when the owner requires sign-offs", () => {
    expect(trainingBlock("require", "STAFF", false, "Sam")).toMatch(/^Sam isn't signed off/);
    expect(trainingBlock("require", "STAFF", true)).toBeNull();
    expect(trainingBlock("require", "TRAINER", false)).toBeNull();
    expect(trainingBlock("prefer", "STAFF", false)).toBeNull();
  });
  it("ranks signed-off staff first when preferred and rules the rest out when required", () => {
    expect(trainingFit("prefer", "STAFF", false)).toEqual({ note: "Not signed off here yet", score: 80, blocked: false });
    expect(trainingFit("require", "STAFF", false).blocked).toBe(true);
    expect(trainingFit("prefer", "STAFF", true)).toEqual({ note: "Signed off here", score: 0, blocked: false });
    expect(trainingFit("off", "STAFF", false).note).toBeNull();
    expect(trainingFit("require", "TRAINER", false).blocked).toBe(false);
  });
});

describe("onboarding", () => {
  it("counts active steps in order and finds the next one", () => {
    const steps = [{ id: "b", sortOrder: 2, active: true }, { id: "a", sortOrder: 1, active: true }, { id: "x", sortOrder: 0, active: false }];
    const p = onboardingProgress(steps, ["a", "x"]);
    expect(p).toMatchObject({ done: 1, total: 2, complete: false, next: { id: "b" } });
    expect(p.steps.map((s) => s.id)).toEqual(["a", "b"]);
    expect(onboardingProgress(steps, ["a", "b"]).complete).toBe(true);
  });
});

describe("who fits a job, with sign-offs", () => {
  const job = { id: "j", date: "2026-12-02", startTime: "09:00", endTime: "11:00" };
  const base = (id: string, training: PersonDay["training"]): PersonDay => ({ id, name: id, timeOff: [], availability: [], otherJobs: [], weekHours: 0, training });
  it("puts signed-off people first when preferred, and rules others out when required", () => {
    const prefer = rankPeople(job, 2, { lat: null, lng: null }, [base("new", trainingFit("prefer", "STAFF", false)), base("pro", trainingFit("prefer", "STAFF", true))], 40);
    expect(prefer.map((f) => f.id)).toEqual(["pro", "new"]);
    expect(prefer[1].notes).toContain("Not signed off here yet");
    expect(prefer[1].blocked).toBe(false);
    const req = rankPeople(job, 2, { lat: null, lng: null }, [base("new", trainingFit("require", "STAFF", false))], 40);
    expect(req[0]).toMatchObject({ blocked: true, notes: expect.arrayContaining(["Not signed off here"]) });
  });
});
