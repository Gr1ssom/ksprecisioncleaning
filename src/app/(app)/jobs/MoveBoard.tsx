"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { moveToDay } from "@/app/actions/plan";

/**
 * Moving work orders between days on the week schedule (managers). Two ways, same server action:
 * drag a card onto another day (mouse), or tap its Move button and then "Move here" on a day (phones).
 * The time and the cleaner stay the same; Undo puts it back. Cards and days are rendered on the server
 * and marked with data attributes; this wrapper only listens.
 *   card:   [data-move-id][data-move-date]   move button: [data-move-btn="<id>"]
 *   day:    [data-drop-date]                 "Move here": [data-drop-here="<date>"]
 */
export function MoveBoard({ children }: { children: React.ReactNode }) {
  const [moving, setMoving] = useState<{ id: string; from: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; undo?: { id: string; date: string }; error?: boolean } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const move = (id: string, date: string, undo = false) => {
    setMoving(null); setOver(null);
    start(async () => {
      const r = await moveToDay(id, date);
      if ("error" in r) setMsg({ text: r.error, error: true });
      else setMsg({ text: undo ? "Moved back." : r.label, undo: undo ? undefined : { id, date: r.from } });
      router.refresh();
    });
  };
  const dayOf = (e: React.SyntheticEvent) => (e.target as HTMLElement).closest<HTMLElement>("[data-drop-date]")?.dataset.dropDate ?? null;

  return (
    <div
      data-moving={moving ? "" : undefined}
      onDragStart={(e) => {
        const card = (e.target as HTMLElement).closest<HTMLElement>("[data-move-id]");
        if (!card) return;
        e.dataTransfer.setData("text/plain", card.dataset.moveId!);
        e.dataTransfer.effectAllowed = "move";
        setMoving({ id: card.dataset.moveId!, from: card.dataset.moveDate! });
      }}
      onDragEnd={() => { setOver(null); setMoving(null); }}
      onDragOver={(e) => { const d = dayOf(e); if (d && moving) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (d !== over) setOver(d); } }}
      onDrop={(e) => { const d = dayOf(e); e.preventDefault(); if (d && moving && d !== moving.from) move(moving.id, d); else { setMoving(null); setOver(null); } }}
      onClick={(e) => {
        const t = e.target as HTMLElement;
        const btn = t.closest<HTMLElement>("[data-move-btn]");
        if (btn) {
          e.preventDefault();
          const card = btn.closest<HTMLElement>("[data-move-id]")!;
          setMsg(null);
          setMoving(moving?.id === card.dataset.moveId ? null : { id: card.dataset.moveId!, from: card.dataset.moveDate! });
          return;
        }
        const here = t.closest<HTMLElement>("[data-drop-here]");
        if (here && moving) { e.preventDefault(); move(moving.id, here.dataset.dropHere!); }
      }}
      className="move-board"
    >
      <style>{`
        .move-board [data-drop-here] { display: none; }
        .move-board[data-moving] [data-drop-here] { display: flex; }
        ${moving ? `.move-board[data-moving] [data-drop-here="${moving.from}"] { display: none; }
        .move-board [data-move-id="${moving.id}"] { outline: 2px solid var(--color-ink); outline-offset: 2px; border-radius: 0.5rem; }` : ""}
        ${over ? `.move-board [data-drop-date="${over}"] { outline: 2px dashed var(--color-ink); outline-offset: 2px; }` : ""}
      `}</style>
      {moving && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-100 p-3 text-sm text-slate-800" role="status">
          <span>Pick the day: tap <b>Move here</b> on it<span className="hidden md:inline"> (or drag the card)</span>. Same time, same cleaner.</span>
          <button type="button" className="btn-secondary" onClick={() => setMoving(null)}>Cancel</button>
        </div>
      )}
      {msg && !moving && (
        <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-sm ${msg.error ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`} role="status">
          <span>{pending ? "Moving…" : msg.text}{!msg.error && !pending && msg.undo ? ". The cleaner was told." : ""}</span>
          <span className="flex gap-2">
            {msg.undo && !pending && <button type="button" className="btn-secondary" onClick={() => move(msg.undo!.id, msg.undo!.date, true)}>Undo</button>}
            <button type="button" className="btn-secondary" onClick={() => setMsg(null)}>Close</button>
          </span>
        </div>
      )}
      {pending && !msg && <div className="mb-3 rounded-lg bg-slate-100 p-3 text-sm text-slate-700" role="status">Moving…</div>}
      {children}
    </div>
  );
}
