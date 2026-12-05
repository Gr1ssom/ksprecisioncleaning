import { requireUser } from "@/lib/auth";
import { authClient } from "@/lib/supabase/server";
import { Badge, PageHeader } from "@/components/ui";
import { ROLE_INFO } from "@/lib/team";
import { PasswordForm, TwoStep } from "./AccountForms";
import { LookToggle } from "@/components/LookToggle";
import { cleanLook } from "@/lib/myday";
import { admin, must } from "@/lib/supabase/server";
import { signedUrls } from "@/lib/storage";
import { ReviewView } from "../team/[id]/PeoplePanels";
import type { PerformanceReview } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Account() {
  const me = await requireUser();
  const sb = await authClient();
  const { data } = await sb.auth.mfa.listFactors();
  const factor = data?.totp?.[0] ?? null;
  // Reviews a manager or the owner chose to share with this person.
  const reviews = must(await admin().from("PerformanceReview").select("*").eq("userId", me.id).eq("shared", true).order("reviewDate", { ascending: false }), "reviews") as PerformanceReview[];
  const urls = await signedUrls(reviews.map((r) => r.filePath), 600);
  return (
    <>
      <PageHeader title="My account" subtitle={me.email} action={<Badge value={me.role} label={ROLE_INFO[me.role].label.toLowerCase()} />} />
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card">
          <h2 className="h2 mb-3">Change password</h2>
          <PasswordForm />
        </section>
        <section className="card">
          <h2 className="h2 mb-1">2-step sign-in</h2>
          <p className="muted mb-3">
            {me.role === "OWNER" ? "Strongly recommended for the owner: your login can see pay rates and payroll. " : ""}
            After your password, you&apos;ll enter a code from an authenticator app on your phone.
          </p>
          <TwoStep enabledFactorId={factor?.id ?? null} />
        </section>
        <section className="card">
          <h2 className="h2 mb-1">Look</h2>
          <p className="muted mb-3">Changes the whole app for you only: the black and white classic look, or the dark Halloween theme.</p>
          <LookToggle look={cleanLook(me.look)} />
        </section>
        {reviews.length > 0 && (
          <section className="card lg:col-span-2">
            <h2 className="h2 mb-3">My performance reviews</h2>
            <ul className="space-y-3">{reviews.map((r) => <li key={r.id} className="rounded-lg border border-slate-200 p-3"><ReviewView r={r} url={r.filePath ? urls[r.filePath] : undefined} /></li>)}</ul>
          </section>
        )}
      </div>
    </>
  );
}
