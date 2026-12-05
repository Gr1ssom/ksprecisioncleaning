import { notFound } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { serviceTypes } from "@/lib/pricing";
import { JobForm } from "../../JobForm";
import type { Assignment, SeriesLink } from "@/lib/types";
import { requireLocation, visibleLocationIds } from "@/lib/access";
import { today } from "@/lib/format";

type Opt = { id: string; name: string };

export default async function EditJob({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; repeat?: string }> }) {
  const me = await requireUser("MANAGER");
  const { id } = await params;
  const sp = await searchParams;
  const ids = await visibleLocationIds(me);
  const sb = admin();
  const [job, locations, staff, services] = await Promise.all([
    sb.from("Assignment").select("*").eq("id", id).maybeSingle(),
    ids ? sb.from("Location").select("id, name").in("id", ids).order("name") : sb.from("Location").select("id, name").order("name"),
    sb.from("User").select("id, name").eq("active", true).order("name"),
    serviceTypes(false),
  ]);
  const j = must(job, "job") as (Assignment & SeriesLink) | null;
  if (!j) notFound();
  await requireLocation(me, j.locationId);
  return (
    <>
      <PageHeader title={sp.repeat && !j.seriesId ? "Make this work order repeat" : "Edit work order"} />
      {sp.error && <div className="mb-4 max-w-2xl rounded-lg bg-red-50 p-3 text-sm text-red-800">{sp.error.slice(0, 200)}</div>}
      <JobForm locations={must(locations, "locations") as Opt[]} staff={must(staff, "team") as Opt[]}
        serviceTypes={services.filter((t) => t.active || t.id === j.serviceTypeId)} job={j} today={today()} defaults={sp.repeat ? { repeat: sp.repeat } : undefined} />
    </>
  );
}
