import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { admin, authClient } from "./supabase/server";
import { atLeast, type Role } from "./session";
import type { Profile } from "./types";

/**
 * The signed-in Supabase Auth user + their staff profile (row in "User"), once per request.
 * The token is verified locally against the project's signing keys (getClaims, no network call),
 * then the profile and, for anyone not yet at aal2, their 2-step factors load in parallel.
 */
export const currentUser = cache(async (): Promise<Profile | null> => {
  const sb = await authClient();
  const { data } = await sb.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return null;
  const [{ data: profile }, factors] = await Promise.all([
    admin().from("User").select("*").eq("id", claims.sub).maybeSingle(),
    // 2-step sign-in: someone with a verified factor must have entered their code this session.
    // Read from Auth (not the cookie, which the browser could edit).
    claims.aal === "aal2" ? null : admin().auth.admin.mfa.listFactors({ userId: claims.sub }),
  ]);
  if (factors?.data?.factors?.some((f) => f.status === "verified")) redirect("/login/verify");
  // A new login or a temporary password: they choose their own before going any further.
  if ((profile as Profile | null)?.mustChangePassword) redirect("/reset?first=1");
  return (profile as Profile | null) ?? null;
});

/** Require a signed-in, active user with at least `min` role. */
export async function requireUser(min: Role = "STAFF"): Promise<Profile> {
  const user = await currentUser();
  if (!user || !user.active) redirect("/login");
  if (!atLeast(user.role, min)) redirect("/dashboard");
  return user;
}
