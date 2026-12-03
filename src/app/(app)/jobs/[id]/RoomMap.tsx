"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BellRing, CheckCheck, ChevronRight, MessageSquareText, Play, Square, StickyNote } from "lucide-react";
import { FloorPlan } from "@/components/FloorPlan";
import { PhotoInput } from "@/components/PhotoInput";
import { ZoomPan } from "@/components/ZoomPan";
import { roomIcon } from "@/components/roomIcons";
import { addRoomPhoto } from "@/app/actions/field";
import { fieldOp } from "@/lib/offline";
import type { FieldOp } from "@/lib/fieldOps";
import { useSynced } from "@/components/useSynced";
import { Briefing, type BriefingData } from "./Briefing";
import { useOfflineStart } from "@/components/useOfflineStart";
import type { PlanLayout } from "@/lib/rooms";

type Photo = { id: string; kind: "before" | "after"; url: string };
/** What happened in a room on this job, for the report: timer runs, task ticks, acknowledgement. Times are already formatted. */
const EMPTY: string[] = [];
/** A cleaner's note on a room: from this visit, or an earlier one (shown so the next cleaner knows). */
export type RoomNoteView = { id: string; body: string; who: string; at: string; thisVisit: boolean };
export type RoomLog = { sessions: { who: string; from: string; to: string | null }[]; checks: Record<string, { at: string; who: string }>; ackedAt: string | null };

const fmtDur = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h ? `${h}h ${m}m` : `${m}:${String(s).padStart(2, "0")}`;
};

