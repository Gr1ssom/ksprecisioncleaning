import "server-only";
import { admin, must } from "@/lib/supabase/server";
import { visibleClientIds, visibleLocationIds } from "@/lib/access";
import { getQuoteRules, quoteAddons } from "@/lib/quotes";
import type { Profile } from "@/lib/types";

/** Everything the calculator needs, limited to the clients and locations this person manages. */
export async function calcProps(me: Profile) {
  const sb = admin();
  const [cids, lids] = await Promise.all([visibleClientIds(me), visibleLocationIds(me)]);
  let cq = sb.from("Client").select("id, name").order("name");
  if (cids) cq = cq.in("id", cids);
  let lq = sb.from("Location").select("id, name, clientId, bedrooms, fullBaths, halfBaths, sqft, sqftMeasuredAt").eq("active", true).order("name");
  if (lids) lq = lq.in("id", lids);
  const [clients, locations, services, addons, rules] = await Promise.all([
    cq.then((r) => must(r, "clients") as { id: string; name: string }[]),
    lq.then((r) => must(r, "locations") as { id: string; name: string; clientId: string | null; bedrooms: number | null; fullBaths: number | null; halfBaths: number | null; sqft: number | null; sqftMeasuredAt: string | null }[]),
    sb.from("ServiceType").select("id, name, quoteMultiplier").eq("active", true).order("sortOrder").order("name").then((r) => (must(r, "services") as { id: string; name: string; quoteMultiplier: number }[]).map((t) => ({ id: t.id, name: t.name, multiplier: Number(t.quoteMultiplier ?? 1) }))),
    quoteAddons(),
    getQuoteRules(),
  ]);
  return { clients, locations, services, addons: addons.map((a) => ({ id: a.id, name: a.name, price: a.price, minutes: a.minutes })), rules };
}
