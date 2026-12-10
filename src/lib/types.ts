// Row shapes of the public tables (see supabase/migrations). Timestamps are ISO strings,
// DATE columns are "YYYY-MM-DD", numeric columns arrive as numbers.
import type { Role } from "./session";

export type Profile = {
  id: string; name: string; email: string; phone: string | null; role: Role; hourlyRate: number;
  waveEmployeeId: string | null; active: boolean; createdAt: string;
  /** Must choose their own password before using the app (new login or temporary password). */
  mustChangePassword: boolean;
  /** W-2 employee or 1099 contractor (contractors: no overtime, no mileage pay, paid as a vendor). */
  payType: PayType;
  /** First day of work (hiring paperwork deadlines count from it). */
  startDate: string | null;
  /** The app's look for this person (classic black and white, or the dark Halloween theme). */
  look?: "classic" | "halloween";
};
export type PayType = "W2" | "1099";
export type Client = {
  id: string; name: string; contactName: string | null; email: string | null; phone: string | null;
  billingAddress: string | null; waveCustomerId: string | null; notes: string | null; createdAt: string;
  /** Visit reports after check-out (off by default) and where they go (blank = the billing email). */
  reportsEnabled: boolean; reportEmail: string | null;
  /** Secret part of the client's read-only portal link (/c/<token>). The owner can change it. */
  portalToken: string;
  /** Smoking household / pets on site (with what kind), shown to whoever cleans there. */
  smoking: boolean; pets: boolean; petNotes: string | null;
};
export type Location = {
  id: string; name: string; address: string; latitude: number | null; longitude: number | null; geofenceM: number;
  accessNotes: string | null; active: boolean; clientId: string | null; createdAt: string;
  /** Job template (see src/lib/templates.ts); read with parseTemplate(). */
  jobTemplate: unknown;
  /** The home's size (quote calculator). sqftMeasuredAt is set when it was measured with the laser. */
  bedrooms?: number | null; fullBaths?: number | null; halfBaths?: number | null; sqft?: number | null;
  sqftMeasuredAt?: string | null; sqftMeasuredById?: string | null;
};
export type SupplyDepot = { id: string; name: string; address: string; latitude: number | null; longitude: number | null; geofenceM: number };
export type Sop = {
  id: string; title: string; category: string; body: string; version: number; updatedAt: string;
  /** Who it applies to: a location, a client (all its locations), or neither = the whole company. */
  locationId: string | null; clientId: string | null;
  /** Optional sources besides typed steps: a web link (Google Drive etc.) and/or an uploaded file. */
  linkUrl: string | null; filePath: string | null; fileName: string | null;
  /** Optional quiz ([{q, options, answer}]); read it with readQuiz(). Passing marks the SOP read. */
  quiz: unknown;
};
export type SopAck = { id: string; sopId: string; userId: string; version: number; ackedAt: string };
export type UserScope = { id: string; userId: string; clientId: string | null; locationId: string | null };
/** "This person has seen this task for this room": asked again only for tasks added later. */
export type TaskAck = { id: string; userId: string; roomId: string; label: string; assignmentId: string | null; ackedAt: string };
/** What someone acknowledged as new (SOPs and tasks) when they began a job. */
export type JobBriefing = { id: string; assignmentId: string; userId: string; sopCount: number; taskCount: number; ackedAt: string };
export type ServiceType = { id: string; name: string; sortOrder: number; active: boolean; /** Quote calculator: time against a standard clean (1 = standard). */ quoteMultiplier?: number };
export type ClientRate = { id: string; clientId: string; serviceTypeId: string; price: number };

/** A task as stored: on a room (custom) or a room type (common). Empty serviceTypeIds = every visit. */
export type TaskDef = { label: string; serviceTypeIds: string[]; minutes: number | null };
export type Layout = { id: string; name: string; locationId: string; imagePath: string | null; aspect: number; sortOrder: number; updatedAt: string };
export type Room = {
  id: string; layoutId: string; name: string; type: string; points: number[][]; color: string;
  customTasks: TaskDef[]; notes: string | null; sortOrder: number;
};
export type RoomTypeTask = { id: string; roomType: string; label: string; sortOrder: number; serviceTypeIds: string[]; minutes: number | null };
export type RoomSession = { id: string; assignmentId: string; roomId: string; userId: string; startedAt: string; endedAt: string | null };
export type RoomTaskCheck = { id: string; assignmentId: string; roomId: string; label: string; userId: string; doneAt: string };
export type RoomPhoto = { id: string; assignmentId: string; roomId: string; userId: string; kind: "before" | "after"; path: string; createdAt: string };

