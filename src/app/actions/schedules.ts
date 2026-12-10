"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { canOpenClient, visibleClientIds } from "@/lib/access";
import { emailConfigured } from "@/lib/email";
import { setSettings } from "@/lib/settings";
import { isMonth, monthBounds } from "@/lib/monthSchedule";
import { AUTO_SEND_KEY, clientsWithVisits, sendMonthSchedule } from "@/lib/monthScheduleData";

// Managers' side of the monthly client schedule (Work orders → Client months).
const page = (month: string, hash = "") => `/jobs/months?month=${month}${hash}`;
const back = (path: string, flag?: string) => {
  revalidatePath("/", "layout");
  if (!flag) redirect(path);
  const [p, hash] = path.split("#");
  redirect(`${p}&${flag}${hash ? `#${hash}` : ""}`);
};
const checkMonth = (month: string) => { if (!isMonth(month)) redirect("/jobs/months"); };

/** The "Email" button on one client's link. */
export async function emailMonthSchedule(clientId: string, month: string): Promise<{ error?: string; ok?: boolean }> {
  const me = await requireUser("MANAGER");
  if (!isMonth(month)) return { error: "Pick a month first." };
  if (!(await canOpenClient(me, clientId))) return { error: "That client is outside the clients and locations you manage." };
  const err = await sendMonthSchedule(clientId, month, me, { email: true });
  revalidatePath("/jobs/months");
  return err ? { error: err } : { ok: true };
}

/** The link was copied or texted by hand: count the month as sent. */
export async function markMonthShared(clientId: string, month: string) {
  const me = await requireUser("MANAGER");
  checkMonth(month);
  if (!(await canOpenClient(me, clientId))) return back(page(month), `error=${encodeURIComponent("That client is outside the clients and locations you manage.")}`);
  const err = await sendMonthSchedule(clientId, month, me, { email: false });
  back(page(month, `#c-${clientId}`), err ? `error=${encodeURIComponent(err)}` : undefined);
}

/** Email every client (in scope) with visits that month who hasn't been sent it yet. */
export async function sendAllMonthSchedules(month: string) {
  const me = await requireUser("MANAGER");
  checkMonth(month);
  if (!emailConfigured()) return back(page(month), `error=${encodeURIComponent("Email isn't set up yet. Copy or text each client their link instead.")}`);
  const clients = await clientsWithVisits(month, await visibleClientIds(me));
  const sent = new Set((must(await admin().from("ScheduleNotice").select("clientId").eq("month", monthBounds(month).first).not("sentAt", "is", null), "sent schedules") as { clientId: string }[]).map((r) => r.clientId));
  let ok = 0, failed = 0;
  for (const c of clients.filter((x) => !sent.has(x.id))) {
    if (await sendMonthSchedule(c.id, month, me, { email: true })) failed++; else ok++;
  }
  back(page(month), `sent=${ok}&failed=${failed}`);
}

/** The manager has dealt with the client's note and changes. */
export async function markMonthReviewed(noticeId: string) {
  const me = await requireUser("MANAGER");
  const n = must(await admin().from("ScheduleNotice").select("clientId, month").eq("id", noticeId).maybeSingle(), "schedule") as { clientId: string; month: string } | null;
  if (!n) redirect("/jobs/months");
  const month = n.month.slice(0, 7);
  if (!(await canOpenClient(me, n.clientId))) return back(page(month), `error=${encodeURIComponent("That client is outside the clients and locations you manage.")}`);
  must(await admin().from("ScheduleNotice").update({ status: "REVIEWED", reviewedAt: new Date().toISOString(), reviewedById: me.id }).eq("id", noticeId), "mark reviewed");
  back(page(month, `#c-${n.clientId}`));
}

/** Turn the 1st-of-the-month email on or off. */
export async function setScheduleAutoSend(month: string, on: boolean) {
  const me = await requireUser("MANAGER");
  checkMonth(month);
  await setSettings({ [AUTO_SEND_KEY]: on });
  await audit(me, "settings.update", "Setting", AUTO_SEND_KEY, `${on ? "Turned on" : "Turned off"} emailing clients their schedule on the 1st`, { after: { [AUTO_SEND_KEY]: on } });
  back(page(month));
}
