"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setLook } from "@/app/actions/myday";
import { LOOKS, type Look } from "@/lib/myday";

const NAMES: Record<Look, string> = { classic: "Classic", halloween: "Halloween" };

/** Switch the whole app's look. Changes at once on this screen, then saves to the person. */
export function LookToggle({ look, variant = "chips" }: { look: Look; variant?: "chips" | "link" }) {
  const [cur, setCur] = useState<Look>(look);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const router = useRouter();
  const pick = (next: Look) => {
    if (next === cur) return;
    setCur(next);
    setError(null);
    document.querySelector("[data-look]")?.classList.toggle("theme-halloween", next === "halloween");
    start(async () => {
      const r = await setLook(next);
      if ("error" in r) {
        setError(r.error);
        setCur(cur);
        document.querySelector("[data-look]")?.classList.toggle("theme-halloween", cur === "halloween");
      }
      router.refresh();
    });
  };
  if (variant === "link") {
    const next = cur === "halloween" ? "classic" : "halloween";
    return (
      <button type="button" className="mt-1 min-h-10 text-xs font-semibold text-slate-600 underline" onClick={() => pick(next)}>
        {NAMES[next]} look
      </button>
    );
  }
  return (
    <div>
      <div className="flex gap-2" role="radiogroup" aria-label="Look">
        {LOOKS.map((t) => (
          <button key={t} type="button" role="radio" aria-checked={cur === t} onClick={() => pick(t)}
            className={`chip ${cur === t ? "bg-ink text-paper" : "bg-slate-100 text-slate-700"}`}>{NAMES[t]}</button>
        ))}
      </div>
      {error && <p className="mt-2 rounded bg-red-50 px-2 py-1 text-sm text-red-800">{error}</p>}
    </div>
  );
}
