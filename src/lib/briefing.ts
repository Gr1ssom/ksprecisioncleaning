import "server-only";
import { admin, must } from "./supabase/server";
import { layoutsWithTasks, type PlanLayout } from "./rooms";
import { sopApplies } from "./sops";
import { appliesTo, normalizeTasks } from "./tasks";
import { newTaskLabels, unreadSops } from "./briefingRules";
import type { JobBriefing, Room, RoomTypeTask, Sop, SopAck, TaskAck } from "./types";

type JobRef = { id: string; locationId: string; serviceTypeId: string | null };
export type Briefing = {
  /** Acknowledged at the start of this job (when), or null. */
  ackedAt: string | null;
  /** SOPs for this site (location, client or company) that are new or changed for this person. */
  newSops: Sop[];
  /** roomId → task labels this person hasn't acknowledged for that room. */
  newTasks: Record<string, string[]>;
  /** roomId → when this person last acknowledged tasks there on this job. */
  roomAckedAt: Record<string, string>;
};

/** What is new for this person on this job: SOPs and, room by room, tasks. */
export async function jobBriefing(job: JobRef, clientId: string | null, userId: string, layouts?: PlanLayout[]): Promise<Briefing> {
  const sb = admin();
  const plans = layouts ?? (await layoutsWithTasks(job.locationId, job.serviceTypeId));
  const rooms = plans.flatMap((l) => l.rooms);
  const [sr, ar, tr, br] = await Promise.all([
    sb.from("Sop").select("*").order("title"),
    sb.from("SopAck").select("sopId, version").eq("userId", userId),
    rooms.length ? sb.from("TaskAck").select("roomId, label, assignmentId, ackedAt").eq("userId", userId).in("roomId", rooms.map((r) => r.id)) : null,
    sb.from("JobBriefing").select("ackedAt").match({ assignmentId: job.id, userId }).maybeSingle(),
  ]);
  const sops = (must(sr, "SOPs") as Sop[]).filter((s) => sopApplies(s, { id: job.locationId, clientId }));
  const acks = tr ? (must(tr, "task acknowledgements") as Pick<TaskAck, "roomId" | "label" | "assignmentId" | "ackedAt">[]) : [];
  const newTasks: Record<string, string[]> = {}, roomAckedAt: Record<string, string> = {};
  for (const r of rooms) {
    const fresh = newTaskLabels(r.tasks.map((t) => t.label), acks.filter((a) => a.roomId === r.id).map((a) => a.label));
    if (fresh.length) newTasks[r.id] = fresh;
  }
  for (const a of acks) if (a.assignmentId === job.id && (!roomAckedAt[a.roomId] || a.ackedAt > roomAckedAt[a.roomId])) roomAckedAt[a.roomId] = a.ackedAt;
  return {
    ackedAt: (must(br, "briefing") as Pick<JobBriefing, "ackedAt"> | null)?.ackedAt ?? null,
    newSops: unreadSops(sops, must(ar, "SOP acknowledgements") as Pick<SopAck, "sopId" | "version">[]),
    newTasks, roomAckedAt,
  };
}

/** The task labels a room shows on this job (common tasks for its type + its own), without loading the whole plan. */
export async function roomTaskLabels(roomId: string, serviceTypeId: string | null): Promise<string[]> {
  const sb = admin();
  const room = must(await sb.from("Room").select("type, customTasks").eq("id", roomId).single(), "room") as Pick<Room, "type" | "customTasks">;
  const common = must(await sb.from("RoomTypeTask").select("label, serviceTypeIds").eq("roomType", room.type), "room tasks") as Pick<RoomTypeTask, "label" | "serviceTypeIds">[];
  return [...common.filter((c) => appliesTo(c, serviceTypeId)).map((c) => c.label), ...normalizeTasks(room.customTasks).filter((t) => appliesTo(t, serviceTypeId)).map((t) => t.label)];
}

/** Task labels in this room the person still has to acknowledge. */
export async function unackedRoomTasks(roomId: string, serviceTypeId: string | null, userId: string): Promise<string[]> {
  const [labels, acked] = await Promise.all([
    roomTaskLabels(roomId, serviceTypeId),
    admin().from("TaskAck").select("label").match({ userId, roomId }).then((r) => (must(r, "task acknowledgements") as { label: string }[]).map((a) => a.label)),
  ]);
  return newTaskLabels(labels, acked);
}
