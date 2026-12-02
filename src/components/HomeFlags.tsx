import { Cigarette, PawPrint } from "lucide-react";

/** Smoking household / pets on site: shown wherever someone is about to clean there. */
export function HomeFlags({ c, className = "" }: { c: { smoking?: boolean | null; pets?: boolean | null; petNotes?: string | null } | null | undefined; className?: string }) {
  if (!c || (!c.smoking && !c.pets)) return null;
  return (
    <span className={`inline-flex flex-wrap gap-1 ${className}`}>
      {c.smoking && <span className="badge bg-amber-100 text-amber-800"><Cigarette className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Smoking</span>}
      {c.pets && <span className="badge bg-amber-100 text-amber-800"><PawPrint className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />Pets{c.petNotes ? `: ${c.petNotes}` : ""}</span>}
    </span>
  );
}
