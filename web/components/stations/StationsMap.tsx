"use client";

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { GROVE_CENTER } from "@/lib/live/place";
import { LockIcon, NorthIcon } from "@/components/icons";
import { useLive } from "@/components/live/LiveProvider";
import { cx } from "@/components/ui/ui";
import { latestBucketAlert, type LatestAlert } from "@/lib/selectors/alerts";
import { stationStatusMeta } from "@/lib/selectors/stations";
import type { StationView } from "@/lib/types/schema";
import { formatLbsNumber } from "@/lib/units";

/**
 * A draggable, zoomable map of the grove built straight from OpenStreetMap
 * tiles, so it needs no mapping library. Only the tiles in view are drawn and
 * new ones load as the map is dragged.
 */

const TILE_SIZE = 256;
/** About 0.44 m per pixel at RIT's latitude: the grove spans a couple hundred px. */
const DEFAULT_ZOOM = 18;
const MIN_ZOOM = 15;
/** OpenStreetMap's standard tiles stop at 19. */
const MAX_ZOOM = 19;
/** How far from the grove the map can be dragged, in pixels at the default zoom. */
const PAN_LIMIT = 1500;
/** Pointer travel below this still counts as a click, not a drag. */
const DRAG_THRESHOLD = 4;
/** Used for the first render, before the container has been measured. */
const FALLBACK_SIZE = { width: 1200, height: 400 };

interface Point {
  x: number;
  y: number;
}

