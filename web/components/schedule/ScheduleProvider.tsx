"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLive } from "@/components/live/LiveProvider";
import { useSession } from "@/components/session/SessionProvider";
import { useAlerts } from "@/components/stations/StationStateProvider";
import {
  taskStatus,
  type ScheduleTask,
  type TaskType,
  type TimeSlot,
} from "@/lib/data/schedule";
import { tableStamp } from "@/lib/time";

/** A task as saved: by date, since day positions move as the calendar window moves with today. */
type SavedTask = Omit<ScheduleTask, "dayIndex"> & { date: string };

const STORAGE_KEY = "tbd.schedule";

interface ScheduleValue {
  tasks: ScheduleTask[];
  addTask: (task: Omit<ScheduleTask, "id" | "createdBy">) => void;
  /** Sign the current user up */
  claim: (taskId: string) => void;
  /** Take someone off a task (yourself, or anyone if you manage the schedule) */
  unassign: (taskId: string, memberId: number) => void;
  /** Replace the people on a task (managers) */
  assign: (taskId: string, memberIds: number[]) => void;
  complete: (taskId: string) => void;
  reopen: (taskId: string) => void;
  removeTask: (taskId: string) => void;
}

const ScheduleContext = createContext<ScheduleValue | null>(null);

/**
 * The work schedule. The API has no schedule yet, so tasks are kept in this browser (localStorage):
 * they survive a reload but other people do not see them. Days are the calendar window around today
 * (the same days as the weather window), so dayIndex 14 is today.
 */
export default function ScheduleProvider({ children }: { children: ReactNode }) {
  const { day, weather } = useLive();
  const { user } = useSession();
  const [saved, setSaved] = useState<SavedTask[]>([]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
      if (stored) setSaved(JSON.parse(stored) as SavedTask[]);
    } catch {
      // storage blocked: start empty
    }
  }, []);

  const change = useCallback((update: (current: SavedTask[]) => SavedTask[]) => {
    setSaved((current) => {
      const next = update(current);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // kept for this visit only
      }
      return next;
    });
  }, []);

  const dates = useMemo(() => weather.map((item) => item.date), [weather]);
  // Only tasks inside the window show; older and later ones stay saved.
  const tasks = useMemo<ScheduleTask[]>(
    () =>
      saved.flatMap(({ date, ...task }) => {
        const dayIndex = dates.indexOf(date);
        return dayIndex < 0 ? [] : [{ ...task, dayIndex }];
      }),
    [saved, dates],
  );

  const update = useCallback(
    (taskId: string, edit: (task: SavedTask) => SavedTask) =>
      change((current) => current.map((task) => (task.id === taskId ? edit(task) : task))),
    [change],
  );

  const addTask = useCallback<ScheduleValue["addTask"]>(
    ({ dayIndex, ...task }) => {
      const date = dates[dayIndex] ?? day.date;
      change((current) => [...current, { ...task, date, id: `t${Date.now()}`, createdBy: user.name }]);
    },
    [change, dates, day.date, user.name],
  );

  const claim = useCallback(
    (taskId: string) =>
      update(taskId, (task) =>
        task.assigneeIds.includes(user.id) ? task : { ...task, assigneeIds: [...task.assigneeIds, user.id] },
      ),
    [update, user.id],
  );

  const unassign = useCallback(
    (taskId: string, memberId: number) =>
      update(taskId, (task) => ({ ...task, assigneeIds: task.assigneeIds.filter((id) => id !== memberId) })),
    [update],
  );

  const assign = useCallback(
    (taskId: string, memberIds: number[]) => update(taskId, (task) => ({ ...task, assigneeIds: memberIds })),
    [update],
  );

  const complete = useCallback(
    (taskId: string) => update(taskId, (task) => ({ ...task, doneBy: user.name, doneAt: tableStamp(day.date) })),
    [update, user.name, day.date],
  );

  const reopen = useCallback(
    (taskId: string) => update(taskId, (task) => ({ ...task, doneBy: undefined, doneAt: undefined, seededDone: false })),
    [update],
  );

  const removeTask = useCallback(
    (taskId: string) => change((current) => current.filter((task) => task.id !== taskId)),
    [change],
  );

  const value = useMemo<ScheduleValue>(
    () => ({ tasks, addTask, claim, unassign, assign, complete, reopen, removeTask }),
    [tasks, addTask, claim, unassign, assign, complete, reopen, removeTask],
  );

  return <ScheduleContext.Provider value={value}>{children}</ScheduleContext.Provider>;
}

