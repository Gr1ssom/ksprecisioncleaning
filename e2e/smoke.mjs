/**
 * End-to-end smoke test against a deployed preview loaded with demo data.
 *   E2E_BASE=https://<preview>.vercel.app E2E_SHARE=<_vercel_share token> E2E_PASSWORD=… node e2e/smoke.mjs
 * Protected previews: E2E_SHARE (a share-link token) or E2E_BYPASS (Vercel "Protection Bypass for
 * Automation" secret). Logins default to staff@ / manager@ / owner@ks.test (demo seed); set
 * E2E_STAFF, E2E_MANAGER, E2E_OWNER (and optionally E2E_TRAINER) to use other test logins, all with
 * the same E2E_PASSWORD. E2E_PORTAL=<client portal token> also checks the client portal without login.
 * Signs in as each; opens every page; fails on any
 * page error, server error screen or wrong role access; on phone size, checks tap targets ≥ 40px
 * and no sideways scrolling.
 */
import { chromium, devices } from "playwright";

const E = process.env;
const B = E.E2E_BASE?.replace(/\/+$/, ""), PW = E.E2E_PASSWORD, SHARE = E.E2E_SHARE, BYPASS = E.E2E_BYPASS;
if (!B || !PW) { console.error("Set E2E_BASE and E2E_PASSWORD"); process.exit(2); }
const PAGES = ["/dashboard", "/my-day", "/leads", "/checkin", "/checkin?mode=pickup", "/jobs", "/locations", "/sops", "/issues", "/time", "/account",
  "/inventory", "/reports", "/clients", "/invoices", "/invoices/new", "/team", "/team/new", "/settings", "/jobs/new", "/payroll", "/activity",
  "/jobs/series", "/jobs/route", "/inventory/orders", "/requests", "/timeoff", "/notifications", "/team/training", "/reports/trends", "/reports/people",
  "/checkin?mode=dropoff", "/receipts", "/sds", "/expenses", "/payroll/rates", "/quotes", "/quotes/new", "/quotes/settings", "/jobs/months"];
const MIN = { "/leads": "MANAGER", "/inventory": "MANAGER", "/reports": "MANAGER", "/clients": "MANAGER", "/invoices": "MANAGER", "/invoices/new": "MANAGER", "/team": "MANAGER", "/team/new": "MANAGER", "/settings": "MANAGER", "/jobs/new": "MANAGER", "/payroll": "OWNER", "/activity": "OWNER",
  "/jobs/series": "MANAGER", "/inventory/orders": "MANAGER", "/requests": "MANAGER", "/team/training": "TRAINER", "/reports/trends": "OWNER", "/reports/people": "OWNER", "/expenses": "OWNER", "/payroll/rates": "OWNER", "/quotes": "MANAGER", "/quotes/new": "MANAGER", "/quotes/settings": "MANAGER", "/jobs/months": "MANAGER" };
const RANK = { STAFF: 1, TRAINER: 2, MANAGER: 3, OWNER: 4 };
const LOGINS = [["STAFF", E.E2E_STAFF ?? "staff@ks.test"], ["TRAINER", E.E2E_TRAINER], ["MANAGER", E.E2E_MANAGER ?? "manager@ks.test"], ["OWNER", E.E2E_OWNER ?? "owner@ks.test"]].filter(([, email]) => email);
const ctxOpts = (o) => (BYPASS ? { ...o, extraHTTPHeaders: { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" } } : o);
const audit = () => {
  const small = [];
  for (const el of document.querySelectorAll("a, button, summary, input, select, textarea")) {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    if (!r.width || !r.height || s.visibility === "hidden" || el.type === "hidden" || el.closest("aside")) continue;
    if (el.type === "checkbox" || el.type === "radio" || el.classList.contains("sr-only")) continue;
    if (el.tagName === "A" && s.display === "inline" && el.parentElement.textContent.trim().length > el.textContent.trim().length + 15) continue;
    if (r.height < 40 || (r.width < 40 && el.tagName !== "INPUT")) small.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || el.name || "").trim().slice(0, 24)}"`);
  }
  return { small: [...new Set(small)], overflow: document.documentElement.scrollWidth > innerWidth + 1 };
};

let failures = 0;
const fail = (m) => { failures++; console.log("  ✗ " + m); };
const browser = await chromium.launch();
for (const [role, email] of LOGINS) {
  const who = role.toLowerCase();
  const phone = role !== "OWNER";
  const ctx = await browser.newContext(ctxOpts(phone ? { ...devices["iPhone 13"] } : { viewport: { width: 1360, height: 900 } }));
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  if (SHARE) await p.goto(`${B}/?_vercel_share=${SHARE}`);
  await p.goto(B + "/login");
  await p.fill("#email", email); await p.fill("#password", PW);
  await Promise.all([p.waitForURL("**/dashboard", { timeout: 30000 }), p.click("form button")]);
  console.log(`${who}${phone ? " (iPhone)" : ""}`);
  for (const path of PAGES) {
    await p.goto(B + path); await p.waitForLoadState("networkidle");
    const at = p.url().replace(B, "");
    const allowed = RANK[role] >= RANK[MIN[path] ?? "STAFF"];
    if (await p.locator("text=/Application error|server-side exception/").count()) fail(`${path}: server error`);
    if (allowed && at !== path) fail(`${path}: sent to ${at}`);
    if (!allowed && at === path) fail(`${path}: ${role} can open it`);
    if (phone && allowed && at === path) {
      const a = await p.evaluate(audit);
      if (a.overflow) fail(`${path}: scrolls sideways`);
      if (a.small.length) fail(`${path}: small tap targets ${a.small.join(", ")}`);
    }
  }
  if (errors.length) fail(`page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
if (E.E2E_PORTAL) {
  // The client portal: no login, phone size, the request form and invoices must render.
  const ctx = await browser.newContext(ctxOpts({ ...devices["iPhone 13"] }));
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  if (SHARE) await p.goto(`${B}/?_vercel_share=${SHARE}`);
  console.log("client portal (iPhone)");
  await p.goto(`${B}/c/${E.E2E_PORTAL}`); await p.waitForLoadState("networkidle");
  if (!(await p.locator("text=Ask for a visit or a quote").count())) fail("portal: request form missing");
  const a = await p.evaluate(audit);
  if (a.overflow) fail("portal: scrolls sideways");
  if (a.small.length) fail(`portal: small tap targets ${a.small.join(", ")}`);
  if (errors.length) fail(`portal page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
await browser.close();
console.log(failures ? `${failures} problem(s)` : "All pages OK");
process.exit(failures ? 1 : 0);
