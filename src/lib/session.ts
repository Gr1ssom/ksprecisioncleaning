export type Role = "STAFF" | "TRAINER" | "MANAGER" | "OWNER";
export const ROLE_RANK: Record<Role, number> = { STAFF: 1, TRAINER: 2, MANAGER: 3, OWNER: 4 };
export const atLeast = (role: Role, min: Role) => ROLE_RANK[role] >= ROLE_RANK[min];
/** Managers and owners run the business side: scheduling, clients, money, team. */
export const isLead = (role: Role) => atLeast(role, "MANAGER");
/** Staff and trainers work in the field: their own jobs, hours and check-ins. */
export const isField = (role: Role) => !isLead(role);