export type AssignmentStatus = "SCHEDULED" | "IN_PROGRESS" | "COMPLETED" | "MISSED" | "CANCELLED";
export type Assignment = {
  id: string; locationId: string; serviceTypeId: string | null; userId: string | null; createdById: string | null;
  date: string; startTime: string; endTime: string | null; status: AssignmentStatus; tasks: { label: string; done: boolean }[];
  notes: string | null; invoiceId: string | null; createdAt: string;
  /** Re-clean loop: the job this one fixes, and the inspection or issue behind it. */
  followUpOfId: string | null; inspectionId: string | null; issueId: string | null;
  /** Free visit (re-cleans): never invoiced, no revenue in reports. */
  noCharge: boolean;
};
export type CheckinType = "SUPPLY_PICKUP" | "SITE_IN" | "SITE_OUT" | "SUPPLY_DROPOFF";
export type Checkin = {
  id: string; type: CheckinType; userId: string; locationId: string | null; depotId: string | null; assignmentId: string | null;
  latitude: number | null; longitude: number | null; accuracyM: number | null; distanceM: number | null; withinFence: boolean | null;
  note: string | null; at: string;
};
export type TimeEntry = { id: string; userId: string; assignmentId: string | null; clockIn: string; clockOut: string | null; approved: boolean; note: string | null };
export type Supply = { id: string; name: string; sku: string | null; unit: string; unitCost: number; reorderAt: number };
export type StockLevel = { id: string; supplyId: string; depotId: string; quantity: number };
export type StockMovement = { id: string; supplyId: string; depotId: string; userId: string | null; delta: number; reason: string; at: string; assignmentId?: string | null };
export type InvoiceStatus = "DRAFT" | "SENT" | "PAID" | "VOID";
export type Invoice = {
  id: string; number: string; clientId: string; issueDate: string; dueDate: string; status: InvoiceStatus;
  lines: { description: string; quantity: number; unitPrice: number }[]; total: number; memo: string | null;
  waveInvoiceId: string | null; waveViewUrl: string | null; waveError: string | null; sentAt: string | null; paidAt: string | null; createdAt: string;
};
export type Issue = {
  id: string; title: string; detail: string | null; photoPath: string | null; locationId: string | null;
  /** Null for client complaints (source CLIENT). */
  reportedById: string | null; source: "STAFF" | "CLIENT"; assignmentId: string | null;
  status: "OPEN" | "RESOLVED"; createdAt: string; resolvedAt: string | null;
};
export type Announcement = { id: string; title: string; body: string; createdAt: string };
export type AuditEntry = {
  id: string; at: string; actorId: string | null; action: string; entity: string; entityId: string | null;
  summary: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null;
};
export type AppError = { id: string; at: string; message: string; digest: string | null; path: string | null; method: string | null; kind: string | null };

// Phase 2: shift clock, time off, availability, open-shift requests, notifications.
export type Shift = {
  id: string; userId: string; clockIn: string; clockOut: string | null; approved: boolean; note: string | null;
  inLat: number | null; inLng: number | null; outLat: number | null; outLng: number | null;
  /** Miles a manager entered for this day's driving; replaces the straight-line figure. */
  miles: number | null;
};
export type Break = { id: string; userId: string; shiftId: string | null; startedAt: string; endedAt: string | null };
export type RequestStatus = "PENDING" | "APPROVED" | "DENIED" | "CANCELLED";
export type TimeOff = {
  id: string; userId: string; startDate: string; endDate: string; reason: string | null; status: RequestStatus;
  decidedById: string | null; decidedAt: string | null; createdAt: string;
};
export type AvailabilityRow = { userId: string; weekday: number; available: boolean; startTime: string | null; endTime: string | null };
export type ShiftClaim = {
  id: string; assignmentId: string; userId: string; status: RequestStatus; note: string | null;
  decidedById: string | null; decidedAt: string | null; createdAt: string;
};
export type Notification = {
  id: string; userId: string; kind: string; title: string; body: string | null; url: string | null;
  dedupe: string | null; createdAt: string; readAt: string | null;
};

