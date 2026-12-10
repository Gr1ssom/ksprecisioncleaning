import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { answerSchedule } from "@/app/actions/public";
import { isMonth, monthLabel, monthWeeks, shiftMonth } from "@/lib/monthSchedule";
import { loadPortalMonth } from "@/lib/monthScheduleData";
import { Empty } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { emailConfigured } from "@/lib/email";
import { ScheduleReview } from "./ScheduleReview";

export const dynamic = "force-dynamic";

/** A client's visits for one month, opened from their portal link (no sign-in). */
export default async function MonthSchedulePage({ params, searchParams }: {
  params: Promise<{ token: string; month: string }>; searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const { token, month } = await params;
  const sp = await searchParams;
  if (!isMonth(month)) notFound();
  const p = await loadPortalMonth(token, month);
  if (!p) notFound();
  const label = monthLabel(month);
  const nav = "inline-flex min-h-11 items-center gap-1 text-sm font-semibold underline underline-offset-2";
  return (
    <>
      <Link href={`/c/${token}`} className={nav}><ChevronLeft className="h-4 w-4" />All my visits</Link>
      <div className="eyebrow mt-3">Your schedule</div>
      <h1 className="h1 mt-1">{label}</h1>
      <p className="muted mt-1">{p.clientName}. Check your visits for the month. If a date doesn&apos;t work, tap “Change date” and pick an open one, or leave us a note.</p>
      {sp.sent === "confirm" && <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Thanks, you confirmed your {label} schedule.</div>}
      {sp.sent === "changes" && <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Thanks, we got it. We&apos;ll confirm each new date here{emailConfigured() ? " and by email" : ""}.</div>}
      {sp.error && <div className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 240)}</div>}
      {!sp.sent && p.notice?.respondedAt && (
        <p className="mt-3 text-sm text-slate-600">
          You {p.notice.status === "CONFIRMED" ? "confirmed this month" : "sent us changes"} on {fmtDateTime(p.notice.respondedAt)}. You can change your answer below.
        </p>
      )}
      <div className="mt-4 flex items-center justify-between">
        <Link href={`/c/${token}/schedule/${shiftMonth(month, -1)}`} className={nav}><ChevronLeft className="h-4 w-4" />{monthLabel(shiftMonth(month, -1)).split(" ")[0]}</Link>
        <Link href={`/c/${token}/schedule/${shiftMonth(month, 1)}`} className={nav}>{monthLabel(shiftMonth(month, 1)).split(" ")[0]}<ChevronRight className="h-4 w-4" /></Link>
      </div>
      <div className="mt-2">
        {p.visits.length
          ? <ScheduleReview action={answerSchedule.bind(null, token, month)} weeks={monthWeeks(month)} visits={p.visits} comment={p.notice?.comment ?? null} />
          : <Empty>No visits scheduled in {label}.</Empty>}
      </div>
    </>
  );
}
