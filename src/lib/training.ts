import "server-only";
import { admin, must } from "./supabase/server";
import { getSetting } from "./settings";
import { asTrainingRule, trainingBlock, type TrainingRule } from "./trainingRules";
import type { OnboardingDone, OnboardingStep } from "./types";

/** The owner's sign-off rule (Settings): off, prefer (default) or require. */
export async function getTrainingRule(): Promise<TrainingRule> {
  return asTrainingRule(await getSetting<string>("trainingRule"));
}

/** Who among these people is signed off (not revoked) for this location. */
export async function signedOffAt(userIds: string[], locationId: string): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = must(await admin().from("TrainingSignoff").select("userId").in("userId", userIds).eq("locationId", locationId).is("revokedAt", null), "sign-offs") as { userId: string }[];
  return new Set(rows.map((r) => r.userId));
}

/** Why this person can't be given (or ask for) a job here under the sign-off rule, or null. */
export async function trainingProblem(userId: string | null, locationId: string): Promise<string | null> {
  if (!userId) return null;
  const rule = await getTrainingRule();
  if (rule !== "require") return null;
  const who = must(await admin().from("User").select("name, role").eq("id", userId).single(), "team member") as { name: string; role: string };
  if (who.role !== "STAFF") return null;
  return trainingBlock(rule, who.role, (await signedOffAt([userId], locationId)).has(userId), who.name);
}

/** Keep only the people who may take an open shift here under the sign-off rule. */
export async function trainedFor<U extends { id: string; role: string }>(people: U[], locationId: string): Promise<U[]> {
  if ((await getTrainingRule()) !== "require") return people;
  const ok = await signedOffAt(people.filter((p) => p.role === "STAFF").map((p) => p.id), locationId);
  return people.filter((p) => p.role !== "STAFF" || ok.has(p.id));
}

export type SignoffView = { id: string; userId: string; locationId: string | null; sopId: string | null; signedAt: string; note: string | null; signedBy: { name: string } | null; location: { name: string } | null; sop: { title: string } | null };

/** Active sign-offs, onboarding steps and ticks for these people (Team and Training pages, dashboards). */
export async function loadTraining(userIds: string[]) {
  const sb = admin();
  if (!userIds.length) return { signoffs: [] as SignoffView[], steps: [] as OnboardingStep[], done: [] as OnboardingDone[] };
  const [so, st, dn] = await Promise.all([
    sb.from("TrainingSignoff").select("id, userId, locationId, sopId, signedAt, note, signedBy:User!TrainingSignoff_signedById_fkey(name), location:Location(name), sop:Sop(title)")
      .in("userId", userIds).is("revokedAt", null).order("signedAt", { ascending: false }),
    sb.from("OnboardingStep").select("*").eq("active", true).order("sortOrder"),
    sb.from("OnboardingDone").select("*").in("userId", userIds),
  ]);
  return {
    signoffs: must(so, "sign-offs") as unknown as SignoffView[],
    steps: must(st, "onboarding steps") as OnboardingStep[],
    done: must(dn, "onboarding") as OnboardingDone[],
  };
}
