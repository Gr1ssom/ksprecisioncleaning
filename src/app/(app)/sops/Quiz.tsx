import { submitQuiz } from "@/app/actions/training";
import { passMark, type QuizQuestion } from "@/lib/trainingRules";

/** An SOP's quiz: pick one answer per question; passing marks the SOP read. */
export function Quiz({ sopId, version, quiz, result }: {
  sopId: string; version: number; quiz: QuizQuestion[];
  /** The last try, from the page address (?score=&total=&wrong=). */
  result?: { score: number; total: number; wrong: number[] };
}) {
  const passed = result && result.total === quiz.length && result.score >= passMark(result.total);
  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <h3 className="font-semibold">Quiz</h3>
      <p className="text-xs text-slate-500">{quiz.length} question{quiz.length === 1 ? "" : "s"}. Get {passMark(quiz.length)} right to pass; passing marks this SOP read.</p>
      {result && (passed
        ? <div className="mt-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Passed: {result.score} of {result.total} right.</div>
        : <div className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{result.score} of {result.total} right. Check question{result.wrong.length === 1 ? "" : "s"} {result.wrong.join(", ")}, read the SOP again and retry.</div>)}
      {!passed && (
        <form action={submitQuiz.bind(null, sopId)} className="mt-3 space-y-4">
          <input type="hidden" name="version" value={version} />
          {quiz.map((x, i) => (
            <fieldset key={i} className={`rounded-lg border p-3 ${result?.wrong.includes(i + 1) ? "border-amber-400" : "border-slate-200"}`}>
              <legend className="px-1 text-sm font-semibold">{i + 1}. {x.q}</legend>
              <div className="space-y-1">
                {x.options.map((o, j) => (
                  <label key={j} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                    <input type="radio" name={`a${i}`} value={j} required className="h-5 w-5 shrink-0" />{o}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <button className="btn-primary">Check my answers</button>
        </form>
      )}
    </div>
  );
}
