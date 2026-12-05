"use client";
import { useActionState } from "react";
import { saveUser } from "@/app/actions/manage";
import { ROLE_INFO } from "@/lib/team";
import { PAY_TYPE_INFO } from "@/lib/hiring";
import type { Role } from "@/lib/session";

type Emp = { id: string; name: string; email: string; phone: string | null; role: Role; hourlyRate: number; waveEmployeeId: string | null; payType?: "W2" | "1099"; startDate?: string | null };

export type ScopeOptions = { clients: { id: string; name: string; locations: { id: string; name: string }[] }[]; loose: { id: string; name: string }[]; selected: string[] };

export function EmployeeForm({ emp, roles, showPay, lockRole, scope }: { emp?: Emp; roles: Role[]; showPay: boolean; lockRole?: boolean; scope?: ScopeOptions }) {
  const [state, action, pending] = useActionState(saveUser, null);
  return (
    <form action={action} className="space-y-4">
      {emp && <input type="hidden" name="id" value={emp.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="name">Full name</label><input id="name" name="name" defaultValue={emp?.name} className="input" autoComplete="off" required /></div>
        <div><label className="label" htmlFor="email">Email (their login)</label><input id="email" name="email" type="email" defaultValue={emp?.email} className="input" autoComplete="off" required /></div>
        <div><label className="label" htmlFor="phone">Phone</label><input id="phone" name="phone" type="tel" defaultValue={emp?.phone ?? ""} className="input" /></div>
        <div>
          <label className="label" htmlFor="password">{emp ? "New password (optional)" : "Starting password"}</label>
          <input id="password" name="password" type="text" className="input" minLength={8} required={!emp} autoComplete="new-password" placeholder={emp ? "Leave blank to keep" : "8+ characters"} />
          <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" name="mustChange" defaultChecked className="h-5 w-5" />
            Make them choose their own at first sign-in
          </label>
        </div>
      </div>

      <fieldset>
        <legend className="label">Access level</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(lockRole && emp ? [emp.role] : roles).map((r) => (
            <label key={r} className="flex cursor-pointer gap-3 rounded-lg border border-slate-300 p-3 has-[:checked]:border-ink has-[:checked]:ring-2 has-[:checked]:ring-slate-200">
              <input type="radio" name="role" value={r} defaultChecked={(emp?.role ?? "STAFF") === r} className="mt-0.5" />
              <span><span className="block font-semibold">{ROLE_INFO[r].label}</span><span className="block text-xs text-slate-500">{ROLE_INFO[r].summary}</span></span>
            </label>
          ))}
        </div>
        {lockRole && <p className="mt-1 text-xs text-slate-500">You can&apos;t change your own access level.</p>}
      </fieldset>

      {scope && (scope.clients.length > 0 || scope.loose.length > 0) && (
        <fieldset>
          <legend className="label">Limit to these clients and locations</legend>
          <input type="hidden" name="scopeShown" value="1" />
          <div className="max-h-72 space-y-3 overflow-y-auto rounded-lg border border-slate-300 p-3">
            {scope.clients.map((c) => (
              <div key={c.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold md:min-h-8">
                  <input type="checkbox" name="scope" value={`client:${c.id}`} defaultChecked={scope.selected.includes(`client:${c.id}`)} className="h-5 w-5" />{c.name}
                  <span className="text-xs font-normal text-slate-500">every location, including ones added later</span>
                </label>
                <div className="ml-7 grid gap-x-4 sm:grid-cols-2">
                  {c.locations.map((l) => (
                    <label key={l.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-8">
                      <input type="checkbox" name="scope" value={`location:${l.id}`} defaultChecked={scope.selected.includes(`location:${l.id}`)} className="h-5 w-5" />{l.name}
                    </label>
                  ))}
                </div>
              </div>
            ))}
            {scope.loose.map((l) => (
              <label key={l.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-8">
                <input type="checkbox" name="scope" value={`location:${l.id}`} defaultChecked={scope.selected.includes(`location:${l.id}`)} className="h-5 w-5" />{l.name}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">Leave everything unticked for no limit. Managers and trainers see only what is ticked. Staff can only be given, or claim, work orders at ticked places. Owners are never limited.</p>
        </fieldset>
      )}

      {showPay && (
        <>
          <fieldset>
            <legend className="label">How they&apos;re paid</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["W2", "1099"] as const).map((t) => (
                <label key={t} className="flex cursor-pointer gap-3 rounded-lg border border-slate-300 p-3 has-[:checked]:border-ink has-[:checked]:ring-2 has-[:checked]:ring-slate-200">
                  <input type="radio" name="payType" value={t} defaultChecked={(emp?.payType ?? "W2") === t} className="mt-0.5" />
                  <span><span className="block font-semibold">{PAY_TYPE_INFO[t].label}</span><span className="block text-xs text-slate-500">{PAY_TYPE_INFO[t].summary}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="hourlyRate">Hourly rate ($)</label><input id="hourlyRate" name="hourlyRate" type="number" step="0.01" min="0" inputMode="decimal" defaultValue={emp ? String(emp.hourlyRate) : ""} className="input" /></div>
            <div><label className="label" htmlFor="rateFrom">New rate starts</label><input id="rateFrom" name="rateFrom" type="date" className="input" /><p className="mt-1 text-xs text-slate-500">Blank = today. Earlier days keep the old rate (see Payroll → Pay rates).</p></div>
            <div><label className="label" htmlFor="startDate">First day of work</label><input id="startDate" name="startDate" type="date" defaultValue={emp?.startDate ?? ""} className="input" /></div>
            <div><label className="label" htmlFor="waveEmployeeId">Wave Payroll employee ID</label><input id="waveEmployeeId" name="waveEmployeeId" defaultValue={emp?.waveEmployeeId ?? ""} className="input" /></div>
          </div>
        </>
      )}

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.ok && <p className="text-sm font-semibold text-emerald-600">{state.ok}</p>}
      <button className="btn-primary" disabled={pending}>{pending ? "Saving…" : emp ? "Save" : "Add employee"}</button>
    </form>
  );
}
