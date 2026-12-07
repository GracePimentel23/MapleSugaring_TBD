export type DataSectionId = "overview" | "collections" | "storage" | "analysis";

/**
 * `gate` is the component id in worker/src/rbac.config.js that decides who sees the section.
 * Storage reuses the worker's batches permission, so the backend needs no new key.
 */
export const dataSections: { id: DataSectionId; label: string; href: string; gate: string }[] = [
  { id: "overview", label: "Overview", href: "/data/overview", gate: "data.overview" },
  { id: "collections", label: "Collections", href: "/data/collections", gate: "data.collections" },
  { id: "storage", label: "Storage", href: "/data/storage", gate: "data.batches" },
  { id: "analysis", label: "Analysis", href: "/data/analysis", gate: "data.analysis" },
];

export function isDataSection(value: string): value is DataSectionId {
  return dataSections.some((section) => section.id === value);
}
