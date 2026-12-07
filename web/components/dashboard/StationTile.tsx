"use client";

import { ChevronRightIcon } from "@/components/icons";
import { useClubSettings } from "@/components/session/ClubSettingsProvider";
import StatusBadge from "@/components/stations/StatusBadge";
import { cx, ProgressBar } from "@/components/ui/ui";
import { stationStatusLabel, stationStatusMeta } from "@/lib/selectors/stations";
import type { StationView } from "@/lib/types/schema";

/**
 * "Details ›" at the foot of a station card, so the card reads as something to press. The arrow
 * slides on hover. Shared with the Stations page cards.
 */
export function OpenHint({ label = "Details" }: { label?: string }) {
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-full bg-accent-light px-2.5 py-1 font-sans text-sm font-semibold text-accent-mid transition-colors group-hover:bg-accent group-hover:text-white">
      {label}
      <ChevronRightIcon size={15} className="transition-transform group-hover:translate-x-0.5" />
    </span>
  );
}

/** Collection mode: a blue ring around the card, matching the Emptying banner. */
export const EMPTYING_RING = "0 0 0 2px #7E98B0";

/** Compact station card for the Dashboard. Opens the station pop-up. */
export default function StationTile({
  station,
  onOpen,
}: {
  station: StationView;
  onOpen: () => void;
}) {
  const { weight } = useClubSettings();
  const meta = stationStatusMeta[station.status];
  const inactive = station.status === "maintenance" || station.status === "offline";
  const percent = Math.round(Math.min(station.fillPercent, 100));

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${station.name}, ${stationStatusLabel(station)}. Open details`}
      className={cx(
        "group flex cursor-pointer flex-col rounded-2xl p-5 text-left shadow-card transition-all hover:-translate-y-0.5 hover:shadow-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        inactive ? "bg-[#EFEFE9]" : "bg-white",
      )}
      style={station.status === "emptying" ? { boxShadow: EMPTYING_RING } : undefined}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-sans text-base font-semibold">{station.name}</span>
        <StatusBadge status={station.status} label={stationStatusLabel(station)} />
      </div>
      <span className="mt-1 text-sm text-muted">{station.location}</span>
      <div className={cx("mt-4 mb-3", inactive && "opacity-60")}>
        <span className="font-sans text-2xl font-semibold">{weight(station.currentLbs, false, true)}</span>
        <span className="ml-1.5 text-sm text-muted">/ {weight(station.capacityLbs)}</span>
      </div>
      <div className={cx(inactive && "opacity-60")}>
        <ProgressBar percent={percent} color={meta.bar} height={10} filling />
      </div>
      {/* The pill drops under the text when the card is narrow, instead of squeezing it. */}
      <div className="mt-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <p className="text-sm text-muted">
          {percent}% full · Last reading {station.lastUpdated}
        </p>
        <OpenHint />
      </div>
    </button>
  );
}
