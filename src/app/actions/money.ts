"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { admin, must } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { uploadDoc, uploadImage } from "@/lib/storage";
import { leads, notify } from "@/lib/notify";
import { isLead } from "@/lib/session";
import { linesTotal, parseLines } from "@/lib/money";
import { money, today } from "@/lib/format";
import { reorderCheck } from "@/lib/purchasing";
import type { Expense, Receipt } from "@/lib/types";

const s = (f: FormData, k: string) => (String(f.get(k) ?? "").trim() || null);
const amountOf = (f: FormData, k: string) => { const v = Number(String(f.get(k) ?? "").replace(/[$,]/g, "")); return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null; };
const go = (path: string) => { revalidatePath("/", "layout"); redirect(path); };
const err = (path: string, msg: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(msg)}`);

/** A receipt photo (already shrunk on the phone) or a PDF / image file. */
async function receiptFile(form: FormData, folder: string): Promise<{ path: string; name: string } | null> {
  const photo = form.get("photo");
  if (photo instanceof File && photo.size > 0) return { path: await uploadImage(photo, folder), name: "Receipt photo" };
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > 7_000_000) throw new Error("That file is over 7 MB. Take a photo of the receipt instead.");
    if (!/\.(pdf|png|jpe?g|webp|heic|gif)$/i.test(file.name)) throw new Error("Use a photo or a PDF of the receipt.");
    return { path: await uploadDoc(file, folder), name: file.name.slice(0, 120) };
  }
  return null;
}

// ---------- Expenses (owner) ----------
export async function saveExpense(form: FormData) {
  const me = await requireUser("OWNER");
  const id = s(form, "id");
  const amount = amountOf(form, "amount");
  const back = `/expenses${s(form, "month") ? `?month=${s(form, "month")}` : ""}`;
  if (amount == null || amount === 0) return err(back, "Enter the amount.");
  let file: { path: string; name: string } | null = null;
  try { file = await receiptFile(form, "receipts"); } catch (e) { return err(back, (e as Error).message); }
  const row: Record<string, unknown> = {
    date: s(form, "date") ?? today(), category: s(form, "category") ?? "Other", vendor: s(form, "vendor"), amount,
    note: s(form, "note"), monthly: form.get("monthly") === "on",
    ...(file ? { receiptPath: file.path, receiptName: file.name } : {}),
  };
  if (id) {
    const before = must(await admin().from("Expense").select("*").eq("id", id).single(), "expense") as Expense;
    must(await admin().from("Expense").update(row).eq("id", id), "save expense");
    await audit(me, "expense.edit", "Expense", id, `Edited expense ${before.category} ${money(before.amount)} → ${row.category} ${money(amount)}`);
  } else {
    const ins = must(await admin().from("Expense").insert({ ...row, createdById: me.id }).select("id").single(), "save expense") as { id: string };
    await audit(me, "expense.create", "Expense", ins.id, `Logged ${row.category} ${money(amount)}${row.vendor ? ` (${row.vendor})` : ""}`);
  }
  go(back);
}

export async function voidExpense(form: FormData) {
  const me = await requireUser("OWNER");
  const id = String(form.get("id"));
  const e = must(await admin().from("Expense").select("*").eq("id", id).single(), "expense") as Expense;
  must(await admin().from("Expense").update({ voidedAt: new Date().toISOString() }).eq("id", id), "void expense");
  await audit(me, "expense.void", "Expense", id, `Voided ${e.category} ${money(e.amount)} of ${e.date}`);
  go(`/expenses?month=${e.date.slice(0, 7)}`);
}

/** Copy last month's repeating expenses (rent, insurance …) into this month, once each. */
export async function copyMonthly(form: FormData) {
  const me = await requireUser("OWNER");
  const month = String(form.get("month")); // YYYY-MM to fill
  const [y, m] = month.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const sb = admin();
  const range = (mo: string) => [`${mo}-01`, new Date(Date.UTC(Number(mo.slice(0, 4)), Number(mo.slice(5, 7)), 0)).toISOString().slice(0, 10)];
  const [pa, pb] = range(prev), [ta, tb] = range(month);
  const last = must(await sb.from("Expense").select("*").eq("monthly", true).is("voidedAt", null).gte("date", pa).lte("date", pb), "monthly expenses") as Expense[];
  const have = must(await sb.from("Expense").select("category, vendor").eq("monthly", true).is("voidedAt", null).gte("date", ta).lte("date", tb), "this month") as Pick<Expense, "category" | "vendor">[];
  const todo = last.filter((e) => !have.some((h) => h.category === e.category && (h.vendor ?? "") === (e.vendor ?? "")));
  if (todo.length) {
    must(await sb.from("Expense").insert(todo.map((e) => {
      const day = Math.min(Number(e.date.slice(8, 10)), Number(tb.slice(8, 10)));
      return { date: `${month}-${String(day).padStart(2, "0")}`, category: e.category, vendor: e.vendor, amount: e.amount, note: e.note, monthly: true, createdById: me.id };
    })), "copy monthly");
    await audit(me, "expense.monthly", "Expense", null, `Added ${todo.length} repeating expense${todo.length === 1 ? "" : "s"} for ${month}`);
  }
  go(`/expenses?month=${month}`);
}

// ---------- Receipts ----------
/**
 * Scan in a receipt: photo, store, date, total and (optionally) the items. Anyone can submit;
 * "I paid with my own money" asks for reimbursement. The owner's own receipts are approved at
 * once. A manager or the owner can put the items into stock at a supply location.
 */
export async function submitReceipt(form: FormData) {
  const me = await requireUser("STAFF");
  const lines = parseLines(form);
  const total = amountOf(form, "total") || linesTotal(lines);
  if (!total) return err("/receipts?new=1", "Enter the receipt total (or the items and their prices).");
  let file: { path: string; name: string } | null = null;
  try { file = await receiptFile(form, "receipts"); } catch (e) { return err("/receipts?new=1", (e as Error).message); }
  if (!file) return err("/receipts?new=1", "Add a photo or file of the receipt.");
  const owner = me.role === "OWNER";
  const depotId = isLead(me.role) ? s(form, "depotId") : null;
  const sb = admin();
  const row = {
    submittedById: me.id, purchaseDate: s(form, "purchaseDate") ?? today(), vendor: s(form, "vendor"), total,
    category: s(form, "category") ?? "Supplies", purpose: s(form, "purpose"), assignmentId: s(form, "assignmentId"),
    lines, photoPath: file.path, fileName: file.name, reimburse: form.get("reimburse") === "on",
    status: owner ? "APPROVED" : "SUBMITTED", depotId,
    ...(owner ? { decidedById: me.id, decidedAt: new Date().toISOString() } : {}),
  };
  const r = must(await sb.from("Receipt").insert(row).select("*").single(), "save receipt") as Receipt;
  if (depotId) await stockLines(me, r, depotId);
  if (owner) await bookExpense(me, r);
  await audit(me, "receipt.submit", "Receipt", r.id, `${owner ? "Logged" : "Submitted"} a receipt for ${money(total)}${r.vendor ? ` from ${r.vendor}` : ""}${r.reimburse ? " (to reimburse)" : ""}`);
  if (!owner) await notify(await leads("owners"), { kind: "receipt", title: `${me.name} sent a receipt: ${money(total)}`, body: r.reimburse ? "They paid with their own money and want it back." : r.vendor ?? undefined, url: `/receipts#${r.id}` });
  go(`/receipts?sent=1#${r.id}`);
}

