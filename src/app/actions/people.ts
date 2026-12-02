"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { uploadDoc } from "@/lib/storage";
import { sopFileProblem } from "@/lib/sops";
import { canManage } from "@/lib/team";
import { docLabel } from "@/lib/hiring";
import { recordRate } from "@/lib/payRates";
import { today } from "@/lib/format";
import type { Profile } from "@/lib/types";

const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const back = (id: string, hash: string, q = "") => { revalidatePath(`/team/${id}`); redirect(`/team/${id}${q}#${hash}`); };
const fail = (id: string, hash: string, msg: string) => back(id, hash, `?error=${encodeURIComponent(msg)}`);
async function person(id: string) {
  return must(await admin().from("User").select("id, name, role").eq("id", id).single(), "team member") as Pick<Profile, "id" | "name" | "role">;
}
/** An optional uploaded file (PDF, Office, image); null when none was picked. */
async function fileFrom(form: FormData, key: string, folder: string): Promise<{ path: string; name: string } | { error: string } | null> {
  const f = form.get(key);
  if (!(f instanceof File) || f.size === 0) return null;
  const problem = sopFileProblem(f);
  if (problem) return { error: problem.replace("as an SOP", "") };
  return { path: await uploadDoc(f, folder), name: f.name.slice(0, 120) };
}

// ---------- Owner's internal notes (owner only, never shown to the person) ----------
export async function addTeamNote(form: FormData) {
  const me = await requireUser("OWNER");
  const userId = String(form.get("userId"));
  const body = s(form, "body");
  if (!body) return fail(userId, "notes", "Write the note first.");
  const p = await person(userId);
  must(await admin().from("TeamNote").insert({ userId, authorId: me.id, body: body.slice(0, 4000) }), "save note");
  await audit(me, "team.note", "User", userId, `Added a private note on ${p.name}`);
  back(userId, "notes");
}
export async function deleteTeamNote(form: FormData) {
  const me = await requireUser("OWNER");
  const id = String(form.get("id"));
  const row = must(await admin().from("TeamNote").select("userId").eq("id", id).maybeSingle(), "note") as { userId: string } | null;
  if (!row) return;
  must(await admin().from("TeamNote").delete().eq("id", id), "remove note");
  await audit(me, "team.note.remove", "User", row.userId, "Removed a private note");
  back(row.userId, "notes");
}

// ---------- Performance reviews (owner, or a manager for people they manage) ----------
export async function saveReview(form: FormData) {
  const me = await requireUser("MANAGER");
  const userId = String(form.get("userId"));
  const p = await person(userId);
  if (!canManage(me, p) || p.id === me.id) return fail(userId, "reviews", "You can't review this person. Ask the owner.");
  const id = s(form, "id");
  const ratingIn = Number(form.get("rating"));
  const row: Record<string, unknown> = {
    userId, reviewDate: s(form, "reviewDate") ?? today(), periodStart: s(form, "periodStart"), periodEnd: s(form, "periodEnd"),
    rating: ratingIn >= 1 && ratingIn <= 5 ? Math.round(ratingIn) : null,
    strengths: s(form, "strengths"), improvements: s(form, "improvements"), goals: s(form, "goals"),
    shared: form.get("shared") === "on", updatedAt: new Date().toISOString(),
  };
  const file = await fileFrom(form, "file", `reviews/${userId}`);
  if (file && "error" in file) return fail(userId, "reviews", file.error);
  if (file) { row.filePath = file.path; row.fileName = file.name; }
  if (!row.strengths && !row.improvements && !row.goals && !row.rating && !file && !id) return fail(userId, "reviews", "Add a rating, some notes or the review file.");
  if (id) must(await admin().from("PerformanceReview").update(row).eq("id", id).eq("userId", userId), "save review");
  else must(await admin().from("PerformanceReview").insert({ ...row, reviewerId: me.id }), "save review");
  await audit(me, id ? "team.review.edit" : "team.review", "User", userId, `${id ? "Updated" : "Added"} a performance review for ${p.name}${row.rating ? ` (${row.rating}/5)` : ""}${row.shared ? ", shared with them" : ""}`);
  back(userId, "reviews");
}

// ---------- Hiring paperwork (owner only: these hold SSNs) ----------
export async function saveHiringDoc(form: FormData) {
  const me = await requireUser("OWNER");
  const userId = String(form.get("userId"));
  const p = await person(userId);
  const docType = String(form.get("docType") || "OTHER").slice(0, 40);
  const file = await fileFrom(form, "file", `hr/${userId}`);
  if (file && "error" in file) return fail(userId, "paperwork", file.error);
  const completedOn = s(form, "completedOn");
  if (!file && !completedOn && !s(form, "note")) return fail(userId, "paperwork", "Attach the file, or enter the date it was done.");
  // A new copy replaces the old one on the checklist; the old one is kept (archived) for the record.
  must(await admin().from("HiringDoc").update({ archivedAt: new Date().toISOString() }).eq("userId", userId).eq("docType", docType).is("archivedAt", null).neq("docType", "OTHER"), "archive old copy");
  must(await admin().from("HiringDoc").insert({
    userId, docType, filePath: file?.path ?? null, fileName: file?.name ?? null, completedOn: completedOn ?? (file ? today() : null),
    expiresOn: s(form, "expiresOn"), note: s(form, "note"), uploadedById: me.id,
  }), "save document");
  await audit(me, "team.paperwork", "User", userId, `Filed ${docLabel(docType)} for ${p.name}`);
  back(userId, "paperwork");
}
export async function archiveHiringDoc(form: FormData) {
  const me = await requireUser("OWNER");
  const id = String(form.get("id"));
  const row = must(await admin().from("HiringDoc").select("userId, docType").eq("id", id).single(), "document") as { userId: string; docType: string };
  must(await admin().from("HiringDoc").update({ archivedAt: new Date().toISOString() }).eq("id", id), "archive document");
  await audit(me, "team.paperwork.archive", "User", row.userId, `Archived ${docLabel(row.docType)}`);
  back(row.userId, "paperwork");
}

// ---------- Pay rate history (owner) ----------
export async function addRate(form: FormData) {
  const me = await requireUser("OWNER");
  const kind = form.get("kind") === "MILEAGE" ? "MILEAGE" : "LABOR";
  const userId = kind === "LABOR" ? String(form.get("userId")) : null;
  const rate = Number(form.get("rate"));
  const effectiveFrom = s(form, "effectiveFrom") ?? today();
  try {
    await recordRate(me, { kind, userId, rate, effectiveFrom, note: s(form, "note") });
  } catch (e) {
    redirect(`/payroll/rates?error=${encodeURIComponent((e as Error).message)}`);
  }
  // "The rate today" lives on the person (and the mileage rule) so older screens agree.
  if (effectiveFrom <= today()) {
    const latest = must(await (userId
      ? admin().from("PayRate").select("rate").eq("kind", kind).eq("userId", userId)
      : admin().from("PayRate").select("rate").eq("kind", kind).is("userId", null)).lte("effectiveFrom", today()).order("effectiveFrom", { ascending: false }).limit(1).maybeSingle(), "rate") as { rate: number } | null;
    if (latest && userId) must(await admin().from("User").update({ hourlyRate: Number(latest.rate) }).eq("id", userId), "update pay rate");
    if (latest && !userId) must(await admin().from("Setting").upsert({ key: "mileageRate", value: Number(latest.rate), updatedAt: new Date().toISOString() }, { onConflict: "key" }), "update mileage rate");
  }
  revalidatePath("/", "layout");
  redirect("/payroll/rates?saved=1");
}
