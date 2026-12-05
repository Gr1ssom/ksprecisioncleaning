import type { Role } from "./session";

/** Who may manage whom. Owners: everyone. Managers: staff and trainers. Nobody edits their own role/status. */
export function canManage(me: { id: string; role: Role }, target: { id: string; role: Role }) {
  if (me.role === "OWNER") return true;
  if (me.role === "MANAGER") return (target.role === "STAFF" || target.role === "TRAINER") && target.id !== me.id;
  return false;
}

/** Roles `me` may give someone. */
export const assignableRoles = (me: { role: Role }): Role[] => (me.role === "OWNER" ? ["STAFF", "TRAINER", "MANAGER", "OWNER"] : me.role === "MANAGER" ? ["STAFF", "TRAINER"] : []);

export const ROLE_INFO: Record<Role, { label: string; summary: string }> = {
  STAFF: { label: "Staff", summary: "Their own work orders, check-ins, room map, SOPs, issues and hours. Sees a location only while scheduled there." },
  TRAINER: { label: "Trainer", summary: "Everything staff can do, plus the schedule, locations and room maps of the people they train, and writing SOPs." },
  MANAGER: { label: "Manager", summary: "Everything a trainer can do, plus scheduling, floor plans, inventory, time approval, clients, invoices, revenue and reports. Can add and manage staff and trainers." },
  OWNER: { label: "Owner", summary: "Full access, including payroll, pay rates, profit, and managing managers and owners." },
};

/** What each access level can do — shown on the Team page. */
export const ACCESS_MATRIX: { area: string; staff: boolean | string; trainer: boolean | string; manager: boolean | string; owner: boolean }[] = [
  { area: "Check in, own work orders, room map, issues, hours", staff: true, trainer: true, manager: true, owner: true },
  { area: "Ask for open shifts", staff: "in scope", trainer: "in scope", manager: true, owner: true },
  { area: "Locations and their SOPs", staff: "while scheduled", trainer: "in scope", manager: "in scope", owner: true },
  { area: "Site access notes (key box, alarm)", staff: "day of work order", trainer: "day of work order", manager: "in scope", owner: true },
  { area: "See everyone's schedule and room maps", staff: false, trainer: "in scope", manager: "in scope", owner: true },
  { area: "Write and edit SOPs", staff: false, trainer: "in scope", manager: "in scope", owner: true },
  { area: "Sign people off (training)", staff: false, trainer: "in scope", manager: "in scope", owner: true },
  { area: "Schedule and assign work orders", staff: false, trainer: false, manager: "in scope", owner: true },
  { area: "Floor plans, room tasks, inventory", staff: false, trainer: false, manager: true, owner: true },
  { area: "Approve and edit time", staff: false, trainer: false, manager: "in scope", owner: true },
  { area: "Clients, prices, invoices, revenue, reports", staff: false, trainer: false, manager: "in scope", owner: true },
  { area: "Add and manage team members", staff: false, trainer: false, manager: "staff, trainers", owner: true },
  { area: "Pay rates, payroll, labour cost and profit", staff: false, trainer: false, manager: false, owner: true },
];