/** Put a receipt's linked items into stock (once) and keep each item's cost up to date. */
async function stockLines(me: { id: string }, r: Receipt, depotId: string) {
  if (r.stockedAt) return;
  const sb = admin();
  const items = r.lines.filter((l) => l.supplyId && l.qty >= 1);
  for (const l of items) {
    must(await sb.rpc("adjust_stock", { p_supply: l.supplyId, p_depot: depotId, p_delta: Math.round(l.qty), p_reason: "RECEIPT", p_user: me.id, p_assignment: null }), "add to stock");
    if (l.unitCost > 0) must(await sb.from("Supply").update({ unitCost: l.unitCost }).eq("id", l.supplyId!), "update cost");
  }
  must(await sb.from("Receipt").update({ stockedAt: new Date().toISOString(), depotId }).eq("id", r.id), "mark stocked");
  if (items.length) {
    await audit(me, "stock.receipt", "Receipt", r.id, `Added ${items.length} item${items.length === 1 ? "" : "s"} from a receipt to stock`);
    await reorderCheck([depotId]);
  }
}

/** An approved receipt becomes an expense (once). */
async function bookExpense(me: { id: string }, r: Receipt) {
  if (r.expenseId) return;
  const sb = admin();
  const who = r.submittedById ? (must(await sb.from("User").select("name").eq("id", r.submittedById).single(), "person") as { name: string }).name : null;
  const e = must(await sb.from("Expense").insert({
    date: r.purchaseDate, category: r.category, vendor: r.vendor, amount: r.total, receiptId: r.id, receiptPath: r.photoPath, receiptName: r.fileName,
    note: [r.purpose, who && r.submittedById !== me.id ? `Receipt from ${who}` : null].filter(Boolean).join(" · ") || null, createdById: me.id,
  }).select("id").single(), "book expense") as { id: string };
  must(await sb.from("Receipt").update({ expenseId: e.id }).eq("id", r.id), "link expense");
}

