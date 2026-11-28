"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { claimShift } from "@/app/actions/field";

/** Take an open shift for yourself. First tap wins; a lost race says so. */
export function ClaimButton({ id, goTo, className = "btn-success" }: { id: string; goTo?: string; className?: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button type="button" disabled={pending} className={className}
        onClick={() => start(async () => { const r = await claimShift(id); if (r.error) setError(r.error); else if (goTo) router.push(goTo); })}>
        {pending ? "Claiming…" : "Claim"}
      </button>
      {error && <span className="max-w-56 text-right text-xs text-red-600">{error}</span>}
    </span>
  );
}
