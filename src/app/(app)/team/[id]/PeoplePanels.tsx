import { FileText, Lock, Star, Trash2, Archive } from "lucide-react";
import { addTeamNote, archiveHiringDoc, deleteTeamNote, saveHiringDoc, saveReview } from "@/app/actions/people";
import { docStatus, DOCS, RETENTION, type DocState } from "@/lib/hiring";
import { SOP_FILE_ACCEPT } from "@/lib/sops";
import { fmtDate, fmtDateTime, today } from "@/lib/format";
import type { HiringDoc, PayType, PerformanceReview, TeamNote } from "@/lib/types";

const STATE: Record<DocState["state"], [string, string]> = {
  done: ["bg-emerald-100 text-emerald-700", "on file"],
  missing: ["bg-amber-100 text-amber-800", "needed"],
  overdue: ["bg-red-100 text-red-700", "overdue"],
  expired: ["bg-red-100 text-red-700", "expired"],
  expiring: ["bg-amber-100 text-amber-800", "expires soon"],
  optional: ["bg-slate-100 text-slate-600", "if it applies"],
};

/** Owner only: hiring paperwork checklist for the person's pay type, with files. */
export function Paperwork({ userId, payType, startDate, docs, urls }: { userId: string; payType: PayType; startDate: string | null; docs: HiringDoc[]; urls: Record<string, string> }) {
  const list = docStatus(payType, docs, startDate, today());
  const others = docs.filter((d) => !d.archivedAt && !DOCS[payType].some((k) => k.key === d.docType));
  const archived = docs.filter((d) => d.archivedAt);
  const fileLink = (d: HiringDoc) => d.filePath && (urls[d.filePath]
    ? <a href={urls[d.filePath]} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-sm underline underline-offset-2 md:min-h-8"><FileText className="h-4 w-4" />{d.fileName ?? "Open"}</a>
    : <span className="text-xs text-amber-700">File couldn&apos;t be loaded. Refresh.</span>);
  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-2"><h2 className="h2">Hiring paperwork</h2><span className="text-xs text-slate-500"><Lock className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Owner only</span></div>
      <p className="muted mb-3">{payType === "W2" ? "W-2 employee" : "1099 contractor"} in Missouri{startDate ? `, started ${fmtDate(startDate)}` : " (add the first day of work above for deadlines)"}. A checklist to keep the right papers, not legal advice: confirm with your accountant or an employment lawyer.</p>
      <ul className="divide-y divide-slate-100">
        {list.map(({ kind, doc, state }) => (
          <li key={kind.key} className="py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{kind.label}</span>
              <span className={`badge ${STATE[state][0]}`}>{STATE[state][1]}</span>
            </div>
            <p className="text-xs text-slate-500">{kind.why}</p>
            {doc && (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-slate-600">
                {fileLink(doc)}
                {doc.completedOn && <span>Done {fmtDate(doc.completedOn)}</span>}
                {doc.expiresOn && <span>Expires {fmtDate(doc.expiresOn)}</span>}
                {doc.note && <span>{doc.note}</span>}
                <form action={archiveHiringDoc}><input type="hidden" name="id" value={doc.id} /><button className="inline-flex min-h-11 items-center gap-1 text-slate-500 md:min-h-8" aria-label={`Archive ${kind.label}`}><Archive className="h-3.5 w-3.5" />Archive</button></form>
              </div>
            )}
          </li>
        ))}
        {others.map((d) => <li key={d.id} className="py-2 text-sm"><span className="font-medium">{d.note ?? "Other document"}</span> <span className="text-xs text-slate-500">{fmtDate(d.createdAt)}</span><div>{fileLink(d)}</div></li>)}
      </ul>
      <details className="mt-3 border-t border-slate-100 pt-2">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Add a document</summary>
        <form action={saveHiringDoc} className="mt-2 space-y-2">
          <input type="hidden" name="userId" value={userId} />
          <select name="docType" className="input" aria-label="Which document">
            {DOCS[payType].map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
            <option value="OTHER">Other (say what in the note)</option>
          </select>
          <input type="file" name="file" accept={SOP_FILE_ACCEPT} className="input" aria-label="File" />
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-slate-500">Done on<input type="date" name="completedOn" className="input mt-1" /></label>
            <label className="text-xs text-slate-500">Expires (licence, insurance)<input type="date" name="expiresOn" className="input mt-1" /></label>
          </div>
          <input name="note" className="input" placeholder="Note (optional)" />
          <button className="btn-secondary">Save</button>
        </form>
      </details>
      <p className="mt-3 text-xs text-slate-500">{RETENTION}{archived.length ? ` ${archived.length} older cop${archived.length === 1 ? "y is" : "ies are"} kept on file.` : ""}</p>
    </>
  );
}

