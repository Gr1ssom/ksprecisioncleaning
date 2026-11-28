import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { serviceTypes } from "@/lib/pricing";
import { JobForm } from "../JobForm";
import { visibleLocationIds } from "@/lib/access";

type Opt = { id: string; name: string };

export default async function NewJob({ searchParams }: { searchParams: Promise<{ locationId?: string; date?: string; error?: string }> }) {
  const me = await requireUser("MANAGER");
  const sp = await searchParams;
  const sb = admin();
  const ids = await visibleLocationIds(me);
  const lq = sb.from("Location").select("id, name").eq("active", true).order("name");
  const [locations, staff, services] = await Promise.all([
    ids ? lq.in("id", ids) : lq,
    sb.from("User").select("id, name").eq("active", true).order("name"),
    serviceTypes(),
  ]);
  return (
    <>
      <PageHeader title="New job" />
      {sp.error && <div className="mb-4 max-w-2xl rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <JobForm locations={must(locations, "locations") as Opt[]} staff={must(staff, "team") as Opt[]} serviceTypes={services} defaults={sp} />
    </>
  );
}
