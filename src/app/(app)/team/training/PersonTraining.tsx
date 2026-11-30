import { Check, Circle } from "lucide-react";
import { revokeSignoff, signOff, tickOnboarding } from "@/app/actions/training";
import { onboardingProgress } from "@/lib/trainingRules";
import { fmtDate } from "@/lib/format";
import type { SignoffView } from "@/lib/training";
import type { OnboardingDone, OnboardingStep } from "@/lib/types";

type Opt = { id: string; name: string };

/** The new-hire checklist for one person, tickable when `canTick`. */
export function Onboarding({ userId, steps, done, canTick, back, title = "New-hire checklist" }: {
  userId: string; steps: OnboardingStep[]; done: OnboardingDone[]; canTick: boolean; back: string; title?: string;
}) {
  const p = onboardingProgress(steps, done.filter((d) => d.userId === userId).map((d) => d.stepId));
  if (!p.total) return null;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        <span className="text-sm text-slate-600">{p.done} of {p.total} done</span>
      </div>
      <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden><div className="h-full bg-emerald-500" style={{ width: `${(p.done / p.total) * 100}%` }} /></div>
      <ul className="divide-y divide-slate-100">
        {p.steps.map((x) => {
          const row = (
            <>
              {x.done ? <Check className="h-5 w-5 shrink-0 text-emerald-600" /> : <Circle className="h-5 w-5 shrink-0 text-slate-300" />}
              <span className="text-left"><span className={x.done ? "text-slate-500 line-through" : ""}>{x.title}</span>{x.detail && <span className="block text-xs text-slate-500">{x.detail}</span>}</span>
            </>
          );
          return (
            <li key={x.id}>
              {canTick ? (
                <form action={tickOnboarding.bind(null, userId, x.id, !x.done, back)}>
                  <button className="flex min-h-12 w-full items-center gap-3 py-1 text-sm" aria-label={`${x.done ? "Untick" : "Tick"} ${x.title}`}>{row}</button>
                </form>
              ) : <div className="flex min-h-12 items-center gap-3 py-1 text-sm">{row}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Sign-offs for one person, with "Sign off" and "Take back" for trainers and managers. */
export function Signoffs({ userId, signoffs, locations, sops, canSign, back }: {
  userId: string; signoffs: SignoffView[]; locations: Opt[]; sops: Opt[]; canSign: boolean; back: string;
}) {
  const mine = signoffs.filter((x) => x.userId === userId);
  const atLoc = mine.filter((x) => x.locationId);
  const forSop = mine.filter((x) => x.sopId);
  const freeLocs = locations.filter((l) => !atLoc.some((x) => x.locationId === l.id));
  const freeSops = sops.filter((o) => !forSop.some((x) => x.sopId === o.id));
  const row = (x: SignoffView) => (
    <li key={x.id} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-1 text-sm">
      <span>
        <span className="font-semibold">{x.location?.name ?? x.sop?.title}</span>
        <span className="block text-xs text-slate-500">{fmtDate(x.signedAt)} · {x.signedBy ? `by ${x.signedBy.name}` : x.note ?? "passed the quiz"}{x.signedBy && x.note ? ` · ${x.note}` : ""}</span>
      </span>
      {canSign && <form action={revokeSignoff.bind(null, x.id, back)}><button className="btn-secondary">Take back</button></form>}
    </li>
  );
  return (
    <div>
      <h3 className="font-semibold">Locations signed off</h3>
      {atLoc.length ? <ul className="divide-y divide-slate-100">{atLoc.map(row)}</ul> : <p className="py-2 text-sm text-slate-500">None yet.</p>}
      {forSop.length > 0 && (<><h3 className="mt-3 font-semibold">SOPs signed off</h3><ul className="divide-y divide-slate-100">{forSop.map(row)}</ul></>)}
      {canSign && (freeLocs.length > 0 || freeSops.length > 0) && (
        <form action={signOff} className="mt-3 grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-[1fr_1fr_auto]">
          <input type="hidden" name="userId" value={userId} />
          <input type="hidden" name="back" value={back} />
          <label className="sr-only" htmlFor={`so-${userId}`}>Sign off for</label>
          <select id={`so-${userId}`} name="target" className="input" required defaultValue="">
            <option value="" disabled>Sign off for…</option>
            {freeLocs.length > 0 && <optgroup label="Location (can work it alone)">{freeLocs.map((l) => <option key={l.id} value={`location:${l.id}`}>{l.name}</option>)}</optgroup>}
            {freeSops.length > 0 && <optgroup label="SOP">{freeSops.map((o) => <option key={o.id} value={`sop:${o.id}`}>{o.name}</option>)}</optgroup>}
          </select>
          <label className="sr-only" htmlFor={`sn-${userId}`}>Note</label>
          <input id={`sn-${userId}`} name="note" className="input" placeholder="Note (optional)" maxLength={300} />
          <button className="btn-primary">Sign off</button>
        </form>
      )}
    </div>
  );
}
