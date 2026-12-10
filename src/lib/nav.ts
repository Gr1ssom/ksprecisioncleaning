import {
  LayoutDashboard, MapPin, CalendarDays, CalendarCheck, Building2, BookOpen, TriangleAlert, Clock, Package,
  BarChart3, Handshake, ReceiptText, FlaskConical, Banknote, BadgeDollarSign, Repeat, Route, ShoppingCart, TrendingUp, UserCheck, Receipt, Users, Settings, Wallet, History, UserCog, Ellipsis, CalendarOff, Inbox, Bell, GraduationCap, Calculator, Sunrise, UserSearch, type LucideIcon,
} from "lucide-react";
import { atLeast, isField, type Role } from "./session";

/** One page. `min` is the lowest role that may open it (the page itself checks again). */
export type NavLink = { href: string; label: string; icon: LucideIcon; min: Role };
/** A sidebar entry. With `tabs`, it is a section: the pages inside show as tabs across the top. */
export type NavItem = NavLink & { mobile?: boolean; tabs?: NavLink[]; /** Shorter label for the phone tab bar. */ short?: string };

const dashboard: NavItem = { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, min: "STAFF", mobile: true };
const myday: NavLink = { href: "/my-day", label: "My day", icon: Sunrise, min: "STAFF" };
const leadsTab: NavLink = { href: "/leads", label: "Leads", icon: UserSearch, min: "MANAGER" };
const checkin: NavItem = { href: "/checkin", label: "Check in", icon: MapPin, min: "STAFF", mobile: true };
const jobs: NavItem = { href: "/jobs", label: "Work orders", short: "Orders", icon: CalendarDays, min: "STAFF", mobile: true };
const schedule: NavLink = { href: "/jobs", label: "Schedule", icon: CalendarDays, min: "STAFF" };
const series: NavLink = { href: "/jobs/series", label: "Series", icon: Repeat, min: "MANAGER" };
const route: NavLink = { href: "/jobs/route", label: "Route", icon: Route, min: "STAFF" };
const months: NavLink = { href: "/jobs/months", label: "Client months", icon: CalendarCheck, min: "MANAGER" };
const clients: NavLink = { href: "/clients", label: "Clients", icon: Handshake, min: "MANAGER" };
const locations: NavLink = { href: "/locations", label: "Locations", icon: Building2, min: "STAFF" };
const sops: NavLink = { href: "/sops", label: "SOPs", icon: BookOpen, min: "STAFF" };
const issues: NavLink = { href: "/issues", label: "Issues", icon: TriangleAlert, min: "STAFF" };
const hours: NavLink = { href: "/time", label: "Hours", icon: Clock, min: "STAFF" };
const payroll: NavLink = { href: "/payroll", label: "Payroll", icon: Wallet, min: "OWNER" };
const account: NavLink = { href: "/account", label: "My account", icon: UserCog, min: "STAFF" };
const timeoff: NavLink = { href: "/timeoff", label: "Time off", icon: CalendarOff, min: "STAFF" };
const requests: NavLink = { href: "/requests", label: "Requests", icon: Inbox, min: "MANAGER" };
const alerts: NavLink = { href: "/notifications", label: "Alerts", icon: Bell, min: "STAFF" };
const training: NavLink = { href: "/team/training", label: "Training", icon: GraduationCap, min: "TRAINER" };
const sds: NavLink = { href: "/sds", label: "Safety sheets", icon: FlaskConical, min: "STAFF" };
const receipts: NavLink = { href: "/receipts", label: "Receipts", icon: ReceiptText, min: "STAFF" };
const rates: NavLink = { href: "/payroll/rates", label: "Pay rates", icon: BadgeDollarSign, min: "OWNER" };
const quotes: NavLink = { href: "/quotes", label: "Quotes", icon: Calculator, min: "MANAGER" };
const expenses: NavLink = { href: "/expenses", label: "Expenses", icon: Banknote, min: "OWNER" };

/** Staff and trainers work from a short flat list: the things they do on site. */
const STAFF: NavItem[] = [dashboard, myday, checkin, jobs, { ...locations, mobile: true }, sops, sds, training, issues, hours, timeoff, receipts, alerts, account];

/** Managers and the owner: related pages share one sidebar entry and switch with tabs. */
const LEAD: NavItem[] = [
  { ...dashboard, tabs: [{ href: dashboard.href, label: dashboard.label, icon: dashboard.icon, min: dashboard.min }, myday] }, checkin, { ...jobs, tabs: [schedule, series, months, route] },
  { ...clients, mobile: true, tabs: [clients, leadsTab, quotes, locations, sops, sds] },
  { ...hours, tabs: [hours, requests, timeoff, payroll, rates] },
  { href: "/invoices", label: "Invoices", icon: Receipt, min: "MANAGER" },
  {
    href: "/inventory", label: "Inventory", icon: Package, min: "MANAGER",
    tabs: [{ href: "/inventory", label: "Stock", icon: Package, min: "MANAGER" }, { href: "/inventory/orders", label: "Orders", icon: ShoppingCart, min: "MANAGER" }, { ...receipts, min: "MANAGER" }],
  },
  { href: "/team", label: "Team", icon: Users, min: "MANAGER", tabs: [{ href: "/team", label: "Team", icon: Users, min: "MANAGER" }, training] },
  {
    href: "/reports", label: "More", icon: Ellipsis, min: "MANAGER",
    tabs: [
      { href: "/reports", label: "Reports", icon: BarChart3, min: "MANAGER" },
      { href: "/reports/trends", label: "Trends", icon: TrendingUp, min: "OWNER" },
      { href: "/reports/people", label: "People", icon: UserCheck, min: "OWNER" },
      expenses,
      { href: "/activity", label: "Activity", icon: History, min: "OWNER" },
      issues,
      alerts,
      { href: "/settings", label: "Settings", icon: Settings, min: "MANAGER" },
      account,
    ],
  },
];

/** The sidebar for a role, with tabs the role can't open removed. */
export function navFor(role: Role): NavItem[] {
  return (isField(role) ? STAFF : LEAD)
    .filter((i) => atLeast(role, i.min))
    .map((i) => (i.tabs ? { ...i, tabs: i.tabs.filter((t) => atLeast(role, t.min)) } : i));
}

export const onPage = (path: string, href: string) => path === href || path.startsWith(href + "/");
/** Is this sidebar entry (or one of its tabs) the page being shown? */
export const itemActive = (path: string, i: NavItem) => (i.tabs ?? [i]).some((t) => onPage(path, t.href)) || onPage(path, i.href);
/** The tabs to show above the page, if it sits in a section with more than one. */
export function tabsFor(role: Role, path: string): NavLink[] {
  const item = navFor(role).find((i) => i.tabs && i.tabs.some((t) => onPage(path, t.href)));
  return item?.tabs && item.tabs.length > 1 ? item.tabs : [];
}
/** The one tab to highlight: the most specific tab containing this page (/jobs/series over /jobs). */
export function activeTab(tabs: NavLink[], path: string): string | null {
  const hits = tabs.filter((t) => onPage(path, t.href)).sort((a, b) => b.href.length - a.href.length);
  return hits[0]?.href ?? null;
}
/** Every page a role can reach from the navigation, flattened (the phone's "More" sheet uses this). */
export const pagesFor = (items: NavItem[]): NavLink[] => items.flatMap((i) => i.tabs ?? [i]);
