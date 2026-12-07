import type { LiveDay } from "@/lib/live/day";
import type { ApiAlert } from "@/lib/live/types";
import type { ClubAlert } from "@/lib/types/schema";

export interface ResolvedAlert {
  key: string;
  /** ISO timestamp it was resolved */
  resolvedAt: string;
  /** "3/10, 4:20 PM" */
  when: string;
  label: string;
  kind: ClubAlert["kind"];
  bucketLabel: string;
  resolvedBy: string;
  /** How it was resolved; empty when it cleared by itself */
  note: string;
}

/** The worker's alert types, as the Alerts page names them. */
export const alertTypeMeta: Record<string, { kind: ClubAlert["kind"]; label: string }> = {
  station_offline: { kind: "offline", label: "No signal" },
  bucket_full: { kind: "full", label: "Full" },
  bucket_tipped: { kind: "tipped", label: "Knocked over" },
  sensor_missing: { kind: "sensor", label: "Sensor fault" },
  out_of_range: { kind: "sensor", label: "Sensor fault" },
};

/** "3/10, 4:20 PM" in the club's time zone */
export function alertStamp(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "#02" for the alert's bucket, or "All" */
export function alertBucketLabel(day: LiveDay, alert: ApiAlert): string {
  const bucket = day.buckets.find(
    (item) => item.bucketId === alert.bucket_id || (alert.node_id !== null && item.nodeId === alert.node_id),
  );
  return bucket ? bucket.name.replace("Bucket ", "") : "All";
}

/**
 * Alerts the worker marked resolved in the last `days` days: by whoever resolved them in the app,
 * by a collection that emptied the bucket, or automatically when the sensor came back ("Auto").
 */
export function getResolvedHistory(
  day: LiveDay,
  /** How each was resolved, by alert id: front-end demo storage until the worker keeps it */
  notes: { alertId: number; note: string }[] = [],
  days = 7,
): ResolvedAlert[] {
  const cutoff = Date.now() - days * 86_400_000;
  return day.alerts
    .filter((alert) => alert.is_resolved && alert.resolved_at && new Date(alert.resolved_at).getTime() >= cutoff)
    .sort((a, b) => (b.resolved_at ?? "").localeCompare(a.resolved_at ?? ""))
    .map((alert) => {
      const meta = alertTypeMeta[alert.alert_type] ?? { kind: "sensor" as const, label: alert.alert_type };
      return {
        key: `api-${alert.id}`,
        resolvedAt: alert.resolved_at!,
        when: alertStamp(alert.resolved_at!),
        label: meta.label,
        kind: meta.kind,
        bucketLabel: alertBucketLabel(day, alert),
        resolvedBy: alert.resolved_by ?? "Auto",
        note: notes.find((item) => item.alertId === alert.id)?.note ?? (alert.resolved_by ? "" : "Cleared by itself"),
      };
    });
}

/** Clearer words than the history tables' "Due" for the two kinds that share it. */
const LIVE_LABELS: Partial<Record<ClubAlert["kind"], string>> = {
  due: "Nearly full",
  sapAge: "Sap waiting too long",
};

/** A bucket's most recent alert, for its pop-up and map pin. */
export interface LatestAlert {
  /** The live alert's key, so a list of the others can leave this one out */
  key: string;
  kind: ClubAlert["kind"];
  /** "Knocked over" */
  label: string;
  /** What happened, in the worker's or the app's words */
  message: string;
  /** "11/14, 3:00 PM" when raised, or "" for one the app judged just now */
  when: string;
  active: boolean;
  /** "Resolved 11/14, 4:10 PM by Alex Rivera", or "" */
  resolvedLine: string;
}

/**
 * The newest alert on a bucket: one active right now if it has any (the app's own judgment, then
 * the worker's), otherwise the latest the worker raised in the last week, resolved or not.
 */
export function latestBucketAlert(
  day: LiveDay,
  bucket: { bucketId: number; nodeId: number; alerts: ClubAlert[] },
): LatestAlert | null {
  const rows = day.alerts
    .filter(
      (alert) => alert.bucket_id === bucket.bucketId || (alert.node_id !== null && alert.node_id === bucket.nodeId),
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  // The most urgent one: critical first, then ones the worker raised (an event, like a spill).
  const live = [...bucket.alerts].sort(
    (a, b) =>
      Number(b.severity === "critical") - Number(a.severity === "critical") || Number(!!b.alertId) - Number(!!a.alertId),
  )[0];
  if (live) {
    const row = live.alertId ? rows.find((alert) => alert.id === live.alertId) : undefined;
    return {
      key: live.key,
      kind: live.kind,
      label: LIVE_LABELS[live.kind] ?? live.label,
      message: live.title,
      when: row ? alertStamp(row.created_at) : "",
      active: true,
      resolvedLine: "",
    };
  }
  const row = rows[0];
  if (!row) return null;
  const meta = alertTypeMeta[row.alert_type] ?? { kind: "sensor" as const, label: row.alert_type };
  return {
    key: `api-${row.id}`,
    kind: meta.kind,
    label: meta.label,
    message: row.message,
    when: alertStamp(row.created_at),
    active: !row.is_resolved,
    resolvedLine: row.is_resolved
      ? `Resolved${row.resolved_at ? ` ${alertStamp(row.resolved_at)}` : ""} by ${row.resolved_by ?? "itself"}`
      : "",
  };
}
