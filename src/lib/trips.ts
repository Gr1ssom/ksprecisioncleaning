import "server-only";
import { admin, must } from "./supabase/server";
import { fenceCheck } from "./geo";
import { FieldError, type Geo } from "./fieldOps";
import type { Profile, SupplyDepot } from "./types";

/**
 * Supply drop-off: the last stop of the day's round trip (pickup → client → back to the supply
 * location). Records the check-in (its GPS closes the trip's miles), puts returned supplies back
 * into stock and ends the day. Refused while the person is still checked in at a job.
 */
export async function dropoff(user: Profile, depotId: string, geo: Geo, note: string | null, items: { supplyId: string; qty: number }[]) {
  const depot = must(await admin().from("SupplyDepot").select("*").eq("id", depotId).single(), "supply location") as SupplyDepot;
  const fence = fenceCheck(geo, depot);
  const { error } = await admin().rpc("supply_dropoff", {
    p_user: user.id, p_depot: depotId, p_lat: geo.lat, p_lng: geo.lng, p_acc: geo.acc,
    p_distance: fence.distanceM, p_within: fence.withinFence, p_note: note, p_items: items,
  });
  if (error) {
    if (error.message.includes("Check out of your job")) throw new FieldError("Check out of your work order before dropping off.");
    throw new Error(`Drop-off: ${error.message}`);
  }
  return fence;
}
