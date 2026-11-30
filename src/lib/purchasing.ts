import "server-only";
import { admin, must } from "./supabase/server";
import { leads, notify } from "./notify";

/**
 * Put anything at or below its reorder point on the depot's draft purchase order (made if needed,
 * see reorder_low_stock in the Phase 4 migration) and tell the owner once per draft. Never throws:
 * a failed reorder check must not fail the pickup or stock change that caused it.
 */
export async function reorderCheck(depotIds?: string[]) {
  try {
    const sb = admin();
    const ids = depotIds ?? (must(await sb.from("SupplyDepot").select("id"), "pickup locations") as { id: string }[]).map((d) => d.id);
    let added = 0;
    for (const depotId of ids) {
      const rows = must(await sb.rpc("reorder_low_stock", { p_depot: depotId }), "reorder") as { order_id: string; created: boolean; added: number }[] | null;
      const r = rows?.[0];
      if (!r?.order_id || !r.added) continue;
      added += r.added;
      const po = must(await sb.from("PurchaseOrder").select("number, depot:SupplyDepot(name)").eq("id", r.order_id).single(), "order") as unknown as { number: string; depot: { name: string } };
      // Once per draft (dedupe on the order), even as more items are added to it.
      await notify(await leads("owners"), {
        kind: "reorder", title: `Draft order ${po.number}: ${po.depot.name}`,
        body: `${r.added} item${r.added === 1 ? "" : "s"} at or below the reorder point. Review and order.`,
        url: "/inventory/orders", dedupe: `po:${r.order_id}`,
      });
    }
    return added;
  } catch (e) {
    console.error("reorder check failed", e);
    return 0;
  }
}
