import { BookOpen, KeyRound, StickyNote } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { usualRoomMinutes } from "@/lib/reports";
import { signedUrls } from "@/lib/storage";
import type { Assignment, Checkin, Location, Profile, RoomPhoto, RoomSession, RoomTaskCheck, ServiceType, Sop, TimeEntry } from "@/lib/types";
import { requireUser } from "@/lib/auth";
import { layoutsWithTasks } from "@/lib/rooms";
import { Badge, FenceBadge, PageHeader } from "@/components/ui";
import { GeoForm } from "@/components/GeoForm";
import { siteCheckIn, siteCheckOut } from "@/app/actions/field";
import { fmtDate, fmtDateTime, fmtTime, hoursBetween, today } from "@/lib/format";
import { RoomMap, type RoomLog } from "./RoomMap";
import { Briefing } from "./Briefing";
import { ClaimButton } from "@/components/ClaimButton";
import { canOpenJob, canOpenLocation, canWorkJob } from "@/lib/access";
import { isLead } from "@/lib/session";
import { showAccessNotes } from "@/lib/scopeRules";
import { jobBriefing } from "@/lib/briefing";
import { needsBriefing } from "@/lib/briefingRules";
import { sopApplies } from "@/lib/sops";
import { TaskList, StatusButtons } from "./JobControls";