/** Owner: approve (books the expense) or reject, with a note the person sees. */
export async function decideReceipt(form: FormData) {
  const me = await requireUser("OWNER");
  const id = String(form.get("id"));
  const approve = form.get("decision") === "approve";
  const sb = admin();
  const r = must(await sb.from("Receipt").select("*").eq("id", id).single(), "receipt") as Receipt;
  if (r.status !== "SUBMITTED") return go(`/receipts#${id}`);
  const note = s(form, "note");
  must(await sb.from("Receipt").update({ status: approve ? "APPROVED" : "REJECTED", decidedById: me.id, decidedAt: new Date().toISOString(), decisionNote: note }).eq("id", id), "decide receipt");
  if (approve) {
    await bookExpense(me, r);
    const depotId = s(form, "depotId");
    if (depotId) await stockLines(me, r, depotId);
  }
  await audit(me, approve ? "receipt.approve" : "receipt.reject", "Receipt", id, `${approve ? "Approved" : "Rejected"} a ${money(r.total)} receipt${note ? `: ${note}` : ""}`);
  await notify([r.submittedById], {
    kind: "receipt", title: approve ? `Receipt approved: ${money(r.total)}` : `Receipt not approved: ${money(r.total)}`,
    body: approve ? (r.reimburse ? "You'll be paid back." : note ?? undefined) : note ?? "Ask the owner why.", url: `/receipts#${id}`,
  });
  go(`/receipts#${id}`);
}

/** Owner: the person has been paid back. */
export async function markReimbursed(form: FormData) {
  const me = await requireUser("OWNER");
  const id = String(form.get("id"));
  const r = must(await admin().from("Receipt").select("*").eq("id", id).single(), "receipt") as Receipt;
  if (r.status !== "APPROVED" || !r.reimburse) return go(`/receipts#${id}`);
  must(await admin().from("Receipt").update({ status: "REIMBURSED", reimbursedAt: new Date().toISOString() }).eq("id", id), "mark paid back");
  await audit(me, "receipt.reimburse", "Receipt", id, `Paid back ${money(r.total)}`);
  await notify([r.submittedById], { kind: "receipt", title: `Paid back: ${money(r.total)}`, url: `/receipts#${id}` });
  go(`/receipts#${id}`);
}

/** Manager or owner: add an approved receipt's items to stock later. */
export async function stockReceipt(form: FormData) {
  const me = await requireUser("MANAGER");
  const r = must(await admin().from("Receipt").select("*").eq("id", String(form.get("id"))).single(), "receipt") as Receipt;
  const depotId = s(form, "depotId");
  if (!depotId) return err("/receipts", "Pick where the items go.");
  await stockLines(me, r, depotId);
  go(`/receipts#${r.id}`);
}
