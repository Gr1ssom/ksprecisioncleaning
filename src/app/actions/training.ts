"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { canOpenClient, canOpenLocation, scopeOf, visibleLocationIds } from "@/lib/access";
import { clientInScope, locationInScope } from "@/lib/scopeRules";
import { canManage } from "@/lib/team";
import { atLeast, isLead, type Role } from "@/lib/session";
import { gradeQuiz, readQuiz } from "@/lib/trainingRules";
import { setSettings } from "@/lib/settings";
import { asTrainingRule } from "@/lib/trainingRules";
import { getTrainingRule } from "@/lib/training";
import type { Profile } from "@/lib/types";

type Me = Profile;
const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const go = (path: string, error?: string) => {
  revalidatePath("/", "layout");
  const [base, hash] = path.split("#");
  redirect(`${base}${error ? `${base.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}` : ""}${hash ? `#${hash}` : ""}`);
};
const person = async (id: string) => must(await admin().from("User").select("id, name, role, active").eq("id", id).maybeSingle(), "team member") as Pick<Profile, "id" | "name" | "role" | "active"> | null;

// ---------- Onboarding ----------
/** Add or edit a step of the new-hire checklist (Settings). */
export async function saveOnboardingStep(form: FormData) {
  await requireUser("MANAGER");
  const sb = admin();
  const id = s(form, "id");
  const title = s(form, "title");
  if (!title) return go("/settings#onboarding", "Give the step a name, like \"Uniform and ID badge\".");
  const data = { title: title.slice(0, 120), detail: s(form, "detail")?.slice(0, 500) ?? null };
  if (id) must(await sb.from("OnboardingStep").update(data).eq("id", id), "save step");
  else {
    const last = must(await sb.from("OnboardingStep").select("sortOrder").order("sortOrder", { ascending: false }).limit(1), "steps") as { sortOrder: number }[];
    must(await sb.from("OnboardingStep").insert({ ...data, sortOrder: (last[0]?.sortOrder ?? 0) + 1 }), "add step");
  }
  go("/settings?saved=onboarding#onboarding");
}

/** Take a step off the checklist (kept with who did it, for the record) or put it back. */
export async function setOnboardingStepActive(id: string, active: boolean) {
  await requireUser("MANAGER");
  must(await admin().from("OnboardingStep").update({ active }).eq("id", id), "update step");
  go("/settings#onboarding");
}

/** Move a step up or down the list. */
export async function moveOnboardingStep(id: string, dir: -1 | 1) {
  await requireUser("MANAGER");
  const sb = admin();
  const steps = must(await sb.from("OnboardingStep").select("id, sortOrder").eq("active", true).order("sortOrder"), "steps") as { id: string; sortOrder: number }[];
  const i = steps.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= steps.length) return go("/settings#onboarding");
  [steps[i], steps[j]] = [steps[j], steps[i]];
  await Promise.all(steps.map((x, n) => sb.from("OnboardingStep").update({ sortOrder: n + 1 }).eq("id", x.id)));
  go("/settings#onboarding");
}

/** Who may tick someone's onboarding: themselves, a manager who manages them, or a trainer for staff. */
function mayTick(me: Me, target: { id: string; role: Role }) {
  if (me.id === target.id) return true;
  if (isLead(me.role)) return canManage(me, target);
  return me.role === "TRAINER" && target.role === "STAFF";
}

export async function tickOnboarding(userId: string, stepId: string, done: boolean, back: string) {
  const me = await requireUser();
  const target = await person(userId);
  if (!target || !mayTick(me, target)) return go(back, "You can't change this person's checklist.");
  const sb = admin();
  if (done) {
    const r = await sb.from("OnboardingDone").insert({ userId, stepId, doneById: me.id });
    if (r.error && r.error.code !== "23505") throw r.error;
  } else must(await sb.from("OnboardingDone").delete().eq("userId", userId).eq("stepId", stepId), "untick step");
  go(back);
}

// ---------- Training sign-offs ----------
/** Trainers, managers and owners sign off staff and trainers (not themselves) within their scope. */
async function mayTrain(me: Me, userId: string, target: { locationId?: string | null; sopId?: string | null }) {
  if (!atLeast(me.role, "TRAINER")) return "Only trainers and managers sign people off.";
  const who = await person(userId);
  if (!who || !who.active) return "That person isn't on the active team.";
  if (who.id === me.id) return "Someone else signs you off.";
  if (who.role !== "STAFF" && who.role !== "TRAINER") return "Sign-offs are for staff and trainers.";
  if (isLead(me.role) && !canManage(me, who)) return "Only the owner can do that for this person.";
  const scope = await scopeOf(me.id, me.role);
  if (target.locationId) {
    if (!locationInScope(scope, target.locationId)) return "That location is outside the ones you look after.";
  } else if (target.sopId) {
    const sop = must(await admin().from("Sop").select("locationId, clientId").eq("id", target.sopId).maybeSingle(), "SOP") as { locationId: string | null; clientId: string | null } | null;
    if (!sop) return "That SOP was removed.";
    if (sop.locationId ? !locationInScope(scope, sop.locationId) : sop.clientId ? !clientInScope(scope, sop.clientId) : false) return "That SOP is outside the places you look after.";
  } else return "Pick a location or an SOP.";
  return { who };
}