/** Web Mercator lat/lon -> global pixel position at `zoom`. */
function project(lat: number, lon: number, zoom: number): Point {
  const scale = TILE_SIZE * 2 ** zoom;
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

/** Global pixel position at `zoom` -> lat/lon, the inverse of project(). */
function unproject(point: Point, zoom: number): { lat: number; lon: number } {
  const scale = TILE_SIZE * 2 ** zoom;
  const lon = (point.x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * point.y) / scale;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Buckets closer than this (meters) count as the same cluster. */
const CLUSTER_METERS = 60;
/** At or past this fill the map centers on the fullest bucket instead of the cluster. */
const NEEDS_EMPTYING_PERCENT = 80;

type Focus = "fullest" | "cluster";

function metersBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = (a.lat - b.lat) * 111_320;
  const dLon = (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
}

/** The bucket with the most sap in it, by how full it is. */
function fullestOf(stations: StationView[]): StationView | null {
  return stations.reduce<StationView | null>(
    (best, station) => (!best || station.fillPercent > best.fillPercent ? station : best),
    null,
  );
}

/** Where most buckets are: the biggest group of buckets near each other. */
function clusterOf(stations: StationView[]): StationView[] {
  let best: StationView[] = [];
  for (const station of stations) {
    const near = stations.filter((other) => metersBetween(station, other) <= CLUSTER_METERS);
    if (near.length > best.length) best = near;
  }
  return best;
}

/** The middle of `stations` and the closest zoom (up to the default) that shows them all. */
function fitView(stations: StationView[], size: { width: number; height: number }): { lat: number; lon: number; zoom: number } {
  if (stations.length === 0) return { ...GROVE_CENTER, zoom: DEFAULT_ZOOM };
  const lat = stations.reduce((sum, station) => sum + station.lat, 0) / stations.length;
  const lon = stations.reduce((sum, station) => sum + station.lon, 0) / stations.length;
  let zoom = DEFAULT_ZOOM;
  // Zoom out until every pin sits inside the view with room for the pin and its label.
  while (zoom > MIN_ZOOM) {
    const points = stations.map((station) => project(station.lat, station.lon, zoom));
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    if (Math.max(...xs) - Math.min(...xs) < size.width - 120 && Math.max(...ys) - Math.min(...ys) < size.height - 120) break;
    zoom -= 1;
  }
  return { lat, lon, zoom };
}

/** Which view to open on: the fullest bucket if one needs emptying, otherwise where most buckets are. */
function defaultFocus(stations: StationView[]): Focus {
  const fullest = fullestOf(stations);
  return fullest && fullest.fillPercent >= NEEDS_EMPTYING_PERCENT ? "fullest" : "cluster";
}

function viewFor(focus: Focus, stations: StationView[], size: { width: number; height: number }) {
  if (focus === "fullest") {
    const fullest = fullestOf(stations);
    if (fullest) return { lat: fullest.lat, lon: fullest.lon, zoom: DEFAULT_ZOOM };
  }
  return fitView(clusterOf(stations), size);
}

function StationMarker({
  station,
  position,
  highlighted,
  showLocation,
  latest,
  onSelect,
  onMoveEnd,
}: {
  station: StationView;
  position: Point;
  highlighted: boolean;
  /** Label the area once, under the first pin in it */
  showLocation: boolean;
  /** Its most recent alert, for the hover card */
  latest: LatestAlert | null;
  onSelect: () => void;
  /** Set for people who may move stations: the pin can be dragged, and this gets how far it went. */
  onMoveEnd?: (offset: Point) => void;
}) {
  const meta = stationStatusMeta[station.status];
  // Dragging the pin (Managers and up): how far it has moved, and whether the press became a drag.
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const press = useRef<{ pointerId: number; start: Point; moved: boolean } | null>(null);
  const justMoved = useRef(false);

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!onMoveEnd || event.button !== 0) return;
    press.current = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.start.x;
    const dy = event.clientY - current.start.y;
    if (!current.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    current.moved = true;
    setOffset({ x: dx, y: dy });
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = press.current;
    if (!current || current.pointerId !== event.pointerId) return;
    press.current = null;
    if (current.moved && onMoveEnd) {
      justMoved.current = true;
      onMoveEnd({ x: event.clientX - current.start.x, y: event.clientY - current.start.y });
    }
    setOffset({ x: 0, y: 0 });
  }

  return (
    <button
      type="button"
      onClick={() => {
        // A drag ends with a click too; that one only moves the pin.
        if (justMoved.current) {
          justMoved.current = false;
          return;
        }
        onSelect();
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        press.current = null;
        setOffset({ x: 0, y: 0 });
      }}
      className={`group absolute -translate-x-1/2 -translate-y-1/2 ${offset.x || offset.y ? "z-30 cursor-grabbing" : "z-10"} ${onMoveEnd ? "touch-none" : ""}`}
      style={{ left: position.x + offset.x, top: position.y + offset.y }}
      aria-label={`${station.name}, ${meta.label}. Open station${onMoveEnd ? "; drag to move it on the map" : ""}`}
    >
      {/* Hover card */}
      <span
        className="pointer-events-none absolute bottom-full left-1/2 mb-2 hidden -translate-x-1/2 rounded-lg px-2.5 py-1.5 text-left text-xs whitespace-nowrap text-white shadow-lg group-hover:block group-focus-visible:block"
        style={{ background: "var(--color-text)" }}
      >
        <span className="block font-semibold">{station.name}</span>
        <span className="block text-[12px] opacity-80">
          {meta.label} · {formatLbsNumber(station.currentLbs)} /{" "}
          {formatLbsNumber(station.capacityLbs)} lbs
        </span>
        {latest ? (
          <span className={cx("mt-1 block border-t border-white/20 pt-1 text-[12px]", latest.active ? "text-[#FFD7A8]" : "opacity-80")}>
            {latest.active ? "Alert: " : "Last alert: "}
            {latest.label}
            {latest.when ? ` · ${latest.when}` : ""}
          </span>
        ) : null}
      </span>

      {/* Ring pin: the ring color is the station's status */}
      <span
        className="flex h-10 w-10 items-center justify-center rounded-full bg-white font-sans text-sm font-bold shadow-md transition-transform group-hover:scale-110"
        style={{
          border: `4px solid ${meta.bar}`,
          color: "var(--color-text)",
          boxShadow: highlighted ? "0 0 0 4px rgba(223,168,0,0.45)" : undefined,
        }}
      >
        {station.shortName.replace("#", "")}
      </span>

      {/* Location under the pin */}
      {showLocation ? (
      <span className="absolute top-full left-1/2 mt-1 -translate-x-1/2 rounded-full bg-white/85 px-1.5 text-[12px] whitespace-nowrap text-text shadow-sm">
        {station.location}
      </span>
      ) : null}
    </button>
  );
}

/** The device's own location: a blue dot inside a circle as wide as its accuracy. */
function YouAreHere({ you, zoom, origin }: { you: MapSpot & { accuracy: number }; zoom: number; origin: Point }) {
  const point = project(you.lat, you.lon, zoom);
  // Metres per pixel at this latitude and zoom, for the accuracy circle.
  const metresPerPixel = (156_543.03 * Math.cos((you.lat * Math.PI) / 180)) / 2 ** zoom;
  const radius = Math.min(Math.max(you.accuracy / metresPerPixel, 10), 600);
  return (
    <span
      className="pointer-events-none absolute"
      style={{ left: Math.round((point.x - origin.x) * 10) / 10, top: Math.round((point.y - origin.y) * 10) / 10 }}
    >
      <span
        className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#2E6FD8]/40 bg-[#2E6FD8]/15"
        style={{ width: radius * 2, height: radius * 2 }}
      />
      <span className="absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#2E6FD8] shadow" />
    </span>
  );
}

function MapButton({
  label,
  onClick,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-8 w-8 items-center justify-center bg-white text-text transition-colors hover:bg-bg disabled:cursor-not-allowed disabled:text-muted/50"
    >
      {children}
    </button>
  );
}

export interface MapSpot {
  lat: number;
  lon: number;
}

export default function StationsMap({
  stations,
  highlightedId,
  onSelect,
  onMove,
  moveMode,
  onPlace,
  focus,
  you,
  heightClass = "h-[360px] md:h-[440px]",
}: {
  stations: StationView[];
  highlightedId: number | null;
  onSelect: (bucketId: number) => void;
  /** Given to people who may move stations: a pin dropped somewhere new reports its spot. */
  onMove?: (bucketId: number, spot: MapSpot) => void;
  /**
   * "toggle" (the default with onMove): pins stay put until Move Pins is pressed, so nobody moves
   * one by accident. "always": the one pin on a picker map can be dragged right away.
   */
  moveMode?: "toggle" | "always";
  /** A tap on the map itself (not a pin) puts the pin there: the station form's picker. */
  onPlace?: (spot: MapSpot) => void;
  /** Center the view here instead of the grove, and follow it when it changes. */
  focus?: MapSpot | null;
  /** The device's own location, drawn as a blue dot with its accuracy circle. */
  you?: (MapSpot & { accuracy: number }) | null;
  heightClass?: string;
}) {
  const [unlocked, setUnlocked] = useState(false);
  const canMove = Boolean(onMove) && (moveMode === "always" || unlocked);
  // Where a pin was just dropped, shown until the saved spot comes back from the API.
  const [dropped, setDropped] = useState<Record<number, { lat: number; lon: number }>>({});
  const { day } = useLive();
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(FALLBACK_SIZE);
  // Opens on the fullest bucket when one needs emptying, otherwise on where most buckets are. The
  // spot is kept until someone picks the other view or re-centers, so live updates never jump it.
  // A `focus` spot (the station form's picker) wins over both.
  const [centerMode, setCenterMode] = useState<Focus>(() => defaultFocus(stations));
  const [autoCenter, setAutoCenter] = useState(() => viewFor(centerMode, stations, FALLBACK_SIZE));
  const center = focus ? { lat: focus.lat, lon: focus.lon, zoom: DEFAULT_ZOOM } : autoCenter;
  const [zoom, setZoom] = useState(center.zoom);
  /** How far the view has been dragged from the grove, in pixels at the current zoom. */
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; start: Point; startPan: Point; moved: boolean } | null>(
    null,
  );

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Everything is positioned relative to the chosen centre (or `focus`), which keeps CSS
  // offsets small (global pixel coordinates at zoom 18+ are tens of millions).
  const origin = project(center.lat, center.lon, zoom);
  const view = { x: origin.x + pan.x, y: origin.y + pan.y };
  const limit = PAN_LIMIT * 2 ** (zoom - DEFAULT_ZOOM);

  // A new focus (a pin placed, your location found) brings the view back to it.
  const focusKey = focus ? `${focus.lat.toFixed(5)},${focus.lon.toFixed(5)}` : "";
  const [seenFocus, setSeenFocus] = useState(focusKey);
  if (seenFocus !== focusKey) {
    setSeenFocus(focusKey);
    setPan({ x: 0, y: 0 });
  }

  const firstTileX = Math.floor((view.x - size.width / 2) / TILE_SIZE);
  const lastTileX = Math.floor((view.x + size.width / 2) / TILE_SIZE);
  const firstTileY = Math.floor((view.y - size.height / 2) / TILE_SIZE);
  const lastTileY = Math.floor((view.y + size.height / 2) / TILE_SIZE);

  const tiles: { key: string; src: string; left: number; top: number }[] = [];
  for (let y = firstTileY; y <= lastTileY; y += 1) {
    for (let x = firstTileX; x <= lastTileX; x += 1) {
      tiles.push({
        key: `${zoom}-${x}-${y}`,
        src: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`,
        left: Math.round((x * TILE_SIZE - origin.x) * 10) / 10,
        top: Math.round((y * TILE_SIZE - origin.y) * 10) / 10,
      });
    }
  }

  function changeZoom(delta: number) {
    const next = clamp(zoom + delta, MIN_ZOOM, MAX_ZOOM);
    if (next === zoom) return;
    // Keep the same spot in the middle of the view.
    const factor = 2 ** (next - zoom);
    setPan((current) => ({ x: current.x * factor, y: current.y * factor }));
    setZoom(next);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    // Markers and controls handle their own clicks.
    if ((event.target as HTMLElement).closest("button, a")) return;
    drag.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      startPan: pan,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.start.x;
    const dy = event.clientY - current.start.y;
    if (!current.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!current.moved) {
      current.moved = true;
      setDragging(true);
    }
    setPan({
      x: clamp(current.startPan.x - dx, -limit, limit),
      y: clamp(current.startPan.y - dy, -limit, limit),
    });
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    // A tap (not a drag) on the picker map puts the pin where you tapped.
    if (!current.moved && onPlace && event.type === "pointerup") {
      const rect = event.currentTarget.getBoundingClientRect();
      onPlace(
        unproject(
          {
            x: view.x + event.clientX - rect.left - rect.width / 2,
            y: view.y + event.clientY - rect.top - rect.height / 2,
          },
          zoom,
        ),
      );
    }
  }

  const centred = pan.x === 0 && pan.y === 0 && zoom === center.zoom;
  const fullest = fullestOf(stations);

  /** Center on `next`, from the latest readings and the map's real size. */
  function centerOn(next: Focus) {
    const view = viewFor(next, stations, size);
    setCenterMode(next);
    setAutoCenter(view);
    setZoom(view.zoom);
    setPan({ x: 0, y: 0 });
  }

  function recenter() {
    if (focus) {
      setZoom(DEFAULT_ZOOM);
      setPan({ x: 0, y: 0 });
    } else centerOn(centerMode);
  }

  return (
    // overflow-clip, not hidden: a clipped box cannot be scrolled, so focusing a control near the
    // edge (or scrollIntoView) never shifts the map inside its frame.
    <div className="overflow-clip rounded-2xl">
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        // Focusing a pin (Tab, screen readers) can scroll this clipped box; panning is done with `pan`.
        onScroll={(event) => {
          event.currentTarget.scrollLeft = 0;
          event.currentTarget.scrollTop = 0;
        }}
        className={`relative ${heightClass} touch-none overflow-clip bg-[#E4EDDC] select-none`}
        style={{ cursor: dragging ? "grabbing" : onPlace ? "crosshair" : "grab" }}
      >
        {/* Moves with the drag; its origin is the grove centre. */}
        <div
          className="absolute top-0 left-0"
          style={{
            transform: `translate(${size.width / 2 - pan.x}px, ${size.height / 2 - pan.y}px)`,
          }}
        >
          {tiles.map((tile) => (
            // Plain <img>: these are third-party map tiles, not app assets for next/image.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={tile.key}
              src={tile.src}
              alt=""
              width={TILE_SIZE}
              height={TILE_SIZE}
              draggable={false}
              className="pointer-events-none absolute max-w-none"
              style={{ left: tile.left, top: tile.top }}
            />
          ))}

          {you ? <YouAreHere you={you} zoom={zoom} origin={origin} /> : null}

          {stations.map((station, index) => {
            // On the picker map the form holds the spot; on the Stations map a dropped pin waits for the save.
            const spot = (moveMode !== "always" ? dropped[station.bucketId] : undefined) ?? { lat: station.lat, lon: station.lon };
            const point = project(spot.lat, spot.lon, zoom);
            const firstInArea =
              stations.findIndex((item) => item.location === station.location) === index;
            return (
              <StationMarker
                key={station.bucketId}
                station={station}
                // Rounded so the server and the browser print the same pixels (no hydration mismatch).
                position={{ x: Math.round((point.x - origin.x) * 10) / 10, y: Math.round((point.y - origin.y) * 10) / 10 }}
                highlighted={highlightedId === station.bucketId}
                showLocation={firstInArea}
                latest={latestBucketAlert(day, station)}
                onSelect={() => onSelect(station.bucketId)}
                onMoveEnd={
                  onMove && canMove
                    ? (moved) => {
                        const next = unproject({ x: point.x + moved.x, y: point.y + moved.y }, zoom);
                        setDropped((current) => ({ ...current, [station.bucketId]: next }));
                        onMove(station.bucketId, next);
                      }
                    : undefined
                }
              />
            );
          })}
        </div>

        <div className="absolute top-3 right-3 z-20 flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border shadow-sm">
          <MapButton label="Zoom in" onClick={() => changeZoom(1)} disabled={zoom >= MAX_ZOOM}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </MapButton>
          <MapButton label="Zoom out" onClick={() => changeZoom(-1)} disabled={zoom <= MIN_ZOOM}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M2 7h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </MapButton>
          <MapButton label="Re-center" onClick={recenter} disabled={centred}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="2.5" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M7 1v2.5M7 10.5V13M1 7h2.5M10.5 7H13"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </MapButton>
        </div>

        <span className="pointer-events-none absolute top-3 left-3 z-20 flex items-center gap-0.5 rounded-md bg-white/85 px-1.5 py-0.5 text-xs font-medium text-muted">
          N <NorthIcon size={12} />
        </span>

        <div className="absolute bottom-3 left-3 z-20 flex flex-wrap items-end gap-2">
          {onMove && moveMode !== "always" ? (
            <button
              type="button"
              onClick={() => setUnlocked((current) => !current)}
              aria-pressed={unlocked}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-sans text-sm font-semibold shadow-sm transition-colors ${
                unlocked ? "border-accent bg-accent text-white" : "border-border bg-white text-text hover:bg-bg"
              }`}
            >
              <LockIcon size={15} />
              {unlocked ? "Done Moving" : "Move Pins"}
            </button>
          ) : null}
          {/* What the map is centered on, and the other choice. */}
          {stations.length > 1 && !focus ? (
            <div
              className="flex overflow-hidden rounded-lg border border-border bg-white text-xs font-semibold shadow-sm"
              role="radiogroup"
              aria-label="Center the map on"
            >
              {(
                [
                  ["fullest", fullest ? `Fullest · ${fullest.shortName} ${Math.round(fullest.fillPercent)}%` : "Fullest"],
                  ["cluster", "Most buckets"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={centerMode === value}
                  onClick={() => centerOn(value)}
                  className={cx(
                    "px-2.5 py-1.5 transition-colors",
                    centerMode === value ? "bg-accent text-white" : "text-muted hover:bg-bg hover:text-text",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {unlocked && moveMode !== "always" ? (
          <span className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-lg bg-white/90 px-3 py-1.5 text-sm text-text shadow-sm max-md:hidden">
            Drag a pin to move its bucket. It saves when you let go.
          </span>
        ) : null}

        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className="absolute right-0 bottom-0 z-20 bg-white/80 px-1.5 py-0.5 text-[12px] text-muted"
        >
          © OpenStreetMap contributors
        </a>
      </div>
    </div>
  );
}
