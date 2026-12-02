"use client";
import { Trash2 } from "lucide-react";
import { deleteHours } from "@/app/actions/manage";

/** Delete a day or a job's time, after a confirm. */
export function DeleteHours({ id, kind, what }: { id: string; kind: "shift" | "entry"; what: string }) {
  return (
    <form action={deleteHours} onSubmit={(e) => { if (!confirm(`Delete ${what}? This can't be undone here (it stays in the Activity log).`)) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="kind" value={kind} />
      <button className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-red-600 md:min-h-8" aria-label={`Delete ${what}`}><Trash2 className="h-3.5 w-3.5" />Delete</button>
    </form>
  );
}