export async function signOff(form: FormData) {
  const me = await requireUser("TRAINER");
  const userId = String(form.get("userId") ?? "");
  const [kind, targetId] = String(form.get("target") ?? "").split(":");
  const target = kind === "location" ? { locationId: targetId, sopId: null } : kind === "sop" ? { locationId: null, sopId: targetId } : { locationId: null, sopId: null };
  const back = String(form.get("back") ?? "/team/training");
  const ok = await mayTrain(me, userId, target);
  if (typeof ok === "string") return go(back, ok);
  const sb = admin();
  const name = target.locationId
    ? (must(await sb.from("Location").select("name").eq("id", target.locationId).single(), "location") as { name: string }).name
    : (must(await sb.from("Sop").select("title").eq("id", target.sopId!).single(), "SOP") as { title: string }).title;
  const r = await sb.from("TrainingSignoff").insert({ userId, ...target, signedById: me.id, note: s(form, "note")?.slice(0, 300) ?? null }).select("id").single();
  if (r.error) {
    if (r.error.code === "23505") return go(back); // already signed off
    throw r.error;
  }
  await audit(me, "training.signoff", "TrainingSignoff", (r.data as { id: string }).id, `Signed off ${ok.who.name} for ${target.locationId ? "location" : "SOP"} ${name}`, { after: { userId, ...target } });
  await notify([userId], { kind: "training", title: `Signed off: ${name}`, body: `${me.name} signed you off${target.locationId ? " to work here on your own" : ""}.`, url: "/dashboard", dedupe: `signoff:${r.data!.id}` });
  go(back.includes("#") ? back : `${back}${back.includes("?") ? "&" : "?"}saved=1`);
}

/** Take a sign-off back (kept for the record). */
export async function revokeSignoff(id: string, back: string) {
  const me = await requireUser("TRAINER");
  const sb = admin();
  const row = must(await sb.from("TrainingSignoff").select("userId, locationId, sopId, revokedAt, location:Location(name), sop:Sop(title)").eq("id", id).maybeSingle(), "sign-off") as
    { userId: string; locationId: string | null; sopId: string | null; revokedAt: string | null; location: { name: string } | null; sop: { title: string } | null } | null;
  if (!row || row.revokedAt) return go(back);
  const ok = await mayTrain(me, row.userId, row);
  if (typeof ok === "string") return go(back, ok);
  must(await sb.from("TrainingSignoff").update({ revokedAt: new Date().toISOString(), revokedById: me.id }).eq("id", id).is("revokedAt", null), "revoke");
  await audit(me, "training.revoke", "TrainingSignoff", id, `Took back ${ok.who.name}'s sign-off for ${row.location?.name ?? row.sop?.title ?? "a site"}`, { before: { userId: row.userId, locationId: row.locationId, sopId: row.sopId } });
  go(back);
}

/** Owner: are sign-offs off, preferred when scheduling, or required? */
export async function saveTrainingRule(form: FormData) {
  const me = await requireUser("OWNER");
  const before = await getTrainingRule();
  const next = asTrainingRule(form.get("trainingRule"));
  await setSettings({ trainingRule: next });
  if (before !== next) await audit(me, "settings.training", "Setting", null, `Training sign-offs: ${before} → ${next}`, { before: { trainingRule: before }, after: { trainingRule: next } });
  go("/settings?saved=training#training");
}

// ---------- SOP quizzes ----------
/** Can this person read the SOP (the same rule as the SOPs page)? */
async function canReadSop(me: Me, sop: { locationId: string | null; clientId: string | null }) {
  if (sop.locationId) return canOpenLocation(me, sop.locationId);
  if (!sop.clientId) return true;
  if (isLead(me.role)) return canOpenClient(me, sop.clientId);
  const ids = await visibleLocationIds(me);
  if (!ids) return true;
  if (!ids.length) return false;
  const locs = must(await admin().from("Location").select("clientId").in("id", ids), "locations") as { clientId: string | null }[];
  return locs.some((l) => l.clientId === sop.clientId);
}

/** Take an SOP's quiz. Passing marks the SOP read and signs it off; every attempt is kept. */
export async function submitQuiz(sopId: string, form: FormData) {
  const me = await requireUser();
  const sb = admin();
  const sop = must(await sb.from("Sop").select("title, version, quiz, locationId, clientId").eq("id", sopId).maybeSingle(), "SOP") as { title: string; version: number; quiz: unknown; locationId: string | null; clientId: string | null } | null;
  if (!sop || !(await canReadSop(me, sop))) return go("/sops", "That SOP isn't available to you.");
  const quiz = readQuiz(sop.quiz);
  if (!quiz.length) return go(`/sops#${sopId}`);
  // Answers are only accepted for the version on screen (the quiz may have changed since).
  if (Number(form.get("version")) !== sop.version) return go(`/sops?quiz=${sopId}#${sopId}`, "This SOP was updated while you had it open. Read it again and retake the quiz.");
  const answers = quiz.map((_, i) => { const v = form.get(`a${i}`); return v == null ? null : Number(v); });
  const g = gradeQuiz(quiz, answers);
  must(await sb.from("QuizAttempt").insert({ sopId, userId: me.id, version: sop.version, score: g.score, total: g.total, passed: g.passed }), "save attempt");
  if (g.passed) {
    must(await sb.from("SopAck").upsert({ sopId, userId: me.id, version: sop.version }, { onConflict: "sopId,userId,version", ignoreDuplicates: true }), "mark read");
    const r = await sb.from("TrainingSignoff").insert({ userId: me.id, sopId, note: `Passed the quiz (${g.score}/${g.total}) on version ${sop.version}` });
    if (r.error && r.error.code !== "23505") throw r.error;
  }
  go(`/sops?quiz=${sopId}&score=${g.score}&total=${g.total}${g.wrong.length ? `&wrong=${g.wrong.join(",")}` : ""}#${sopId}`);
}