export const dynamic = "force-dynamic";

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const sb = admin();
  type TE = TimeEntry;
  type Who = { user: Pick<Profile, "name"> | null };
  const raw = must(await sb.from("Assignment").select(`*, location:Location(*), user:User!Assignment_userId_fkey(name),
      serviceType:ServiceType(name), checkins:Checkin(*, user:User(name)), timeEntry:TimeEntry(*), roomSessions:RoomSession(*, user:User(name)), roomChecks:RoomTaskCheck(*), roomPhotos:RoomPhoto(*)`)
    .eq("id", id).maybeSingle(), "job") as (Assignment & {
      location: Location; user: Pick<Profile, "name"> | null; serviceType: Pick<ServiceType, "name"> | null;
      checkins: (Checkin & { user: Pick<Profile, "name"> })[]; timeEntry: TE | TE[] | null; roomSessions: (RoomSession & Who)[]; roomChecks: RoomTaskCheck[]; roomPhotos: RoomPhoto[];
    }) | null;
  if (!raw) notFound();
  const a = { ...raw, timeEntry: Array.isArray(raw.timeEntry) ? raw.timeEntry[0] ?? null : raw.timeEntry };
  a.checkins.sort((x, y) => x.at.localeCompare(y.at));
  if (!(await canOpenJob(user, a))) notFound();
  const lead = isLead(user.role);
  const mine = a.userId === user.id;
  const layouts = await layoutsWithTasks(a.locationId, a.serviceTypeId);
  const [sops, usual, photoUrls, mayWork, mayOpenLocation, briefing] = await Promise.all([
    // Every SOP that applies here: this location's, its client's, and company-wide ones.
    sb.from("Sop").select("*").order("title").then((r) => (must(r, "SOPs") as Sop[]).filter((x) => sopApplies(x, { id: raw.locationId, clientId: raw.location.clientId }))),
    usualRoomMinutes(layouts.flatMap((l) => l.rooms.map((r) => r.id))),
    signedUrls(a.roomPhotos.map((p) => p.path)),
    canWorkJob(user, a),
    canOpenLocation(user, a.locationId),
    // What the assigned person still has to acknowledge (for them: gates the map; for others: shown on the report).
    a.userId ? jobBriefing(a, raw.location.clientId, a.userId, layouts) : null,
  ]);
  const openShift = a.userId === null && a.status === "SCHEDULED";
  // Key box and alarm details: managers in scope always; the assigned person only on the day or while on site.
  const seeAccess = lead ? mayWork : showAccessNotes(a, user.id, today());
  const mustBrief = mine && a.status === "IN_PROGRESS" && !!briefing && needsBriefing({ acked: !!briefing.ackedAt, ...briefing });
  const briefFiles = mustBrief ? await signedUrls(briefing!.newSops.map((x) => x.filePath)) : {};
  const allRooms = layouts.flatMap((l) => l.rooms);
  const firstVisit = !!briefing && allRooms.length > 0 && allRooms.every((r) => (briefing.newTasks[r.id]?.length ?? 0) === r.tasks.length);
  const photos: Record<string, { id: string; kind: "before" | "after"; url: string }[]> = {};
  for (const p of [...a.roomPhotos].sort((x, y) => x.createdAt.localeCompare(y.createdAt)))
    if (photoUrls[p.path]) (photos[p.roomId] ??= []).push({ id: p.id, kind: p.kind, url: photoUrls[p.path] });

  const inProgress = a.status === "IN_PROGRESS";
  const canWork = inProgress && mayWork && !mustBrief;
  const spentSec: Record<string, number> = {};
  for (const s of a.roomSessions) if (s.endedAt) spentSec[s.roomId] = (spentSec[s.roomId] ?? 0) + (Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 1000;
  const open = a.roomSessions.find((s) => !s.endedAt && (s.userId === user.id || !mine));
  // The map doubles as the report: per room, who started and stopped when, and when each task was ticked.
  const log: Record<string, RoomLog> = {};
  const logFor = (roomId: string) => (log[roomId] ??= { sessions: [], checks: {}, ackedAt: briefing?.roomAckedAt[roomId] ? fmtTime(briefing.roomAckedAt[roomId]) : null });
  for (const s of [...a.roomSessions].sort((x, y) => x.startedAt.localeCompare(y.startedAt)))
    logFor(s.roomId).sessions.push({ who: s.user?.name ?? "", from: fmtTime(s.startedAt), to: s.endedAt ? fmtTime(s.endedAt) : null });
  const tickers = [...new Set(a.roomChecks.map((c) => c.userId))];
  const names = Object.fromEntries((tickers.length ? (must(await sb.from("User").select("id, name").in("id", tickers), "team") as Pick<Profile, "id" | "name">[]) : []).map((u) => [u.id, u.name]));
  for (const c of a.roomChecks) logFor(c.roomId).checks[c.label] = { at: fmtTime(c.doneAt), who: names[c.userId] ?? "" };
  for (const roomId of Object.keys(briefing?.roomAckedAt ?? {})) logFor(roomId);
  const tasks = a.tasks ?? [];

  return (
    <>
      <PageHeader
        title={a.location.name}
        subtitle={`${a.serviceType?.name ?? "Clean"} · ${fmtDate(a.date)} · ${a.startTime}${a.endTime ? `–${a.endTime}` : ""} · ${a.user?.name ?? "Unassigned"}`}
        action={<div className="flex items-center gap-2"><Badge value={a.status} />{lead && mayWork && <Link href={`/jobs/${a.id}/edit`} className="btn-secondary">Edit</Link>}</div>}
      />
      {sp.done && <div className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Checked out. Nice work!</div>}

      <div className="mb-5 grid gap-3 md:grid-cols-3">
        <div className="card md:col-span-2">
          <div className="text-xs text-slate-500">{a.location.address}</div>
          {a.location.accessNotes && (seeAccess
            ? <p className="mt-2 text-sm"><KeyRound className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{a.location.accessNotes}</p>
            : mine && a.status === "SCHEDULED" && <p className="mt-2 text-sm text-slate-500"><KeyRound className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Access notes show on the day of the job.</p>)}
          {a.notes && <p className="mt-2 text-sm"><StickyNote className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{a.notes}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <a className="btn-secondary" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${encodeURIComponent(a.location.address)}`}>Directions</a>
            {mayOpenLocation && <Link className="btn-secondary" href={`/locations/${a.locationId}`}>Location & SOPs</Link>}
            <Link className="btn-secondary" href={`/issues?new=1&locationId=${a.locationId}&back=/jobs/${a.id}`}>Report issue</Link>
          </div>
        </div>
        <div className="card">
          {openShift && !lead && (
            <div>
              <p className="mb-2 text-sm text-slate-600">This shift is open. Claim it to add it to your jobs.</p>
              <ClaimButton id={a.id} className="btn-success w-full" />
            </div>
          )}
          {a.status === "SCHEDULED" && mayWork && (
            <GeoForm action={siteCheckIn} submitLabel="Check in">
              <input type="hidden" name="assignmentId" value={a.id} />
            </GeoForm>
          )}
          {inProgress && mayWork && (
            <GeoForm action={siteCheckOut} submitLabel="Check out" className="btn-danger w-full">
              <input type="hidden" name="assignmentId" value={a.id} />
              <input name="note" className="input" placeholder="Note for the client or manager (optional)" />
            </GeoForm>
          )}
          {a.timeEntry && (
            <div className="mt-2 text-sm text-slate-600">
              On site: <b>{hoursBetween(a.timeEntry.clockIn, a.timeEntry.clockOut ?? new Date()).toFixed(2)} h</b>
              {a.timeEntry.approved && <span className="badge ml-2 bg-emerald-100 text-emerald-700">approved</span>}
            </div>
          )}
          {lead && mayWork && <StatusButtons id={a.id} status={a.status} />}
        </div>
      </div>

      {mustBrief && (
        <Briefing assignmentId={a.id} firstVisit={firstVisit}
          sops={briefing!.newSops.map((x) => ({
            id: x.id, title: x.title, version: x.version, scope: x.locationId ? "this location" : x.clientId ? "this client" : "company",
            steps: x.body.split("\n").map((l) => l.trim()).filter(Boolean), linkUrl: x.linkUrl, fileUrl: x.filePath ? briefFiles[x.filePath] ?? null : null, fileName: x.fileName,
          }))}
          rooms={allRooms.map((r) => ({ id: r.id, name: r.name, labels: briefing!.newTasks[r.id] ?? [], all: (briefing!.newTasks[r.id]?.length ?? 0) === r.tasks.length }))} />
      )}

      {layouts.some((l) => l.rooms.length) ? (
        <section className="mb-6">
          <h2 className="h2 mb-2">Room map</h2>
          {!inProgress && a.status === "SCHEDULED" && <p className="muted mb-2">Check in to start room timers and tick off tasks.</p>}
          {mustBrief && <p className="muted mb-2">Acknowledge what&apos;s new above to unlock the rooms.</p>}
          <RoomMap assignmentId={a.id} layouts={layouts.filter((l) => l.rooms.length)} canWork={canWork}
            checks={a.roomChecks.map((c) => `${c.roomId}|${c.label}`)} spentSec={spentSec}
            active={open ? { roomId: open.roomId, startedAt: open.startedAt } : null} usual={usual} photos={photos}
            newTasks={mine && inProgress ? briefing?.newTasks ?? {} : {}} log={log} report={!mine || a.status === "COMPLETED"}
            briefedAt={briefing?.ackedAt ? fmtTime(briefing.ackedAt) : null} />
        </section>
      ) : lead ? (
        <p className="muted mb-6">No floor plan yet. <Link className="text-brand-600 underline" href={`/locations/${a.locationId}`}>Trace one on the location</Link> to unlock the room map and room timers.</p>
      ) : null}

      <div className="grid gap-5 md:grid-cols-2">
        {tasks.length > 0 && (
          <section>
            <h2 className="h2 mb-2">Job checklist</h2>
            <TaskList id={a.id} tasks={tasks} canWork={canWork} />
          </section>
        )}
        <section>
          <h2 className="h2 mb-2">SOPs</h2>
          <div className="card divide-y divide-slate-100 py-1 text-sm">
            {sops.map((s) => <Link key={s.id} href={`/sops#${s.id}`} className="flex min-h-11 items-center text-slate-800 underline-offset-2 hover:underline"><BookOpen className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{s.title}</Link>)}
          </div>
        </section>
        {a.checkins.length > 0 && (
          <section>
            <h2 className="h2 mb-2">Check-in log</h2>
            <div className="card divide-y divide-slate-100 p-0 text-sm">
              {a.checkins.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 p-3">
                  <span><Badge value={c.type} /> {c.user.name} · {fmtDateTime(c.at)}{c.note && <span className="block text-xs text-slate-500">“{c.note}”</span>}</span>
                  <FenceBadge within={c.withinFence} distance={c.distanceM} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