/** Owner only: private notes about a team member. */
export function Notes({ userId, notes, names }: { userId: string; notes: TeamNote[]; names: Record<string, string> }) {
  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-2"><h2 className="h2">Private notes</h2><span className="text-xs text-slate-500"><Lock className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Owner only</span></div>
      <form action={addTeamNote} className="mb-3 space-y-2">
        <input type="hidden" name="userId" value={userId} />
        <textarea name="body" rows={3} className="input" placeholder="Internal note (they never see this)" required />
        <button className="btn-secondary">Add</button>
      </form>
      {notes.length ? (
        <ul className="divide-y divide-slate-100">
          {notes.map((n) => (
            <li key={n.id} className="py-2">
              <p className="whitespace-pre-line text-sm">{n.body}</p>
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>{fmtDateTime(n.createdAt)}{n.authorId && names[n.authorId] ? ` · ${names[n.authorId]}` : ""}</span>
                <form action={deleteTeamNote}><input type="hidden" name="id" value={n.id} /><button className="inline-flex min-h-11 items-center gap-1 md:min-h-8" aria-label="Remove note"><Trash2 className="h-3.5 w-3.5" />Remove</button></form>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-slate-500">No notes yet.</p>}
    </>
  );
}

function ReviewForm({ userId, r }: { userId: string; r?: PerformanceReview }) {
  return (
    <form action={saveReview} className="space-y-2">
      <input type="hidden" name="userId" value={userId} />
      {r && <input type="hidden" name="id" value={r.id} />}
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs text-slate-500">Review date<input type="date" name="reviewDate" defaultValue={r?.reviewDate ?? today()} className="input mt-1" /></label>
        <label className="text-xs text-slate-500">Period from<input type="date" name="periodStart" defaultValue={r?.periodStart ?? ""} className="input mt-1" /></label>
        <label className="text-xs text-slate-500">to<input type="date" name="periodEnd" defaultValue={r?.periodEnd ?? ""} className="input mt-1" /></label>
      </div>
      <label className="block text-xs text-slate-500">Overall rating
        <select name="rating" defaultValue={String(r?.rating ?? "")} className="input mt-1">
          <option value="">No rating</option><option value="5">5 – Outstanding</option><option value="4">4 – Exceeds expectations</option><option value="3">3 – Meets expectations</option><option value="2">2 – Needs improvement</option><option value="1">1 – Unsatisfactory</option>
        </select>
      </label>
      <textarea name="strengths" rows={2} defaultValue={r?.strengths ?? ""} className="input" placeholder="What went well" />
      <textarea name="improvements" rows={2} defaultValue={r?.improvements ?? ""} className="input" placeholder="What to improve" />
      <textarea name="goals" rows={2} defaultValue={r?.goals ?? ""} className="input" placeholder="Goals for next period" />
      <label className="block text-xs text-slate-500">Attach the signed review (optional){r?.fileName ? ` — replaces ${r.fileName}` : ""}<input type="file" name="file" accept={SOP_FILE_ACCEPT} className="input mt-1" /></label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="shared" defaultChecked={r?.shared ?? false} className="h-5 w-5" />Share with them (they can read it under My account)</label>
      <button className="btn-secondary">Save review</button>
    </form>
  );
}

/** Performance reviews: owner, or a manager for people they manage. */
export function Reviews({ userId, reviews, urls, names, canEdit }: { userId: string; reviews: PerformanceReview[]; urls: Record<string, string>; names: Record<string, string>; canEdit: boolean }) {
  return (
    <>
      <h2 className="h2 mb-2">Performance reviews</h2>
      {reviews.length ? (
        <ul className="mb-3 space-y-3">
          {reviews.map((r) => <li key={r.id} className="rounded-lg border border-slate-200 p-3"><ReviewView r={r} url={r.filePath ? urls[r.filePath] : undefined} reviewer={r.reviewerId ? names[r.reviewerId] : undefined} />
            {canEdit && <details className="mt-2"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Edit</summary><ReviewForm userId={userId} r={r} /></details>}</li>)}
        </ul>
      ) : <p className="mb-3 text-sm text-slate-500">No reviews yet.</p>}
      {canEdit && <details><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">New review</summary><ReviewForm userId={userId} /></details>}
    </>
  );
}

export function ReviewView({ r, url, reviewer }: { r: PerformanceReview; url?: string; reviewer?: string }) {
  return (
    <div className="text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{fmtDate(r.reviewDate)}{r.periodStart && r.periodEnd ? <span className="font-normal text-slate-500"> · {fmtDate(r.periodStart)} – {fmtDate(r.periodEnd)}</span> : null}</span>
        <span className="flex items-center gap-2">
          {r.rating && <span className="inline-flex items-center gap-1 font-semibold"><Star className="h-4 w-4" />{r.rating}/5</span>}
          {r.shared && <span className="badge bg-blue-100 text-blue-700">shared</span>}
        </span>
      </div>
      {reviewer && <div className="text-xs text-slate-500">By {reviewer}</div>}
      {r.strengths && <p className="mt-1"><b>Went well:</b> {r.strengths}</p>}
      {r.improvements && <p className="mt-1"><b>To improve:</b> {r.improvements}</p>}
      {r.goals && <p className="mt-1"><b>Goals:</b> {r.goals}</p>}
      {r.filePath && (url ? <a href={url} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1 underline underline-offset-2 md:min-h-8"><FileText className="h-4 w-4" />{r.fileName ?? "Review file"}</a> : <p className="text-xs text-amber-700">File couldn&apos;t be loaded. Refresh.</p>)}
    </div>
  );
}
