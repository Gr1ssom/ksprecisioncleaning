import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { lastSignIns } from "@/lib/authUsers";
import { Badge, PageHeader, Stat } from "@/components/ui";
import { assignableRoles, canManage, ROLE_INFO } from "@/lib/team";
import { fmtDate, fmtDateTime, hoursBetween, money, today, todayUTC } from "@/lib/format";
import type { Assignment, Location, Profile, TimeEntry } from "@/lib/types";
import { EmployeeForm } from "../EmployeeForm";
import { scopeOptions } from "@/lib/scopeAdmin";
import { EmployeeActions } from "./EmployeeActions";
import { loadTraining } from "@/lib/training";
import { scopeOf } from "@/lib/access";
import { clientInScope, locationInScope } from "@/lib/scopeRules";
import { Onboarding, Signoffs } from "../training/PersonTraining";
import { Notes, Paperwork, Reviews } from "./PeoplePanels";
import { signedUrls } from "@/lib/storage";
import type { HiringDoc, PerformanceReview, TeamNote } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Employee({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ added?: string; error?: string }> }) {
  const me = await requireUser("MANAGER");
  const { id } = await params;
  const sp = await searchParams;
  const sb = admin();
  const emp = must(await sb.from("User").select("*").eq("id", id).maybeSingle(), "team member") as Profile | null;
  if (!emp) notFound();
  const manageable = canManage(me, emp);
  const isSelf = emp.id === me.id;
  const field = emp.role === "STAFF" || emp.role === "TRAINER";
  const [entries, jobs, signIns, training, myScope, locs, sopRows] = await Promise.all([
    sb.from("TimeEntry").select("clockIn, clockOut, approved").eq("userId", id).gte("clockIn", todayUTC(-30).toISOString()).then((r) => must(r, "hours") as Pick<TimeEntry, "clockIn" | "clockOut" | "approved">[]),
    sb.from("Assignment").select("id, date, startTime, status, location:Location(name)").eq("userId", id).gte("date", today(-14)).order("date", { ascending: false }).limit(8)
      .then((r) => must(r, "jobs") as unknown as (Pick<Assignment, "id" | "date" | "startTime" | "status"> & { location: Pick<Location, "name"> })[]),
    lastSignIns(),
    loadTraining([id]),
    scopeOf(me.id, me.role),
    field ? sb.from("Location").select("id, name").eq("active", true).order("name").then((r) => must(r, "locations") as { id: string; name: string }[]) : [],
    field ? sb.from("Sop").select("id, title, locationId, clientId").order("title").then((r) => must(r, "SOPs") as { id: string; title: string; locationId: string | null; clientId: string | null }[]) : [],
  ]);
  const owner = me.role === "OWNER";
  const mayReview = owner || (manageable && !isSelf);
  const [notes, reviews, docs, people] = await Promise.all([
    owner ? sb.from("TeamNote").select("*").eq("userId", id).order("createdAt", { ascending: false }).then((r) => must(r, "notes") as TeamNote[]) : [],
    mayReview ? sb.from("PerformanceReview").select("*").eq("userId", id).order("reviewDate", { ascending: false }).then((r) => must(r, "reviews") as PerformanceReview[]) : [],
    owner ? sb.from("HiringDoc").select("*").eq("userId", id).order("createdAt", { ascending: false }).then((r) => must(r, "paperwork") as HiringDoc[]) : [],
    sb.from("User").select("id, name").then((r) => must(r, "team") as { id: string; name: string }[]),
  ]);
  const urls = await signedUrls([...reviews.map((r) => r.filePath), ...docs.map((d) => d.filePath)], 600);
  const names = Object.fromEntries(people.map((p) => [p.id, p.name]));
  const trainLocs = locs.filter((l) => locationInScope(myScope, l.id));
  const trainSops = sopRows.filter((o) => (o.locationId ? locationInScope(myScope, o.locationId) : o.clientId ? clientInScope(myScope, o.clientId) : true)).map((o) => ({ id: o.id, name: o.title }));
  // Scope is set by whoever manages this person; nobody edits their own, and owners have none.
  const scope = manageable && !isSelf && emp.role !== "OWNER" ? await scopeOptions(me, emp.id) : undefined;
  const hours30 = entries.reduce((s, e) => s + hoursBetween(e.clockIn, e.clockOut), 0);
  const weekStart = todayUTC(-((todayUTC().getUTCDay() + 6) % 7));
  const hoursWeek = entries.filter((e) => new Date(e.clockIn) >= weekStart).reduce((s, e) => s + hoursBetween(e.clockIn, e.clockOut), 0);

  return (
    <>
      <Link href="/team" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-slate-500"><ArrowLeft className="h-4 w-4" />Team</Link>
      <PageHeader title={emp.name} subtitle={`${emp.email}${emp.phone ? ` · ${emp.phone}` : ""}`}
        action={<div className="flex items-center gap-2"><Badge value={emp.role} label={ROLE_INFO[emp.role].label.toLowerCase()} />{!emp.active && <span className="badge bg-slate-100 text-slate-500">turned off</span>}</div>} />
      {sp.error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      {sp.added && <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Added. They can sign in now with their email and the starting password you set.</div>}

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Hours this week" value={hoursWeek.toFixed(1)} />
        <Stat label="Hours, 30 days" value={hours30.toFixed(1)} />
        <Stat label="Last signed in" value={<span className="text-base">{signIns[id] ? fmtDateTime(signIns[id]!) : "Never"}</span>} />
        {me.role === "OWNER" ? <Stat label="Pay rate" value={`${money(emp.hourlyRate)}/h`} hint={emp.payType === "1099" ? "1099 contractor" : "W-2 employee"} /> : <Stat label="Member since" value={<span className="text-base">{fmtDate(emp.createdAt)}</span>} />}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <section className="card">
          <h2 className="h2 mb-3">Details and access</h2>
          {manageable || isSelf ? (
            <EmployeeForm emp={emp} roles={isSelf ? [emp.role] : assignableRoles(me)} showPay={me.role === "OWNER"} lockRole={isSelf} scope={scope} />
          ) : (
            <p className="text-sm text-slate-600">{ROLE_INFO[emp.role].summary} Only the owner can change a {ROLE_INFO[emp.role].label.toLowerCase()}.</p>
          )}
        </section>
        <div className="space-y-5">
          {(manageable || isSelf) && (
            <section className="card">
              <h2 className="h2 mb-3">Login</h2>
              <EmployeeActions id={emp.id} name={emp.name} active={emp.active} isSelf={isSelf} />
            </section>
          )}
          {training.steps.length > 0 && (
            <section id="onboarding" className="card scroll-mt-20">
              <Onboarding userId={emp.id} steps={training.steps} done={training.done} canTick={manageable || isSelf} back={`/team/${emp.id}#onboarding`} />
            </section>
          )}
          {field && (
            <section id="training" className="card scroll-mt-20">
              <div className="mb-2 flex items-center justify-between gap-2"><h2 className="h2">Training</h2><Link href="/team/training" className="text-sm text-slate-600 underline underline-offset-2">Everyone</Link></div>
              <Signoffs userId={emp.id} signoffs={training.signoffs} locations={trainLocs} sops={trainSops} canSign={manageable && !isSelf} back={`/team/${emp.id}#training`} />
            </section>
          )}
          {owner && <section id="paperwork" className="card scroll-mt-20"><Paperwork userId={emp.id} payType={emp.payType ?? "W2"} startDate={emp.startDate ?? null} docs={docs} urls={urls} /></section>}
          {mayReview && <section id="reviews" className="card scroll-mt-20"><Reviews userId={emp.id} reviews={reviews} urls={urls} names={names} canEdit={mayReview} /></section>}
          {owner && !isSelf && <section id="notes" className="card scroll-mt-20"><Notes userId={emp.id} notes={notes} names={names} /></section>}
          <section className="card">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="h2">Recent work orders</h2>
              {me.role === "OWNER" && <Link href="/reports/people" className="text-sm text-slate-600 underline underline-offset-2">Pay and performance</Link>}
            </div>
            {jobs.length ? (
              <ul className="divide-y divide-slate-100 text-sm">
                {jobs.map((j) => (
                  <li key={j.id}><Link href={`/jobs/${j.id}`} className="flex min-h-11 items-center justify-between gap-2"><span>{fmtDate(j.date)} · {j.location.name}</span><Badge value={j.status} /></Link></li>
                ))}
              </ul>
            ) : <p className="text-sm text-slate-500">No work orders in the last two weeks.</p>}
          </section>
        </div>
      </div>
    </>
  );
}
