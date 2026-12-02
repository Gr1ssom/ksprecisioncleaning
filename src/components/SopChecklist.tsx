"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Square, SquareCheckBig } from "lucide-react";
import { fieldOp } from "@/lib/offline";
import { useSynced } from "./useSynced";

/**
 * An SOP's steps as big tick rows. Ticks are this person's, for today (Chicago) and this version
 * of the SOP; they show at once and are kept on the phone when there's no signal (field ops).
 */
export function SopChecklist({ sopId, steps, checks }: { sopId: string; steps: string[]; checks: number[] }) {
  const [, start] = useTransition();
  const router = useRouter();
  const [done, setDone] = useSynced(checks);
  const [error, setError] = useState("");
  const send = (op: Parameters<typeof fieldOp>[0]) => start(async () => {
    const r = await fieldOp(op);
    if ("error" in r) setError(r.error);
    if (!("queued" in r)) router.refresh();
  });
  const flip = (step: number) => {
    const on = !done.includes(step);
    setError("");
    setDone(on ? [...done, step] : done.filter((n) => n !== step));
    send({ op: "setSopStep", sopId, step, done: on });
  };
  const clear = () => {
    setError("");
    setDone([]);
    send({ op: "clearSop", sopId });
  };
  const count = steps.filter((_, i) => done.includes(i)).length;

  return (
    <div>
      <div className="mb-1 flex min-h-11 items-center justify-between gap-2 md:min-h-8">
        <span className="eyebrow" aria-live="polite">{count} of {steps.length} done today</span>
        {count > 0 && (
          <button type="button" onClick={clear} className="-mr-2 inline-flex min-h-11 items-center px-2 text-sm text-slate-500 underline underline-offset-2 hover:text-slate-900 md:min-h-8">
            Clear
          </button>
        )}
      </div>
      <div className="mb-2 h-1 overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div className="h-full bg-emerald-600 transition-[width]" style={{ width: `${steps.length ? (count / steps.length) * 100 : 0}%` }} />
      </div>
      <ol className="space-y-1">
        {steps.map((label, i) => {
          const on = done.includes(i);
          const Icon = on ? SquareCheckBig : Square;
          return (
            <li key={i}>
              <button type="button" role="checkbox" aria-checked={on} onClick={() => flip(i)}
                className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-base hover:bg-slate-50 active:bg-slate-100 md:text-sm">
                <Icon className={`h-6 w-6 shrink-0 ${on ? "text-emerald-600" : "text-slate-400"}`} strokeWidth={2} />
                <span className="w-5 shrink-0 text-right text-sm tabular-nums text-slate-400">{i + 1}.</span>
                <span className={on ? "text-slate-400 line-through" : "text-slate-900"}>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {error && <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
    </div>
  );
}
