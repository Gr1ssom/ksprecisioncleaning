"use client";
import { useActionState, useState } from "react";
import { saveSheet } from "@/app/actions/sds";
import { SDS_FILE_ACCEPT, sdsFileProblem } from "@/lib/sdsRules";

type Item = { id: string; name: string };
type Existing = { id: string; productName: string; manufacturer: string | null; url: string | null; supplyId: string | null };

/** Attach an SDS by hand (link and/or PDF or photo), or replace an existing one (`sheet`). */
export function SdsForm({ sheet, items = [], supplyId, productName }: { sheet?: Existing; items?: Item[]; supplyId?: string; productName?: string }) {
  const [state, action, pending] = useActionState(saveSheet, null);
  const [fileError, setFileError] = useState<string | null>(null);
  const uid = sheet?.id ?? supplyId ?? "new";
  return (
    <form action={action} className="mt-3 space-y-3">
      {sheet && <input type="hidden" name="replaces" value={sheet.id} />}
      {!sheet && supplyId && <input type="hidden" name="supplyId" value={supplyId} />}
      {!sheet && !supplyId && items.length > 0 && (
        <div>
          <label className="label" htmlFor={`i-${uid}`}>Inventory item</label>
          <select id={`i-${uid}`} name="supplyId" defaultValue="" className="input">
            <option value="">Not in inventory</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <div><label className="label" htmlFor={`p-${uid}`}>Product</label><input id={`p-${uid}`} name="productName" defaultValue={sheet?.productName ?? productName} className="input" required /></div>
        <div><label className="label" htmlFor={`m-${uid}`}>Manufacturer</label><input id={`m-${uid}`} name="manufacturer" defaultValue={sheet?.manufacturer ?? ""} className="input" /></div>
      </div>
      <div>
        <label className="label" htmlFor={`u-${uid}`}>Link to the SDS</label>
        <input id={`u-${uid}`} name="url" type="text" inputMode="url" defaultValue={sheet?.url ?? ""} placeholder="Paste the PDF or page address" className="input" autoComplete="off" />
      </div>
      <div>
        <label className="label" htmlFor={`f-${uid}`}>Or upload it</label>
        <input id={`f-${uid}`} name="file" type="file" accept={SDS_FILE_ACCEPT} className="input"
          onChange={(e) => { const f = e.target.files?.[0]; setFileError(f ? sdsFileProblem(f) : null); }} />
        <p className="mt-1 text-xs text-slate-500">The PDF, or a clear photo of each page, up to 7 MB.</p>
      </div>
      {(fileError || state?.error) && <p className="text-sm text-red-600">{fileError ?? state?.error}</p>}
      <button className={sheet ? "btn-secondary" : "btn-primary"} disabled={pending || !!fileError}>{pending ? "Saving…" : sheet ? "Replace" : "Add"}</button>
      {sheet && <p className="text-xs text-slate-500">The current sheet is archived and kept for the record.</p>}
    </form>
  );
}
