import { ExternalLink, FileText } from "lucide-react";
import { cleanChecks, isGoogleDrive, sopSteps } from "@/lib/sops";
import { SopChecklist } from "./SopChecklist";

/**
 * What staff read: typed steps, plus buttons for a linked document and/or an uploaded file.
 * With `checks` (today's ticked step numbers for the signed-in person) the steps are tick rows.
 */
export function SopContent({ sop, fileUrl, checks }: { sop: { id: string; body: string; linkUrl: string | null; filePath: string | null; fileName: string | null }; fileUrl?: string; checks?: number[] }) {
  const steps = sopSteps(sop.body);
  return (
    <div className="mt-3 space-y-3">
      {steps.length > 0 && (checks
        ? <SopChecklist sopId={sop.id} steps={steps} checks={cleanChecks(checks, steps.length)} />
        : <ol className="list-decimal space-y-1 pl-5 text-sm">{steps.map((l, i) => <li key={i}>{l}</li>)}</ol>)}
      {(sop.linkUrl || sop.filePath) && (
        <div className="flex flex-wrap gap-2">
          {sop.linkUrl && (
            <a href={sop.linkUrl} target="_blank" rel="noreferrer" className="btn-secondary">
              <ExternalLink className="h-4 w-4" />{isGoogleDrive(sop.linkUrl) ? "Open in Google Drive" : "Open link"}
            </a>
          )}
          {sop.filePath && (fileUrl
            ? <a href={fileUrl} target="_blank" rel="noreferrer" className="btn-secondary"><FileText className="h-4 w-4" /><span className="max-w-[14rem] truncate">{sop.fileName ?? "Open file"}</span></a>
            : <span className="text-sm text-amber-700">The file couldn&apos;t be loaded. Refresh the page, or ask a manager to upload it again.</span>)}
        </div>
      )}
    </div>
  );
}
