// Hiring paperwork and pay rules for W-2 employees and 1099 contractors in Missouri (pure, tested
// in tests/hiring.test.ts). This is a checklist to keep the right papers on file, not legal advice:
// the page says to confirm with an accountant or employment lawyer, and rules change.
import type { PayType } from "./types";

export type DocKind = {
  key: string;
  label: string;
  /** Why it's needed and the deadline, in one or two plain sentences. */
  why: string;
  /** Required for everyone of this pay type, or only in some cases (shown as "if it applies"). */
  need: "required" | "if";
  /** A file is expected (else a date it was done is enough, e.g. the state new-hire report). */
  file: boolean;
  /** Days after the start date it is due (for the overdue warning). */
  dueDays?: number;
  /** It runs out (licence, insurance): ask for the expiry date. */
  expires?: boolean;
};

const BG: DocKind = { key: "BACKGROUND", label: "Background check consent and result", why: "Before a check, give the stand-alone FCRA disclosure and get written permission. Keep the result private.", need: "if", file: true };
const LICENSE: DocKind = { key: "DRIVER", label: "Driver's licence and car insurance", why: "They drive their own car for supply runs and between clients. Keep current copies.", need: "if", file: true, expires: true };
const EMERGENCY: DocKind = { key: "EMERGENCY", label: "Emergency contact", why: "Who to call if something happens on a job.", need: "required", file: false };

export const DOCS: Record<PayType, DocKind[]> = {
  W2: [
    { key: "I9", label: "Form I-9 (with ID checked)", why: "Federal. Section 1 on or before day one; you check their ID documents and finish section 2 within 3 business days of the start. Keep it apart from the personnel file.", need: "required", file: true, dueDays: 3 },
    { key: "W4", label: "Form W-4 (federal withholding)", why: "Federal. Before the first paycheck; enter it in Wave Payroll.", need: "required", file: true, dueDays: 7 },
    { key: "MOW4", label: "Form MO W-4 (Missouri withholding)", why: "Missouri Department of Revenue. Before the first paycheck.", need: "required", file: true, dueDays: 7 },
    { key: "NEWHIRE", label: "Missouri new-hire report", why: "Report every new employee to the Missouri new-hire program within 20 days of the start (Wave Payroll may do this for you: check). Record the date it was sent.", need: "required", file: false, dueDays: 20 },
    { key: "OFFER", label: "Signed offer letter (pay, at-will, start date)", why: "Shows the agreed pay rate, that they're hourly and paid overtime, and at-will employment.", need: "required", file: true, dueDays: 7 },
    { key: "HANDBOOK", label: "Handbook and safety acknowledgement", why: "Signed receipt of your policies, including chemical safety and where the Safety Data Sheets are (OSHA hazard communication training).", need: "required", file: true, dueDays: 14 },
    { key: "DEPOSIT", label: "Direct deposit form", why: "Only if they're paid by direct deposit.", need: "if", file: true },
    EMERGENCY, BG, LICENSE,
    { key: "EVERIFY", label: "E-Verify confirmation", why: "Needed if you work on Missouri state or local government contracts over $5,000 (and some others). Not needed for private clients only.", need: "if", file: true },
  ],
  "1099": [
    { key: "W9", label: "Form W-9", why: "Their legal name, business name and tax ID, before the first payment. You need it to file Form 1099-NEC.", need: "required", file: true, dueDays: 7 },
    { key: "AGREEMENT", label: "Signed independent contractor agreement", why: "Describes the work and pay per job, that they control how the work is done, set their own schedule, can work for others and pay their own taxes. No overtime, benefits or mileage pay.", need: "required", file: true, dueDays: 7 },
    { key: "COI", label: "Certificate of liability insurance", why: "Their own general liability cover protects you and your clients. Keep it current.", need: "if", file: true, expires: true },
    { key: "BUSINESS", label: "Business registration or EIN", why: "Helps show they run their own business (an important sign they're really a contractor).", need: "if", file: true },
    EMERGENCY, BG, LICENSE,
  ],
};

export type DocRow = { docType: string; filePath: string | null; completedOn: string | null; expiresOn: string | null; archivedAt?: string | null };
export type DocState<T extends DocRow = DocRow> = { kind: DocKind; doc: T | null; state: "done" | "missing" | "overdue" | "expired" | "expiring" | "optional" };

/** Each document for this pay type with its state: on file, missing, overdue, expired or expiring soon. */
export function docStatus<T extends DocRow>(payType: PayType, docs: T[], startDate: string | null, today: string): DocState<T>[] {
  const active = docs.filter((d) => !d.archivedAt);
  const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);
  return DOCS[payType].map((kind) => {
    const doc = active.filter((d) => d.docType === kind.key).sort((a, b) => (b.completedOn ?? "").localeCompare(a.completedOn ?? ""))[0] ?? null;
    const has = !!doc && (kind.file ? !!doc.filePath || !!doc.completedOn : !!doc.completedOn || !!doc.filePath);
    if (has) {
      if (kind.expires && doc!.expiresOn) {
        if (doc!.expiresOn < today) return { kind, doc, state: "expired" };
        if (doc!.expiresOn <= addDays(today, 30)) return { kind, doc, state: "expiring" };
      }
      return { kind, doc, state: "done" };
    }
    if (kind.need === "if") return { kind, doc, state: "optional" };
    if (startDate && kind.dueDays != null && addDays(startDate, kind.dueDays) < today) return { kind, doc, state: "overdue" };
    return { kind, doc, state: "missing" };
  });
}

/** How many required papers need attention (missing, overdue or expired). */
export const docsToDo = (s: DocState<DocRow>[]) => s.filter((d) => d.state === "missing" || d.state === "overdue" || d.state === "expired").length;

/** Paperwork never in the list above (e.g. old type after a pay-type change) still shows, as "Other". */
export const docLabel = (key: string) => [...DOCS.W2, ...DOCS["1099"]].find((d) => d.key === key)?.label ?? (key === "OTHER" ? "Other document" : key);

/**
 * How long to keep papers after someone leaves (shown on the page). I-9: 3 years after hire or 1
 * year after they leave, whichever is later. Payroll tax records (W-4, MO W-4, W-9): at least 4 years.
 */
export const RETENTION = "Keep these after someone leaves: I-9 for 3 years after the start or 1 year after they leave, whichever is later; W-4, MO W-4 and W-9 for at least 4 years. Turning someone off keeps their papers.";

/** What each pay type means in the app (shown on Team and Payroll). */
export const PAY_TYPE_INFO: Record<PayType, { label: string; summary: string }> = {
  W2: { label: "W-2 employee", summary: "Hourly through Wave Payroll with taxes withheld, overtime at 1.5× over 40 h a week, mileage paid per mile, Missouri minimum wage applies." },
  "1099": { label: "1099 contractor", summary: "Paid per the contractor agreement as a vendor (not through payroll): no withholding, no overtime, no mileage pay. File Form 1099-NEC by January 31 if paid $2,000 or more in the year." },
};
