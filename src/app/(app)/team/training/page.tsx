import Link from "next/link";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { scopeOf } from "@/lib/access";
import { clientInScope, locationInScope } from "@/lib/scopeRules";
import { canManage } from "@/lib/team";
import { isLead } from "@/lib/session";
import { getTrainingRule, loadTraining } from "@/lib/training";
import { onboardingProgress, TRAINING_RULES } from "@/lib/trainingRules";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { Onboarding, Signoffs } from "./PersonTraining";
import type { Profile } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Trainers and managers: who is signed off where, the new-hire checklist for each person, and
 * "Sign off" / "Take back". Only staff and trainers are listed (not yourself), and only the
 * locations and SOPs you look after are offered.
 */
export default async function Training({ searchParams }: { searchParams: Promise<{ q?: string; error?: string; saved?: string }> }) {
  const me = await requireUser("TRAINER");
  const sp = await searchParams;
  const sb = admin();
  const [ur, lr, sr, rule, scope] = await Promise.all([
    sb.from("User").select("id, name, role").eq("active", true).in("role", ["STAFF", "TRAINER"]).order("name"),
    sb.from("Location").select("id, name, clientId").eq("active", true).order("name"),
    sb.from("Sop").select("id, title, locationId, clientId").order("title"),
    getTrainingRule(),
    scopeOf(me.id, me.role),
  ]);
  const q = (sp.q ?? "").trim().toLowerCase();
  const people = (must(ur, "team") as Pick<Profile, "id" | "name" | "role">[])
    .filter((p) => p.id !== me.id && (!isLead(me.role) || canManage(me, p)))
    .filter((p) => !q || p.name.toLowerCase().includes(q));
  const locations = (must(lr, "locations") as { id: string; name: string; clientId: string | null }[]).filter((l) => locationInScope(scope, l.id));
  const sops = (must(sr, "SOPs") as { id: string; title: string; locationId: string | null; clientId: string | null }[])
    .filter((o) => (o.locationId ? locationInScope(scope, o.locationId) : o.clientId ? clientInScope(scope, o.clientId) : true))
    .map((o) => ({ id: o.id, name: o.title }));
  const t = await loadTraining(people.map((p) => p.id));
  const ruleLabel = TRAINING_RULES.find((r) => r.value === rule)!;
  const back = (id: string) => `/team/training${q ? `?q=${encodeURIComponent(q)}` : ""}#p-${id}`;

  return (
    <>
      <PageHeader title="Training" subtitle="Sign people off when they can work a location (or follow an SOP) on their own." />
      {sp.error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error}</div>}
      <p className="mb-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
        Sign-off rule: <b>{ruleLabel.label}</b>. {ruleLabel.hint}{me.role === "OWNER" ? <> <Link href="/settings#training" className="underline underline-offset-2">Change</Link></> : ""}
      </p>
      <form className="mb-4"><label className="sr-only" htmlFor="tq">Search</label><input id="tq" name="q" defaultValue={sp.q} className="input max-w-sm" placeholder="Search by name" /></form>
      {people.length === 0 && <Empty>No staff or trainers to show.</Empty>}
      <div className="grid gap-4 lg:grid-cols-2">
        {people.map((p) => {
          const ob = onboardingProgress(t.steps, t.done.filter((d) => d.userId === p.id).map((d) => d.stepId));
          const locCount = t.signoffs.filter((x) => x.userId === p.id && x.locationId).length;
          return (
            <section key={p.id} id={`p-${p.id}`} className="card scroll-mt-20">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  {isLead(me.role) ? <Link href={`/team/${p.id}`} className="inline-flex min-h-11 items-center font-semibold underline-offset-2 hover:underline">{p.name}</Link> : <span className="font-semibold">{p.name}</span>}
                  <div className="text-xs text-slate-500">{locCount} location{locCount === 1 ? "" : "s"}{ob.total ? ` · checklist ${ob.done}/${ob.total}` : ""}</div>
                </div>
                <Badge value={p.role} label={p.role === "TRAINER" ? "trainer" : "staff"} />
              </div>
              <Signoffs userId={p.id} signoffs={t.signoffs} locations={locations} sops={sops} canSign back={back(p.id)} />
              {ob.total > 0 && !ob.complete && (
                <details className="mt-3 border-t border-slate-100 pt-2">
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">New-hire checklist ({ob.done}/{ob.total})</summary>
                  <Onboarding userId={p.id} steps={t.steps} done={t.done} canTick={me.role !== "TRAINER" || p.role === "STAFF"} back={back(p.id)} title="Steps" />
                </details>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