// Phase 3: inspections, client visit reports and feedback, monthly billing runs.
export type InspectionResult = "PASS" | "TOUCH_UP" | "FAIL";
export type Inspection = {
  id: string; assignmentId: string; inspectorId: string | null; cleanerId: string | null; locationId: string;
  note: string | null; score: number | null; createdAt: string; completedAt: string | null;
};
export type InspectionRoom = {
  id: string; inspectionId: string; roomId: string | null; roomName: string; result: InspectionResult;
  note: string | null; photoPath: string | null; createdAt: string;
};
export type VisitReport = {
  id: string; assignmentId: string; token: string; createdAt: string; sentAt: string | null; sentTo: string | null; emailError: string | null;
};
export type VisitFeedback = {
  id: string; assignmentId: string; rating: number; comment: string | null; cleanerId: string | null; locationId: string;
  createdAt: string; updatedAt: string;
};
export type BillingRun = { month: string; startedAt: string; invoices: number; byId: string | null };

// Phase 4: recurring series, supplies per job, purchase orders.
/** A repeating job. Its visits are Assignment rows with `seriesId` + `seriesDate` (the slot in the pattern). */
export type JobSeries = {
  id: string; locationId: string; serviceTypeId: string | null; userId: string | null;
  startTime: string; endTime: string | null; notes: string | null; tasks: { label: string; done: boolean }[];
  pattern: "daily" | "weekly" | "monthly" | "monthday"; everyWeeks: number; nth: number | null; startDate: string; endDate: string | null;
  everyDays: number; everyMonths: number; daysOfWeek: number[] | null; monthDay: number | null; maxVisits: number | null;
  pauses: { from: string; to: string }[];
  active: boolean; createdById: string | null; createdAt: string; updatedAt: string;
};
/** Extra Assignment columns from Phase 4 (kept apart so the base type stays as it was). */
export type SeriesLink = { seriesId: string | null; seriesDate: string | null; detached: boolean };
export type PurchaseOrderStatus = "DRAFT" | "ORDERED" | "RECEIVED" | "CANCELLED";
export type PurchaseOrder = {
  id: string; number: string; depotId: string; status: PurchaseOrderStatus; vendor: string | null; note: string | null;
  createdAt: string; orderedAt: string | null; receivedAt: string | null; orderedById: string | null; receivedById: string | null;
};
export type PurchaseOrderLine = { id: string; orderId: string; supplyId: string; qty: number; unitCost: number };

// ---------- Hiring and training (Phase 5) ----------
export type OnboardingStep = { id: string; title: string; detail: string | null; sortOrder: number; active: boolean; createdAt: string };
export type OnboardingDone = { userId: string; stepId: string; doneAt: string; doneById: string | null };
/** A trainer or manager confirms someone can work a location (or follow an SOP) alone. Exactly one of locationId / sopId. */
export type TrainingSignoff = {
  id: string; userId: string; locationId: string | null; sopId: string | null; signedById: string | null; signedAt: string;
  note: string | null; revokedAt: string | null; revokedById: string | null;
};
export type QuizAttempt = { id: string; sopId: string; userId: string; version: number; score: number; total: number; passed: boolean; at: string };

