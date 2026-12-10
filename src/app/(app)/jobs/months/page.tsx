import Link from "next/link";
import { ChevronLeft, ChevronRight, Mail } from "lucide-react";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { visibleClientIds } from "@/lib/access";
import { emailConfigured } from "@/lib/email";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { ShareLink } from "@/components/ShareLink";
import { decideScheduleChange } from "@/app/actions/plan";
import { emailMonthSchedule, markMonthReviewed, markMonthShared, sendAllMonthSchedules, setScheduleAutoSend } from "@/app/actions/schedules";
import { NOTICE_LABEL, fmt12, isMonth, monthBounds, monthLabel, monthOf, shiftMonth } from "@/lib/monthSchedule";
import { autoSendOn, clientsWithVisits, monthUrl } from "@/lib/monthScheduleData";
import { fmtDate, fmtDateTime, today } from "@/lib/format";
import type { ScheduleChange, ScheduleNotice } from "@/lib/types";

export const dynamic = "force-dynamic";

type Change = ScheduleChange & { job: { location: { name: string } } };

/**
 * Each client's visits for a month, sent to them to check (managers). Shows who was sent it, who
 * confirmed, their notes, and the dates they picked instead, to accept or decline.
 */
export default async function ClientMonths({ searchParams }: { searchParams: Promise<{ month?: string; error?: string; sent?: string; failed?: string }> }) {
  const me = await requireUser("MANAGER");
  const sp = await searchParams;
  const month = sp.month && isMonth(sp.month) ? sp.month : monthOf(today());
  const label = monthLabel(month);
  const sb = admin();
  const [clients, auto] = await Promise.all([clientsWithVisits(month, await visibleClientIds(me)), autoSendOn()]);
  const ids = clients.map((c) => c.id);
  const [nr, cr] = await Promise.all([
    ids.length ? sb.from("ScheduleNotice").select("*").eq("month", monthBounds(month).first).in("clientId", ids) : null,
    ids.length ? sb.from("Client").select("id, portalToken, email, reportEmail").in("id", ids) : null,
  ]);
  const notices = nr ? must(nr, "schedules") as ScheduleNotice[] : [];
  const info = new Map((cr ? must(cr, "clients") as { id: string; portalToken: string; email: string | null; reportEmail: string | null }[] : []).map((c) => [c.id, c]));
  const changes = notices.length
    ? must(await sb.from("ScheduleChange").select("*, job:Assignment(location:Location(name))").in("noticeId", notices.map((n) => n.id)).neq("status", "WITHDRAWN").order("createdAt", { ascending: false }), "changes") as unknown as Change[]
    : [];
  const urls = new Map(await Promise.all(clients.map(async (c) => [c.id, await monthUrl(info.get(c.id)?.portalToken ?? "", month)] as const)));
  const emailReady = emailConfigured();
  const noticeOf = (id: string) => notices.find((n) => n.clientId === id) ?? null;
  const stateOf = (n: ScheduleNotice | null) => (!n || (!n.sentAt && !n.respondedAt) ? "NOT_SENT" : n.status);
  const counts = clients.reduce((acc, c) => { const k = stateOf(noticeOf(c.id)); acc[k] = (acc[k] ?? 0) + 1; return acc; }, {} as Record<string, number>);
  const unsent = counts.NOT_SENT ?? 0;
  const nav = "btn-secondary";

  return (
    <>
      <PageHeader title="Client months" subtitle={`${label}: each client checks their visits, confirms, or picks open dates instead.`} />
      {sp.error && <div className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{sp.error}</div>}
      {sp.sent != null && <div className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Emailed {sp.sent} client{sp.sent === "1" ? "" : "s"}.{Number(sp.failed) ? ` ${sp.failed} couldn't be emailed: see the red notes below.` : ""}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/jobs/months?month=${shiftMonth(month, -1)}`} className={nav} aria-label="Previous month"><ChevronLeft className="h-4 w-4" />{monthLabel(shiftMonth(month, -1)).split(" ")[0]}</Link>
        <Link href="/jobs/months" className={nav}>This month</Link>
        <Link href={`/jobs/months?month=${shiftMonth(month, 1)}`} className={nav} aria-label="Next month">{monthLabel(shiftMonth(month, 1)).split(" ")[0]}<ChevronRight className="h-4 w-4" /></Link>
      </div>

      <div className="mb-5 grid gap-3 md:grid-cols-2">
        <div className="card text-sm">
          <div className="label">On the 1st of each month</div>
          <p className="text-slate-700">
            {auto
              ? emailReady ? "Every client with visits that month is emailed their schedule automatically." : "On, but email isn't set up: you'll get an alert on the 1st to share the links by hand."
              : "Off. Send each month yourself from this page."}
          </p>
          <form action={setScheduleAutoSend.bind(null, month, !auto)} className="mt-2"><button className="btn-secondary">{auto ? "Turn off" : "Turn on"}</button></form>
        </div>
        <div className="card text-sm">
          <div className="label">{label}</div>
          <p className="text-slate-700">
            {clients.length} client{clients.length === 1 ? "" : "s"} with visits · {unsent} not sent · {counts.SENT ?? 0} waiting · {counts.CONFIRMED ?? 0} confirmed · {counts.CHANGES ?? 0} changes asked
          </p>
          {emailReady && unsent > 0 && (
            <form action={sendAllMonthSchedules.bind(null, month)} className="mt-2"><button className="btn-primary"><Mail className="h-4 w-4" />Email {unsent} not sent yet</button></form>
          )}
          {!emailReady && <p className="mt-1 text-xs text-slate-500">Email isn&apos;t set up (needs RESEND_API_KEY and EMAIL_FROM). Copy or text each link, then tap “Mark as sent”.</p>}
        </div>
      </div>

      {clients.length === 0 ? <Empty>No client visits in {label}.</Empty> : (
        <div className="space-y-3">
          {clients.map((c) => {
            const n = noticeOf(c.id);
            const st = stateOf(n);
            const mine = changes.filter((x) => x.noticeId === n?.id);
            const pending = mine.filter((x) => x.status === "PENDING");
            const ci = info.get(c.id);
            return (
              <section key={c.id} id={`c-${c.id}`} className="card scroll-mt-20">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Link href="/clients" className="font-semibold underline-offset-2 hover:underline">{c.name}</Link>
                    <span className="text-sm text-slate-500"> · {c.visits} visit{c.visits === 1 ? "" : "s"}</span>
                  </div>
                  <Badge value={`MONTH_${st}`} label={NOTICE_LABEL[st as keyof typeof NOTICE_LABEL]} />
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {n?.sentAt ? `${n.sentTo ? `Emailed to ${n.sentTo}` : "Link shared"} ${fmtDateTime(n.sentAt)}` : "Not sent yet"}
                  {n?.respondedAt && ` · answered ${fmtDateTime(n.respondedAt)}`}
                </div>
                {n?.emailError && <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-800">Email failed: {n.emailError}</p>}

                {n?.comment && <blockquote className="mt-3 border-l-2 border-ink pl-3 text-sm text-slate-700">“{n.comment}”</blockquote>}

                {mine.length > 0 && (
                  <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
                    {mine.map((x) => (
                      <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span>
                          <b>{x.job.location.name}</b>: {fmtDate(x.fromDate)} {fmt12(x.fromTime)} → <b>{fmtDate(x.toDate)} {fmt12(x.toTime)}</b>
                        </span>
                        {x.status === "PENDING" ? (
                          <span className="flex gap-2">
                            <form action={decideScheduleChange.bind(null, x.id, true)}><button className="btn-success">Accept</button></form>
                            <form action={decideScheduleChange.bind(null, x.id, false)}><button className="btn-secondary">Decline</button></form>
                          </span>
                        ) : <Badge value={x.status} />}
                      </li>
                    ))}
                  </ul>
                )}

                {n && (st === "CONFIRMED" || st === "CHANGES") && !pending.length && (
                  <form action={markMonthReviewed.bind(null, n.id)} className="mt-3"><button className="btn-secondary">Mark reviewed</button></form>
                )}

                <details className="mt-3" open={st === "NOT_SENT"}>
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{st === "NOT_SENT" ? "Send their schedule" : "Their link"}</summary>
                  <div className="mt-1 space-y-2">
                    <ShareLink url={urls.get(c.id) ?? ""} text={`Your ${label} cleaning schedule from KS Precision Cleaning. Confirm it or pick new dates:`}
                      emailReady={emailReady && !!(ci?.reportEmail || ci?.email)} email={emailMonthSchedule.bind(null, c.id, month)} />
                    {st === "NOT_SENT" && (
                      <form action={markMonthShared.bind(null, c.id, month)}><button className="btn-secondary">Mark as sent</button></form>
                    )}
                  </div>
                </details>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
