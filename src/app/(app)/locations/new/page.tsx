import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { LocationForm } from "../LocationForm";
import { visibleClientIds } from "@/lib/access";

export default async function NewLocation() {
  const me = await requireUser("MANAGER");
  const ids = await visibleClientIds(me);
  const clients = (must(await admin().from("Client").select("id, name").order("name"), "clients") as { id: string; name: string }[]).filter((c) => !ids || ids.includes(c.id));
  return (<><PageHeader title="New location" /><div className="card max-w-2xl"><LocationForm clients={clients} /></div></>);
}