// Money and people: rate history, expenses, receipts, owner notes, reviews, hiring paperwork.
export type PayRate = {
  id: string; kind: "LABOR" | "MILEAGE"; userId: string | null; rate: number; effectiveFrom: string;
  note: string | null; createdById: string | null; createdAt: string;
};
export type Expense = {
  id: string; date: string; category: string; vendor: string | null; amount: number; note: string | null;
  monthly: boolean; receiptPath: string | null; receiptName: string | null; receiptId: string | null;
  createdById: string | null; createdAt: string; voidedAt: string | null;
};
export type ReceiptLine = { description: string; qty: number; unitCost: number; supplyId?: string | null };
export type ReceiptStatus = "SUBMITTED" | "APPROVED" | "REJECTED" | "REIMBURSED";
export type Receipt = {
  id: string; submittedById: string | null; purchaseDate: string; vendor: string | null; total: number; category: string;
  purpose: string | null; assignmentId: string | null; lines: ReceiptLine[]; photoPath: string | null; fileName: string | null;
  reimburse: boolean; status: ReceiptStatus; depotId: string | null; stockedAt: string | null;
  decidedById: string | null; decidedAt: string | null; decisionNote: string | null; reimbursedAt: string | null;
  expenseId: string | null; createdAt: string;
};
export type TeamNote = { id: string; userId: string; authorId: string | null; body: string; createdAt: string };
export type PerformanceReview = {
  id: string; userId: string; reviewerId: string | null; reviewDate: string; periodStart: string | null; periodEnd: string | null;
  rating: number | null; strengths: string | null; improvements: string | null; goals: string | null;
  filePath: string | null; fileName: string | null; shared: boolean; createdAt: string; updatedAt: string;
};
export type HiringDoc = {
  id: string; userId: string; docType: string; filePath: string | null; fileName: string | null; completedOn: string | null;
  expiresOn: string | null; note: string | null; uploadedById: string | null; createdAt: string; archivedAt: string | null;
};

// ---------- Safety Data Sheets ----------
/** One SDS per product (one active per inventory item). Found online (AUTO) or attached by hand (MANUAL); archived, never deleted. */
export type SafetySheet = {
  id: string; supplyId: string | null; productName: string; manufacturer: string | null;
  url: string | null; filePath: string | null; fileName: string | null;
  source: "AUTO" | "MANUAL"; status: "FOUND" | "SEARCHING" | "NOT_FOUND"; note: string | null;
  checkedAt: string | null; createdAt: string; updatedAt: string; archivedAt: string | null;
};

// ---------- Quote calculator ----------
export type QuoteAddon = { id: string; name: string; price: number; minutes: number; active: boolean; sortOrder: number; createdAt: string };
export type Quote = {
  id: string; number: string; status: "DRAFT" | "SENT" | "ACCEPTED" | "DECLINED";
  clientId: string | null; locationId: string | null; requestId: string | null;
  prospectName: string | null; prospectEmail: string | null; prospectPhone: string | null; address: string | null;
  serviceTypeId: string | null; frequency: string;
  bedrooms: number; fullBaths: number; halfBaths: number; sqft: number; sqftMeasured: boolean;
  inputs: { addonIds?: string[]; cleaners?: number; multiplier?: number; serviceName?: string; range?: { low: number; high: number } };
  lines: { kind: string; description: string; amount: number }[];
  perVisit: number; oneTime: number; minutes: number; note: string | null; validUntil: string | null; token: string;
  createdById: string | null; createdAt: string; sentAt: string | null; answeredAt: string | null; answerNote: string | null;
  source?: "STAFF" | "WEB";
};

export type Lead = {
  id: string; name: string; contact: string | null; area: string | null; service: string | null; quote: number | null;
  followUp: string | null; status: "NEW" | "CONTACTED" | "WALKTHROUGH" | "QUOTED" | "WON" | "LOST"; notes: string | null;
  source: "MANUAL" | "SCAN" | "WEB_QUOTE"; url: string | null; quoteId: string | null; clientId: string | null;
  createdById: string | null; createdAt: string; updatedAt: string; closedAt: string | null;
};
export type LeadFind = {
  id: string; url: string; title: string; snippet: string | null; site: string | null; kind: "RESIDENTIAL" | "COMMERCIAL";
  posted: string | null; area: string | null; status: "NEW" | "SAVED" | "DISMISSED"; leadId: string | null; foundAt: string; decidedAt: string | null;
};

/** A client's monthly schedule: sent when, and what they answered (one per client per month). */
export type ScheduleNotice = {
  id: string; clientId: string; month: string; status: "SENT" | "CONFIRMED" | "CHANGES" | "REVIEWED";
  sentAt: string | null; sentTo: string | null; emailError: string | null; sentById: string | null;
  comment: string | null; respondedAt: string | null; reviewedAt: string | null; reviewedById: string | null; createdAt: string;
};
/** A visit the client asked to move on their monthly schedule. */
export type ScheduleChange = {
  id: string; noticeId: string; assignmentId: string; fromDate: string; fromTime: string; toDate: string; toTime: string;
  status: "PENDING" | "ACCEPTED" | "DECLINED" | "WITHDRAWN"; decidedAt: string | null; decidedById: string | null; createdAt: string;
};