export function RoomMap({ assignmentId, layouts, checks, spentSec, active, canWork: serverCanWork, canStart = false, usual, photos, notes = {}, newTasks = {}, log = {}, report = false, briefedAt = null, briefing = null }: {
  assignmentId: string; layouts: PlanLayout[]; checks: string[];
  /** Checked in on the phone but not sent yet (no signal): work may start. */
  canStart?: boolean;
  spentSec: Record<string, number>; // closed timer seconds per room
  active: { roomId: string; startedAt: string } | null; canWork: boolean;
  usual: Record<string, number>; // average minutes per visit, from history
  photos: Record<string, Photo[]>;
  /** roomId → cleaners' notes, newest first. */
  notes?: Record<string, RoomNoteView[]>;
  /** roomId → tasks the assigned person must acknowledge before working that room. */
  newTasks?: Record<string, string[]>;
  log?: Record<string, RoomLog>;
  /** Show the per-room report table (for managers, trainers, and on finished jobs). */
  report?: boolean;
  /** When the assigned person acknowledged what was new at the start of the job. */
  briefedAt?: string | null;
  /** What the assigned person must read and acknowledge before the rooms unlock (null = nothing). */
  briefing?: BriefingData | null;
}) {
  const mayWork = useOfflineStart(assignmentId, canStart) || serverCanWork;
  // Acknowledgements show at once and hold while offline; the server's answer replaces them on refresh.
  const [briefed, setBriefed] = useSynced(!briefing);
  const [ackedRooms, setAcked] = useSynced<string[]>(EMPTY);
  const canWork = mayWork && briefed;
  const route = useMemo(() => layouts.flatMap((l) => l.rooms.map((r) => ({ ...r, layoutId: l.id }))), [layouts]);
  // Shown at once and kept on the phone if there's no signal; the server's copy replaces it on refresh.
  const [optChecks, setChecks] = useSynced(checks);
  const [optActive, setOptActive] = useSynced(active);
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const send = async (body: FieldOp) => {
    const r = await fieldOp(body);
    if ("error" in r) setErr(r.error);
    if (!("queued" in r)) router.refresh();
  };
  const checked = useMemo(() => new Set(optChecks), [optChecks]);
  const progress = (r: (typeof route)[number]) => ({ done: r.tasks.filter((t) => checked.has(`${r.id}|${t.label}`)).length, of: r.tasks.length });
  const isDone = (r: (typeof route)[number]) => { const p = progress(r); return p.of > 0 && p.done === p.of; };
  const nextRoom = route.find((r) => !isDone(r)) ?? null;

  const [selected, setSelected] = useState<string | null>(active?.roomId ?? nextRoom?.id ?? null);
  const room = route.find((r) => r.id === selected) ?? null;
  const [layoutId, setLayoutId] = useState(room?.layoutId ?? layouts[0]?.id);
  useEffect(() => { if (room && room.layoutId !== layoutId) setLayoutId(room.layoutId); }, [room, layoutId]);
  const layout = layouts.find((l) => l.id === layoutId) ?? layouts[0];
  const panel = useRef<HTMLDivElement>(null);

  const [pending, start] = useTransition();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const total = (roomId: string) => (spentSec[roomId] ?? 0) + (optActive?.roomId === roomId ? Math.max(0, now - new Date(optActive.startedAt).getTime()) / 1000 : 0);

  const allTasks = route.reduce((s, r) => s + r.tasks.length, 0);
  const allDone = route.reduce((s, r) => s + progress(r).done, 0);
  const roomsDone = route.filter(isDone).length;
  const order = Object.fromEntries(route.map((r, i) => [r.id, i + 1]));

  const pick = (id: string) => { setSelected(id); setTimeout(() => panel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50); };
  // Each tap shows at once (state set outside the transition); sending runs in the background.
  // `ack`: the person confirmed this room's new tasks ("Got it, start this room"); remembered here so it holds offline too.
  const startHere = (id: string, ack = false) => {
    if (ack) setAcked([...ackedRooms, id]);
    setOptActive({ roomId: id, startedAt: new Date().toISOString() });
    start(() => send({ op: "startRoom", assignmentId, roomId: id, ...(ack ? { ack: true } : {}) }));
  };
  const ackBriefing = () => { setBriefed(true); start(() => send({ op: "ackBriefing", assignmentId })); };
  const stopHere = () => { setOptActive(null); start(() => send({ op: "stopRoom", assignmentId })); };
  const toggle = (roomId: string, label: string) => {
    const key = `${roomId}|${label}`, done = !optChecks.includes(key);
    setChecks(done ? [...optChecks, key] : optChecks.filter((k) => k !== key));
    start(() => send({ op: "setRoomTask", assignmentId, roomId, label, done }));
  };
  const finish = (r: (typeof route)[number]) => {
    const remaining = r.tasks.filter((t) => !checked.has(`${r.id}|${t.label}`)).map((t) => t.label);
    setChecks([...new Set([...optChecks, ...remaining.map((l) => `${r.id}|${l}`)])]);
    const wasTiming = optActive?.roomId === r.id;
    if (wasTiming) setOptActive(null);
    const after = route.find((x) => x.id !== r.id && !isDone(x));
    if (after) setSelected(after.id);
    start(async () => {
      await send({ op: "finishRoom", assignmentId, roomId: r.id, labels: remaining });
      if (wasTiming) await send({ op: "stopRoom", assignmentId });
    });
  };

  if (!layout) return null;
  const sec = room ? total(room.id) : 0;
  const typical = room ? usual[room.id] : undefined;
  const over = room && typical ? sec / 60 > typical * 1.25 : false;
  const RoomIcon = room ? roomIcon(room.type) : null;
  const fresh = room && canWork && !ackedRooms.includes(room.id) ? newTasks[room.id] ?? [] : [];
  const mustAck = fresh.length > 0;
  const roomLog = room ? log[room.id] : undefined;

  return (
    <div className="space-y-3">
      {mayWork && !briefed && briefing && <Briefing {...briefing} pending={pending} onAck={ackBriefing} />}
      {err && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{err}</div>}
      {/* Progress + next room */}
      <div className="card flex flex-wrap items-center gap-3 p-3">
        <div className="min-w-40 flex-1">
          <div className="flex justify-between text-xs text-slate-500"><span>{roomsDone}/{route.length} rooms</span><span>{allDone}/{allTasks} tasks</span></div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-2 rounded-full bg-emerald-500 transition-all" style={{ width: `${allTasks ? (allDone / allTasks) * 100 : 0}%` }} /></div>
        </div>
        {nextRoom && nextRoom.id !== selected && (
          <button type="button" onClick={() => pick(nextRoom.id)} className="btn-secondary">Next: {order[nextRoom.id]}. {nextRoom.name}<ChevronRight className="h-4 w-4" /></button>
        )}
        {!nextRoom && route.length > 0 && <span className="badge bg-emerald-100 text-emerald-700">All rooms done</span>}
      </div>

      {/* Route strip */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
        {route.map((r) => {
          const p = progress(r), on = optActive?.roomId === r.id, done = isDone(r);
          return (
            <button key={r.id} type="button" onClick={() => pick(r.id)}
              className={`flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-3 text-sm font-semibold ${selected === r.id ? "border-ink bg-ink text-paper" : "border-slate-300 bg-surface text-slate-700"}`}>
              <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] text-white ${done ? "bg-emerald-600" : on ? "animate-pulse bg-blue-600" : p.done ? "bg-amber-500" : "bg-slate-400"}`}>{done ? "✓" : order[r.id]}</span>
              {r.name}
              {canWork && !ackedRooms.includes(r.id) && (newTasks[r.id]?.length ?? 0) > 0 && <span className="rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-amber-950">new</span>}
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0">
          {layouts.length > 1 && (
            <div className="mb-2 flex gap-1">
              {layouts.map((l) => (
                <button key={l.id} type="button" onClick={() => setLayoutId(l.id)} className={`chip ${l.id === layout.id ? "bg-ink text-paper" : "border border-slate-300 bg-surface text-slate-600"}`}>{l.name}</button>
              ))}
            </div>
          )}
          <ZoomPan panOneFinger>
            <FloorPlan
              imageUrl={layout.imageUrl} aspect={layout.aspect} rooms={layout.rooms} selectedId={selected} order={order}
              onRoomClick={pick}
              fill={(r) => {
                const mr = route.find((x) => x.id === r.id)!; const p = progress(mr); const t = total(r.id);
                const on = optActive?.roomId === r.id;
                const badge = on ? `● ${fmtDur(t)}` : p.of && p.done === p.of ? "✓ done" : p.done ? `${p.done}/${p.of}` : t > 0 ? fmtDur(t) : undefined;
                if (on) return { fill: "#2563eb", opacity: 0.5, pulse: true, badge };
                if (p.of && p.done === p.of) return { fill: "#16a34a", opacity: 0.45, badge };
                if (p.done || t > 0) return { fill: "#f59e0b", opacity: 0.4, badge };
                return { fill: r.color, opacity: 0.15, badge };
              }}
            />
          </ZoomPan>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
            <span><span className="inline-block h-2.5 w-2.5 rounded-sm bg-blue-600" /> timing</span>
            <span><span className="inline-block h-2.5 w-2.5 rounded-sm bg-amber-500" /> started</span>
            <span><span className="inline-block h-2.5 w-2.5 rounded-sm bg-green-600" /> done</span>
            <span>Pinch or use +/− to zoom</span>
          </div>
        </div>

        <div ref={panel} className="card h-fit scroll-mt-20 lg:sticky lg:top-4">
          {!room ? (
            <div className="py-6 text-center text-sm text-slate-500">Tap a room to see its tasks{canWork ? " and start the timer" : ""}.</div>
          ) : (
            <>
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white" style={{ background: room.color }}>{RoomIcon && <RoomIcon className="h-5 w-5" />}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-serif text-xl font-black leading-tight">{order[room.id]}. {room.name}</div>
                  <div className="text-xs text-slate-500">{room.type} · {progress(room).done}/{progress(room).of} tasks</div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className={`rounded-lg p-2 ${over ? "bg-amber-100 text-amber-800" : "bg-slate-100"}`}><div className="eyebrow text-[9px]">This visit</div><div className="font-serif text-lg font-black tabular-nums">{fmtDur(sec)}</div></div>
                <div className="rounded-lg bg-slate-100 p-2"><div className="eyebrow text-[9px]">Usual</div><div className="font-serif text-lg font-black">{typical ? `${typical}m` : "—"}</div></div>
                <div className="rounded-lg bg-slate-100 p-2"><div className="eyebrow text-[9px]">Estimate</div><div className="font-serif text-lg font-black">{room.estMinutes ? `${room.estMinutes}m` : "—"}</div></div>
              </div>
              {room.notes && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-800"><StickyNote className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{room.notes}</p>}
              {mustAck && (
                <div className="mt-3 rounded-lg border-2 border-amber-400 bg-amber-50 p-3 text-amber-900">
                  <div className="flex items-center gap-2 text-sm font-bold"><BellRing className="h-4 w-4" />{fresh.length === room.tasks.length ? "Check this room's tasks before you start" : `New in this room since you were last here (${fresh.length})`}</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">{fresh.map((l) => <li key={l}>{l}</li>)}</ul>
                  <button type="button" disabled={pending} onClick={() => startHere(room.id, true)} className="btn-success mt-3 w-full"><Play className="h-4 w-4 fill-current" />Got it, start this room</button>
                </div>
              )}
              {canWork && !mustAck && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {optActive?.roomId === room.id ? (
                    <button type="button" disabled={pending} onClick={stopHere} className="btn-danger"><Square className="h-4 w-4 fill-current" />Stop</button>
                  ) : (
                    <button type="button" disabled={pending} onClick={() => startHere(room.id)} className="btn-success"><Play className="h-4 w-4 fill-current" />{optActive ? "Switch here" : "Start"}</button>
                  )}
                  <button type="button" disabled={pending || isDone(room)} onClick={() => finish(room)} className="btn-secondary"><CheckCheck className="h-4 w-4" />Finish room</button>
                </div>
              )}
              <ul className="mt-3 divide-y divide-slate-100">
                {room.tasks.map((t) => {
                  const key = `${room.id}|${t.label}`, on = checked.has(key);
                  return (
                    <li key={t.label}>
                      <label className={`flex min-h-12 items-start gap-3 py-3 text-base md:min-h-0 md:py-2 md:text-sm ${canWork ? "cursor-pointer" : ""}`}>
                        <input type="checkbox" className="mt-0.5 h-6 w-6 accent-emerald-600 md:h-5 md:w-5" checked={on} disabled={!canWork || mustAck}
                          onChange={() => toggle(room.id, t.label)} />
                        <span className={`flex-1 ${on ? "text-slate-400 line-through" : ""}`}>
                          {t.label}{t.custom && <span className="badge ml-2 bg-purple-100 text-purple-800">this room</span>}
                          {fresh.includes(t.label) && <span className="badge ml-2 bg-amber-100 text-amber-800">new</span>}
                        </span>
                        {roomLog?.checks[t.label]
                          ? <span className="shrink-0 text-right text-xs text-slate-500" title={roomLog.checks[t.label].who}>{roomLog.checks[t.label].at}</span>
                          : t.minutes ? <span className="text-xs text-slate-400">{t.minutes}m</span> : null}
                      </label>
                    </li>
                  );
                })}
                {room.tasks.length === 0 && <li className="py-2 text-sm text-slate-500">No tasks for this room on this service.</li>}
              </ul>

              {roomLog && (roomLog.sessions.length > 0 || roomLog.ackedAt) && (
                <div className="mt-3 border-t border-slate-200 pt-3">
                  <div className="eyebrow mb-1">Timeline</div>
                  <ul className="space-y-1 text-sm text-slate-600">
                    {roomLog.ackedAt && <li>Tasks acknowledged at {roomLog.ackedAt}</li>}
                    {roomLog.sessions.map((x, i) => <li key={i}>{x.to ? `Started ${x.from}, stopped ${x.to}` : `Started ${x.from}, still going`}{x.who && <span className="text-slate-400"> · {x.who}</span>}</li>)}
                  </ul>
                </div>
              )}
              <RoomNotes key={room.id} assignmentId={assignmentId} roomId={room.id} notes={notes[room.id] ?? []} canWrite={mayWork} send={send} />
              <div className="mt-3 border-t border-slate-200 pt-3">
                <div className="eyebrow mb-2">Photos</div>
                <div className="flex flex-wrap gap-2">
                  {(photos[room.id] ?? []).map((ph) => (
                    <a key={ph.id} href={ph.url} target="_blank" rel="noreferrer" className="relative">
                      <img src={ph.url} alt={`${ph.kind} photo`} className="h-16 w-16 rounded-md object-cover" />
                      <span className="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 text-[9px] font-semibold uppercase text-white">{ph.kind}</span>
                    </a>
                  ))}
                </div>
                {canWork && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {(["before", "after"] as const).map((kind) => (
                      <form key={kind} action={addRoomPhoto}>
                        <input type="hidden" name="assignmentId" value={assignmentId} />
                        <input type="hidden" name="roomId" value={room.id} />
                        <input type="hidden" name="kind" value={kind} />
                        <PhotoInput autoSubmit label={kind === "before" ? "Before" : "After"} />
                      </form>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {report && (
        <div className="card overflow-x-auto p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3">
            <div className="eyebrow">Room report</div>
            <div className="text-xs text-slate-500">{briefedAt ? `New SOPs and tasks acknowledged at ${briefedAt}` : "Tap a row to see it on the map"}</div>
          </div>
          <table className="tbl">
            <thead><tr><th>Room</th><th>Started</th><th>Stopped</th><th className="text-right">Time</th><th className="text-right">Usual</th><th className="text-right">Tasks</th><th className="text-right">Notes</th></tr></thead>
            <tbody>
              {route.map((r) => {
                const l = log[r.id], p = progress(r), t = total(r.id), u = usual[r.id];
                const last = l?.sessions[l.sessions.length - 1];
                return (
                  <tr key={r.id} onClick={() => pick(r.id)} className={`cursor-pointer hover:bg-slate-50 ${selected === r.id ? "bg-slate-50" : ""}`}>
                    <td className="font-medium">{order[r.id]}. {r.name}</td>
                    <td>{l?.sessions[0]?.from ?? "—"}</td>
                    <td>{last ? last.to ?? "going" : "—"}</td>
                    <td className={`text-right tabular-nums ${u && t / 60 > u * 1.25 ? "font-semibold text-amber-600" : ""}`}>{t > 0 ? fmtDur(t) : "—"}</td>
                    <td className="text-right">{u ? `${u}m` : "—"}</td>
                    <td className={`text-right tabular-nums ${p.of && p.done === p.of ? "text-emerald-600" : ""}`}>{p.done}/{p.of}</td>
                    <td className="text-right tabular-nums">{(notes[r.id] ?? []).filter((n) => n.thisVisit).length || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Notes on one room by whoever cleans it. This visit's first, then the last few from earlier visits. */
function RoomNotes({ assignmentId, roomId, notes, canWrite, send }: {
  assignmentId: string; roomId: string; notes: RoomNoteView[]; canWrite: boolean; send: (body: FieldOp) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [mine, setMine] = useState<RoomNoteView[]>([]);
  const [busy, setBusy] = useState(false);
  // Notes just written show at once (also offline); drop them once the server's copy arrives.
  const shown = [...mine.filter((m) => !notes.some((n) => n.id === m.id)), ...notes];
  const now = shown.filter((n) => n.thisVisit), before = shown.filter((n) => !n.thisVisit);
  async function add() {
    const body = text.trim();
    if (!body) return;
    const id = crypto.randomUUID();
    setBusy(true);
    setMine((m) => [{ id, body, who: "You", at: "just now", thisVisit: true }, ...m]);
    setText("");
    await send({ op: "addRoomNote", assignmentId, roomId, body, id });
    setBusy(false);
  }
  const item = (n: RoomNoteView) => (
    <li key={n.id} className="rounded-lg bg-slate-50 p-2 text-sm">
      <p className="whitespace-pre-line">{n.body}</p>
      <div className="mt-0.5 text-xs text-slate-500">{n.who}{n.who && " · "}{n.at}</div>
    </li>
  );
  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <div className="eyebrow mb-2"><MessageSquareText className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Notes</div>
      {now.length > 0 && <ul className="mb-2 space-y-1.5">{now.map(item)}</ul>}
      {canWrite && (
        <div className="space-y-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={1000} className="input" placeholder="Note on this room (stain on carpet, broken blind, owner asked…)" aria-label="Note on this room" />
          <button type="button" onClick={add} disabled={busy || !text.trim()} className="btn-secondary w-full">Add note</button>
        </div>
      )}
      {before.length > 0 && (
        <details className="mt-2" open={now.length === 0}>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-slate-600">Earlier notes ({before.length})</summary>
          <ul className="space-y-1.5">{before.map(item)}</ul>
        </details>
      )}
      {!canWrite && shown.length === 0 && <p className="text-sm text-slate-500">No notes on this room yet.</p>}
    </div>
  );
}