export function useSchedule(): ScheduleValue {
  const context = useContext(ScheduleContext);
  if (!context) throw new Error("useSchedule must be used inside ScheduleProvider");
  return context;
}

export interface TaskSuggestion {
  key: string;
  type: TaskType;
  title: string;
  bucketId: number | null;
  reason: string;
  slot: TimeSlot;
  spots: number;
  /** For evaporator jobs, so a seeded shift for the same batch counts */
  batchNumber?: string;
}

/**
 * Jobs today's alerts and batches call for that nobody has scheduled yet.
 * Members can take one on the spot; managers can post it for sign-up.
 */
export function useTaskSuggestions(): TaskSuggestion[] {
  const { day, dayIndex } = useLive();
  const { active, acknowledged } = useAlerts();
  const { tasks } = useSchedule();

  return useMemo(() => {
    const suggestions: TaskSuggestion[] = [];

    for (const alert of [...active, ...acknowledged]) {
      if (alert.kind === "due" || alert.kind === "full" || alert.kind === "sapAge") {
        suggestions.push({
          key: `collect-${alert.bucketId}`,
          type: "collect",
          title: `Collect Bucket ${alert.bucketLabel}`,
          bucketId: alert.bucketId,
          reason: alert.title,
          slot: alert.kind === "full" ? "morning" : "afternoon",
          spots: 1,
        });
      } else if (alert.kind === "battery") {
        suggestions.push({
          key: `battery-${alert.bucketId}`,
          type: "battery",
          title: `Replace Bucket ${alert.bucketLabel} battery`,
          bucketId: alert.bucketId,
          reason: alert.title,
          slot: "afternoon",
          spots: 1,
        });
      } else if (alert.kind === "offline") {
        suggestions.push({
          key: `sensor-${alert.bucketId}`,
          type: "sensor",
          title: `Check Bucket ${alert.bucketLabel} sensor`,
          bucketId: alert.bucketId,
          reason: alert.title,
          slot: "afternoon",
          spots: 1,
        });
      } else if (alert.kind === "weather") {
        suggestions.push({
          key: "weather",
          type: "weather",
          title: "Storm check at the grove",
          bucketId: null,
          reason: alert.title,
          slot: "afternoon",
          spots: 2,
        });
      }
    }

    for (const batch of day.batches) {
      if (batch.status === "processing") {
        suggestions.push({
          key: `evaporator-${batch.batchNumber}`,
          type: "evaporator",
          title: `Evaporator shift: ${batch.batchNumber}`,
          bucketId: null,
          reason: `${batch.batchNumber} is on the evaporator`,
          batchNumber: batch.batchNumber,
          slot: "afternoon",
          spots: 2,
        });
      } else if (batch.status === "waiting") {
        suggestions.push({
          key: `evaporator-${batch.batchNumber}`,
          type: "evaporator",
          title: `Start boiling ${batch.batchNumber}`,
          bucketId: null,
          reason: `${batch.batchNumber} is waiting in storage`,
          batchNumber: batch.batchNumber,
          slot: "afternoon",
          spots: 2,
        });
      }
    }

    // Skip anything already on today's or a later schedule.
    const planned = tasks.filter(
      (task) => task.dayIndex >= dayIndex && taskStatus(task, dayIndex) !== "done",
    );
    const covered = (suggestion: TaskSuggestion) =>
      planned.some(
        (task) =>
          task.suggestionKey === suggestion.key ||
          (suggestion.bucketId !== null &&
            task.type === suggestion.type &&
            task.bucketId === suggestion.bucketId) ||
          (suggestion.batchNumber !== undefined &&
            task.type === "evaporator" &&
            task.title.includes(suggestion.batchNumber)),
      );
    return suggestions.filter(
      (suggestion, index, all) =>
        all.findIndex((item) => item.key === suggestion.key) === index && !covered(suggestion),
    );
  }, [active, acknowledged, day.batches, tasks, dayIndex]);
}
