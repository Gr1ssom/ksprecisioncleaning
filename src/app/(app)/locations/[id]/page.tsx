import { KeyRound } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { RoomHeatmap } from "@/components/RoomHeatmap";
import type { Client, Location, Sop } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { layoutsWithTasks } from "@/lib/rooms";
import { PageHeader } from "@/components/ui";
import { createLayout } from "@/app/actions/manage";
import { SopForm } from "@/components/SopForm";
import { SopContent } from "@/components/SopContent";
import { signedUrls } from "@/lib/storage";
import { LocationForm } from "../LocationForm";
import { PlanPreview } from "./PlanPreview";
import { roomTimeReport } from "@/lib/reports";
import { requireLocation, visibleClientIds } from "@/lib/access";
import { atLeast, isLead } from "@/lib/session";
import { showAccessNotes } from "@/lib/scopeRules";
import { today } from "@/lib/format";
import { RoomTimeTable } from "@/components/RoomTimeTable";

export const dynamic = "force-dynamic";

export default async function LocationPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  await requireLocation(user, id);
  const sb = admin();
  const loc = must(await sb.from("Location").select("*, client:Client(name), sops:Sop(*)").eq("id", id).maybeSingle(), "location") as (Location & { client: Pick<Client, "name"> | null; sops: Sop[] }) | null;
  if (!loc) notFound();
  // SOPs for this site, plus the ones written for its client as a whole.
  if (loc.clientId) loc.sops.push(...(must(await sb.from("Sop").select("*").eq("clientId", loc.clientId), "client SOPs") as Sop[]));
  loc.sops.sort((a, b) => a.title.localeCompare(b.title));
  const sopFiles = await signedUrls(loc.sops.map((s) => s.filePath));
  const mgr = isLead(user.role);
  const canSop = atLeast(user.role, "TRAINER"); // trainers write SOPs for the places they look after
  const clientIds = mgr ? await visibleClientIds(user) : null;
  const [layouts, clients, report, myJobs] = await Promise.all([
    layoutsWithTasks(id),
    mgr ? (must(await sb.from("Client").select("id, name").order("name"), "clients") as Pick<Client, "id" | "name">[]).filter((c) => !clientIds || clientIds.includes(c.id)) : [],
    mgr ? roomTimeReport(id, 90) : null,
    mgr ? [] : (must(await sb.from("Assignment").select("userId, date, status").eq("locationId", id).eq("userId", user.id).in("status", ["SCHEDULED", "IN_PROGRESS"]), "jobs") as { userId: string | null; date: string; status: string }[]),
  ]);
  // Key box and alarm details: managers always; field roles only on the day of their own job here.
  const showAccess = mgr || myJobs.some((j) => showAccessNotes(j, user.id, today()));

  return (
    <>
      <PageHeader title={loc.name} subtitle={loc.address + (loc.client ? ` · ${loc.client.name}` : "")}
        action={mgr && <Link href={`/jobs/new?locationId=${loc.id}`} className="btn-primary">New job</Link>} />
      {loc.accessNotes && (showAccess
        ? <div className="card mb-5 text-sm"><KeyRound className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{loc.accessNotes}</div>
        : <div className="card mb-5 text-sm text-slate-500"><KeyRound className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Access notes show on the day of your job here.</div>)}

      <section className="mb-6">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="h2">Floor plans</h2>
          {mgr && (
            <form action={createLayout} className="flex gap-2">
              <input type="hidden" name="locationId" value={loc.id} />
              <input name="name" className="input w-36" placeholder="e.g. Upstairs" />
              <button className="btn-secondary">Add</button>
            </form>
          )}
        </div>
        {layouts.length === 0 ? (
          <p className="muted">No floor plans yet.{mgr && " Add one, then upload a photo of the plan (or draw on the grid) and trace each room."}</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {layouts.map((l) => (
              <div key={l.id} className="card">
                <div className="mb-2 flex items-center justify-between">
                  <div className="font-semibold">{l.name} <span className="text-xs font-normal text-slate-500">· {l.rooms.length} rooms</span></div>
                  {mgr && <Link href={`/locations/${loc.id}/layouts/${l.id}`} className="btn-secondary text-xs">Edit rooms</Link>}
                </div>
                <PlanPreview layout={l} />
              </div>
            ))}
          </div>
        )}
      </section>

      {report && report.rooms.length > 0 && (
        <section className="mb-6">
          <div className="mb-2 flex items-center justify-between"><h2 className="h2">Where time goes (90 days)</h2><Link href={`/reports?locationId=${loc.id}`} className="text-sm text-brand-600">Client report →</Link></div>
          {layouts.some((l) => l.rooms.length) && (
            <div className="mb-3">
              <RoomHeatmap layouts={layouts.filter((l) => l.rooms.length).map((l) => ({ id: l.id, name: l.name, imageUrl: l.imageUrl, aspect: l.aspect, rooms: l.rooms }))}
                minutes={Object.fromEntries(report.rooms.map((r) => [r.roomId, r.avgMin]))} />
            </div>
          )}
          <RoomTimeTable report={report} />
        </section>
      )}

      <section className="mb-6">
        <h2 className="h2 mb-2">Location SOPs</h2>
        <div className="space-y-3">
          {loc.sops.map((s) => (
            <details key={s.id} className="card">
              <summary className="cursor-pointer font-semibold">{s.title} <span className="text-xs font-normal text-slate-500">· {s.category} · v{s.version}{s.clientId && ` · all ${loc.client?.name ?? "client"} locations`}</span></summary>
              <SopContent sop={s} fileUrl={s.filePath ? sopFiles[s.filePath] : undefined} />
              {canSop && (s.clientId
                ? <Link href={`/sops#${s.id}`} className="mt-2 inline-flex min-h-11 items-center text-sm underline underline-offset-2">Edit on the SOPs page</Link>
                : (
                  <details className="mt-3 border-t border-slate-100 pt-2">
                    <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Edit</summary>
                    <SopForm sop={s} scope={`location:${loc.id}`} back={`/locations/${loc.id}`} />
                  </details>
                ))}
            </details>
          ))}
          {loc.sops.length === 0 && <p className="muted">No SOPs for this location or its client. Company SOPs still apply.</p>}
          {canSop && (
            <details className="card">
              <summary className="cursor-pointer font-semibold text-brand-600">Add SOP for this location</summary>
              <SopForm scope={`location:${loc.id}`} back={`/locations/${loc.id}`} />
            </details>
          )}
        </div>
      </section>

      {mgr && (
        <details className="card max-w-2xl">
          <summary className="cursor-pointer font-semibold">Location settings</summary>
          <div className="mt-3"><LocationForm loc={loc} clients={clients} /></div>
        </details>
      )}
    </>
  );
}
