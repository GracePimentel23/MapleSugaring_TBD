/**
 * The club's work schedule: jobs at the trees, the evaporator and the shed
 * that members sign up for. Each task sits on one day in one time slot.
 */

export type TaskType =
  | "collect"
  | "battery"
  | "sensor"
  | "evaporator"
  | "cleaning"
  | "weather"
  | "bottling"
  | "tapping"
  | "other";

export const taskTypes: { id: TaskType; label: string; hint: string; needsBucket: boolean }[] = [
  { id: "collect", label: "Collect sap", hint: "Empty a bucket into the storage tank.", needsBucket: true },
  { id: "battery", label: "Replace battery", hint: "Swap the sensor battery.", needsBucket: true },
  { id: "sensor", label: "Check sensor", hint: "Reseat, clean or replace a sensor that is acting up.", needsBucket: true },
  { id: "evaporator", label: "Evaporator shift", hint: "Feed the fire and watch the boil.", needsBucket: false },
  { id: "cleaning", label: "Clean equipment", hint: "Wash buckets, lids, tanks or filters.", needsBucket: false },
  { id: "weather", label: "Storm prep / check", hint: "Bring buckets in before a storm, or check them after.", needsBucket: false },
  { id: "bottling", label: "Filter and bottle", hint: "Filter finished syrup, grade it, record Brix.", needsBucket: false },
  { id: "tapping", label: "Tap or pull taps", hint: "Start or end of the season at the trees.", needsBucket: false },
  { id: "other", label: "Other", hint: "Anything else the club needs.", needsBucket: false },
];

export const taskTypeLabel = Object.fromEntries(taskTypes.map((type) => [type.id, type.label])) as Record<
  TaskType,
  string
>;

export type TimeSlot = "morning" | "midday" | "afternoon" | "evening";

export const timeSlots: { id: TimeSlot; label: string; time: string }[] = [
  { id: "morning", label: "Morning", time: "7:30–9:00 AM" },
  { id: "midday", label: "Midday", time: "11:30 AM–1:00 PM" },
  { id: "afternoon", label: "After school", time: "3:00–5:00 PM" },
  { id: "evening", label: "Evening", time: "6:00–8:00 PM" },
];

export const timeSlotLabel = Object.fromEntries(
  timeSlots.map((slot) => [slot.id, `${slot.label}, ${slot.time}`]),
) as Record<TimeSlot, string>;

export interface ScheduleTask {
  id: string;
  type: TaskType;
  title: string;
  /** null for jobs that are not at one tree */
  bucketId: number | null;
  dayIndex: number;
  slot: TimeSlot;
  /** How many people the job needs */
  spots: number;
  assigneeIds: number[];
  notes?: string;
  /** The alert or batch suggestion this task was made from, if any */
  suggestionKey?: string;
  createdBy: string;
  /** Set when someone marks it done */
  doneBy?: string;
  doneAt?: string;
  /** Counts as done once its day has passed (kept for tasks saved by older versions) */
  seededDone?: boolean;
}

export type TaskStatus = "open" | "partial" | "filled" | "done" | "missed";

export function taskStatus(task: ScheduleTask, dayIndex: number): TaskStatus {
  if (task.doneBy || (task.seededDone && dayIndex > task.dayIndex)) return "done";
  if (dayIndex > task.dayIndex) return "missed";
  if (task.assigneeIds.length === 0) return "open";
  return task.assigneeIds.length >= task.spots ? "filled" : "partial";
}
