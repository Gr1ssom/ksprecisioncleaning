import { Building2, MapPin } from "lucide-react";
import { admin, must } from "@/lib/supabase/server";
import type { Client, Location, Profile, Sop, SopAck } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { SopForm } from "@/components/SopForm";
import { SopContent } from "@/components/SopContent";
import { signedUrls } from "@/lib/storage";
import { parseScope, scopeValue } from "@/lib/sops";
import { scopeOf, visibleClientIds, visibleLocationIds } from "@/lib/access";
import { atLeast } from "@/lib/session";
import { AckButton } from "./AckButton";
import { Quiz } from "./Quiz";
import { readQuiz } from "@/lib/trainingRules";
import { fmtDate, today } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function Sops({ searchParams }: { searchParams: Promise<{ q?: string; for?: string; quiz?: string; score?: string; total?: string; wrong?: string; error?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const { q, for: preset } = sp;
  const sb = admin();
  let query = sb.from("Sop").select("*, location:Location(name), client:Client(name), acks:SopAck(*, user:User(name))").order("category").order("title");
  const term = (q ?? "").replace(/[,()*%\\]/g, " ").trim();
  if (term) query = query.or(`title.ilike.*${term}*,body.ilike.*${term}*`);
  // Company SOPs are for everyone. Location and client SOPs follow what this person may open:
  // staff where they are scheduled, trainers and managers what they look after.
  const locIds = await visibleLocationIds(user);
  const scope = await scopeOf(user.id, user.role);
  const myClients = user.role === "STAFF" || user.role === "TRAINER"
    ? (locIds && locIds.length ? (must(await sb.from("Location").select("clientId").in("id", locIds), "locations") as { clientId: string | null }[]).map((l) => l.clientId) : locIds ? [] : null)
    : await visibleClientIds(user);
  const sops = (must(await query, "SOPs") as (Sop & { location: Pick<Location, "name"> | null; client: Pick<Client, "name"> | null; acks: (SopAck & { user: Pick<Profile, "name"> })[] })[])
    .filter((s) => (s.locationId ? !locIds || locIds.includes(s.locationId) : s.clientId ? !myClients || myClients.includes(s.clientId) : true));
  const staffCount = (await sb.from("User").select("id", { count: "exact", head: true }).eq("active", true)).count ?? 0;
  const mgr = atLeast(user.role, "TRAINER"); // trainers write SOPs too
  const [fileUrls, clients, locations, myChecks] = await Promise.all([
    signedUrls(sops.map((s) => s.filePath)),
    mgr ? sb.from("Client").select("id, name").order("name").then((r) => (must(r, "clients") as Pick<Client, "id" | "name">[]).filter((c) => !scope || scope.clientIds.includes(c.id))) : [],
    mgr ? sb.from("Location").select("id, name").eq("active", true).order("name").then((r) => (must(r, "locations") as Pick<Location, "id" | "name">[]).filter((l) => !scope || scope.locationIds.includes(l.id))) : [],
    // This person's step ticks for today (a fresh list every day).
    sb.from("SopCheck").select("sopId, version, step").eq("userId", user.id).eq("day", today()).then((r) => must(r, "SOP ticks") as { sopId: string; version: number; step: number }[]),
  ]);
  const checksFor = (s: Sop) => myChecks.filter((c) => c.sopId === s.id && c.version === s.version).map((c) => c.step);
  // Someone limited to certain places can't edit company-wide SOPs or ones outside their places.
  const canEdit = (s: Sop) => mgr && (!scope || (s.locationId ? scope.locationIds.includes(s.locationId) : !!s.clientId && scope.clientIds.includes(s.clientId)));
  const scopes = { clients, locations };
  const newScope = scopeValue(parseScope(preset));
  const groups = new Map<string, typeof sops>();
  for (const s of sops) groups.set(s.category, [...(groups.get(s.category) ?? []), s]);

  return (
    <>
      <PageHeader title="SOPs" subtitle="Standard operating procedures. Mark each one as read." />
      {sp.error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <form className="mb-4"><input name="q" defaultValue={q} className="input max-w-sm" placeholder="Search SOPs…" /></form>
      {[...groups.entries()].map(([cat, list]) => (
        <section key={cat} className="mb-5">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{cat}</h2>
          <div className="space-y-2">
            {list.map((s) => {
              const acked = s.acks.some((a) => a.userId === user.id && a.version === s.version);
              const current = s.acks.filter((a) => a.version === s.version);
              const quiz = readQuiz(s.quiz);
              const tried = sp.quiz === s.id && sp.total ? { score: Number(sp.score), total: Number(sp.total), wrong: (sp.wrong ?? "").split(",").filter(Boolean).map(Number) } : undefined;
              return (
                <details key={s.id} id={s.id} className="card scroll-mt-20" open={sp.quiz === s.id}>
                  <summary className="flex cursor-pointer items-center justify-between gap-2">
                    <span className="font-semibold">{s.title}{s.location && <span className="ml-2 text-xs font-normal text-slate-500"><MapPin className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{s.location.name}</span>}{s.client && <span className="ml-2 text-xs font-normal text-slate-500"><Building2 className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{s.client.name}</span>}</span>
                    <span className={`badge ${acked ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>{acked ? "read" : "to read"}</span>
                  </summary>
                  <SopContent sop={s} fileUrl={s.filePath ? fileUrls[s.filePath] : undefined} checks={checksFor(s)} />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
                    <span>Version {s.version} · updated {fmtDate(s.updatedAt)}{mgr && ` · read by ${current.length}/${staffCount}: ${current.map((a) => a.user.name.split(" ")[0]).join(", ") || "nobody yet"}`}</span>
                    {!acked && !quiz.length && <AckButton id={s.id} />}
                    {quiz.length > 0 && <span>Has a quiz</span>}
                  </div>
                  {quiz.length > 0 && (!acked || tried) && <Quiz sopId={s.id} version={s.version} quiz={quiz} result={tried} />}
                  {canEdit(s) && (
                    <details className="mt-3 border-t border-slate-100 pt-2">
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Edit</summary>
                      <SopForm sop={s} scope={scopeValue(s)} scopes={scopes} back="/sops" />
                    </details>
                  )}
                </details>
              );
            })}
          </div>
        </section>
      ))}
      {mgr && (
        <details id="new" className="card max-w-2xl" open={!!newScope}>
          <summary className="cursor-pointer font-semibold text-brand-600">New SOP</summary>
          <SopForm key={newScope} scope={newScope} scopes={scopes} back="/sops" />
        </details>
      )}
    </>
  );
}
