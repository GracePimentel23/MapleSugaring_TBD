"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { sendJson } from "@/lib/api/client";
import { Button, Card, CardTitle, ConfirmModal, NumberBox, PageHeader, cx, inputClass } from "@/components/ui/ui";
import Select from "@/components/ui/Select";
import FlashBoard from "./FlashBoard";
import type { CalibrationState } from "./types";

/**
 * Calibrate page. Three steps for one station's scale, then a section to set up a brand new scale
 * board (FlashBoard). Every step calls /api/calibration/* (worker/src/calibration.js) and then
 * re-reads the state; the live weight refreshes every few seconds on its own.
 */

const REFRESH_MS = 3000;
const UNITS = ["lb", "oz", "kg", "g"] as const;
type Unit = (typeof UNITS)[number];
/** Things most people can find that weigh a known amount. */
const QUICK_WEIGHTS: { label: string; known: number; unit: Unit }[] = [
  { label: "5 lb plate", known: 5, unit: "lb" },
  { label: "10 lb plate", known: 10, unit: "lb" },
  { label: "25 lb plate", known: 25, unit: "lb" },
  { label: "Gallon of water", known: 8.34, unit: "lb" },
];

type Message = { text: string; error: boolean; retry?: () => void; retryLabel?: string };

function ago(at: string | null, now: number | null): string {
  if (now === null) return "";
  if (!at) return "never";
  const seconds = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  if (seconds < 90) return `${seconds} s ago`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} min ago`;
  return new Date(at).toLocaleString();
}

function StepCard({
  number,
  title,
  done,
  children,
}: {
  number: number;
  title: string;
  done?: boolean;
  children: ReactNode;
}) {
  return (
    <Card>
      <div className="flex items-start gap-4">
        <span
          className={cx(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-sans text-base font-bold",
            done ? "bg-accent text-white" : "bg-accent-light text-accent",
          )}
        >
          {done ? "✓" : number}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-sans text-xl font-bold">{title}</h2>
          <div className="mt-2 space-y-3 text-body">{children}</div>
        </div>
      </div>
    </Card>
  );
}

export default function CalibratePage({ initial }: { initial: CalibrationState | null }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  // Set after mount, so the server and the browser render the same text first.
  const [now, setNow] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [known, setKnown] = useState("");
  const [unit, setUnit] = useState<Unit>("lb");
  const [itemLabel, setItemLabel] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [saved, setSaved] = useState(false);

  const station = state?.station ?? null;
  const calibration = state?.calibration ?? null;
  const bucketId = station?.bucketId ?? null;

  const reload = useCallback(async () => {
    const query = bucketId ? `?bucket=${bucketId}` : "";
    try {
      const response = await fetch(`/api/calibration${query}`, { cache: "no-store" });
      if (response.ok) setState((await response.json()) as CalibrationState);
    } catch {
      // Keep what is on screen; the next tick tries again.
    }
    setNow(Date.now());
  }, [bucketId]);

  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(first);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  async function run(key: string, action: () => Promise<unknown>, done: string, retry?: () => void) {
    setBusy(key);
    setMessage(null);
    try {
      await action();
      setMessage({ text: done, error: false });
      await reload();
    } catch (error) {
      const err = error as Error & { data?: { canForce?: boolean } };
      setMessage({
        text: friendly(err.message),
        error: true,
        retry: err.data?.canForce ? retry : undefined,
        retryLabel: key === "apply" ? "Save anyway" : "Use it anyway",
      });
    } finally {
      setBusy(null);
    }
  }

  function tare(force = false) {
    void run(
      "tare",
      () => sendJson("POST", "/calibration/tare", { bucketId, force }),
      "Zero is set. The scale now reads 0 with the empty bucket on it.",
      () => tare(true),
    );
  }

  function recordWeight(force = false, pick?: { known: number; unit: Unit; label: string }) {
    const body = pick ?? { known: Number(known), unit, label: itemLabel.trim() };
    if (!(body.known > 0)) {
      setMessage({ text: "Type how much the item weighs first.", error: true });
      return;
    }
    setSaved(false);
    void run(
      "point",
      () => sendJson("POST", "/calibration/points", { bucketId, ...body, label: body.label || undefined, force }),
      `Recorded ${body.known} ${body.unit}${body.label ? ` (${body.label})` : ""}. Take it off, or add another weight.`,
      () => recordWeight(true, body),
    );
    if (!pick) {
      setKnown("");
      setItemLabel("");
    }
  }

  function apply(force = false) {
    void run(
      "apply",
      async () => {
        await sendJson("POST", "/calibration/apply", { bucketId, force });
        setSaved(true);
      },
      "Saved. This station's weights now use the new calibration.",
      () => apply(true),
    );
  }

  function removePoint(id: number) {
    setSaved(false);
    void run("remove", () => sendJson("DELETE", `/calibration/points/${id}`), "Removed that weight.");
  }

  function startOver() {
    setConfirmReset(false);
    setSaved(false);
    void run("reset", () => sendJson("POST", "/calibration/reset", { bucketId }), "Started over. The recorded weights are cleared.");
  }

  const points = calibration?.points ?? [];
  const suggested = calibration?.suggestedFactor ?? calibration?.fitFactor ?? null;
  // How far off today's readings are: what the scale shows (current correction) vs the known weights.
  const offBy = suggested && station ? station.calibrationFactor / suggested - 1 : null;

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-16">
      <PageHeader
        title="Calibrate"
        subtitle="Make a station's scale read the right weight, then set up new scale boards. Use a computer for this page."
      />

      {!state ? (
        <Card>
          <p className="text-body text-muted">
            The calibration tools could not load. Sign in as a Manager or Owner, and check that the system is online.
          </p>
        </Card>
      ) : state.stations.length === 0 ? (
        <Card>
          <p className="text-body text-muted">
            No station has a scale yet. Set up a scale board below, turn it on near the gateway, then add a station
            for it on the Stations page.
          </p>
        </Card>
      ) : (
        <>
          <Card>
            <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-end">
              <div>
                <span className="mb-1.5 block text-sm text-muted">Station</span>
                <Select
                  label="Station"
                  value={bucketId ? String(bucketId) : ""}
                  onChange={(value) => {
                    setMessage(null);
                    setSaved(false);
                    router.replace(`/calibrate?bucket=${value}`);
                    void fetch(`/api/calibration?bucket=${value}`, { cache: "no-store" })
                      .then((response) => (response.ok ? response.json() : null))
                      .then((next) => next && setState(next as CalibrationState));
                  }}
                  options={state.stations.map((item) => ({
                    value: String(item.bucketId),
                    label: item.name,
                    detail: item.nodeCode ? `Scale board ${item.nodeCode}` : undefined,
                  }))}
                />
              </div>
              {station ? (
                <div className="rounded-2xl bg-bg px-5 py-3 md:min-w-[260px]" aria-live="polite">
                  <div className="text-sm text-muted">The scale reads now</div>
                  <div className="font-sans text-4xl font-bold tabular-nums">
                    {station.exactWeightLbs === null ? "—" : `${station.exactWeightLbs.toFixed(2)} lbs`}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 text-sm">
                    <span
                      className={cx(
                        "font-semibold",
                        !station.fresh ? "text-status-problem" : station.settled ? "text-accent-mid" : "text-[#B45309]",
                      )}
                    >
                      {!station.fresh ? "No signal" : station.settled ? "Steady" : "Settling…"}
                    </span>
                    {now !== null ? <span className="text-muted">Updated {ago(station.measuredAt, now)}</span> : null}
                  </div>
                </div>
              ) : null}
            </div>
            {station && !station.fresh ? (
              <p className="mt-4 rounded-xl bg-attention-bg px-4 py-3 text-sm">
                This scale has not sent a reading in the last 30 seconds. Check that the scale board is on (its screen
                is lit) and that the gateway is plugged into the Raspberry Pi.
              </p>
            ) : null}
            {/* Slow, steady creep (not a weight just put on or taken off): the mount is likely the problem. */}
            {station && station.settled && station.driftLbsPerMin !== null && Math.abs(station.driftLbsPerMin) >= 0.1 && Math.abs(station.driftLbsPerMin) < 2 ? (
              <p className="mt-4 rounded-xl bg-attention-bg px-4 py-3 text-sm">
                The weight keeps moving ({station.driftLbsPerMin > 0 ? "+" : ""}
                {station.driftLbsPerMin} lbs a minute) with nothing changing. Check that the platform sits flat and
                nothing touches the bucket.
              </p>
            ) : null}
          </Card>

          {message ? (
            <div
              role="status"
              className={cx(
                "flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-body",
                message.error ? "bg-attention-bg text-text" : "bg-accent-light text-accent",
              )}
            >
              <span>{message.text}</span>
              {message.retry ? (
                <Button size="sm" variant="outline" onClick={message.retry}>
                  {message.retryLabel}
                </Button>
              ) : null}
            </div>
          ) : null}

          {station ? (
            <>
              <StepCard number={1} title="Set zero with the empty bucket" done={points.length > 0}>
                <p>
                  Put the <strong>empty bucket</strong> on the scale the way it sits in the field (lid on if it uses
                  one). Nothing else on it. Wait for <strong>Steady</strong>, then press Set Zero.
                </p>
                <p className="text-sm text-muted">
                  The bucket&apos;s own weight is then left out, so the app only counts sap. Zero now:{" "}
                  {station.tareLbs} lbs of raw reading.
                </p>
                <Button onClick={() => tare()} disabled={busy !== null || !station.fresh}>
                  {busy === "tare" ? "Setting…" : "Set Zero"}
                </Button>
              </StepCard>

              <StepCard number={2} title="Add something with a known weight" done={points.length > 0}>
                <p>
                  Put an item you know the weight of into the bucket: a gym plate, or a jug of water you weighed on a
                  bathroom scale. Wait for <strong>Steady</strong>, then record it. Two items (one light, one heavy)
                  give the best result.
                </p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_WEIGHTS.map((item) => (
                    <Button
                      key={item.label}
                      size="sm"
                      variant="outline"
                      disabled={busy !== null || !station.fresh}
                      onClick={() => recordWeight(false, item)}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-[160px_auto_1fr_auto] sm:items-end">
                  <NumberBox label="Its weight" value={known} onChange={setKnown} unit={unit} placeholder="0" />
                  <div className="flex overflow-hidden rounded-xl border border-border" role="radiogroup" aria-label="Unit">
                    {UNITS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={unit === value}
                        onClick={() => setUnit(value)}
                        className={cx(
                          "px-3 py-3 text-sm font-semibold",
                          unit === value ? "bg-accent text-white" : "bg-white text-muted hover:bg-bg",
                        )}
                      >
                        {value}
                      </button>
                    ))}
                  </div>
                  <label className="block">
                    <span className="mb-1.5 block text-sm text-muted">What is it? (optional)</span>
                    <input
                      value={itemLabel}
                      onChange={(event) => setItemLabel(event.target.value)}
                      placeholder="Jug of water"
                      maxLength={60}
                      className={inputClass}
                    />
                  </label>
                  <Button onClick={() => recordWeight()} disabled={busy !== null || !station.fresh || !known}>
                    {busy === "point" ? "Recording…" : "Record Weight"}
                  </Button>
                </div>

                {points.length > 0 ? (
                  <ul className="divide-y divide-border rounded-xl border border-border">
                    {points.map((point) => (
                      <li key={point.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                        <span>
                          <span className="block font-sans font-semibold">
                            {point.label ?? "Known weight"}: {point.knownLbs} lbs
                          </span>
                          <span className="block text-sm text-muted">
                            Scale read {point.measuredLbs} lbs before calibration
                          </span>
                        </span>
                        <Button size="sm" variant="ghost" onClick={() => removePoint(point.id)} disabled={busy !== null}>
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </StepCard>

              <StepCard number={3} title="Save" done={saved}>
                {points.length === 0 ? (
                  <p className="text-muted">Record at least one known weight first.</p>
                ) : (
                  <>
                    <p>
                      {offBy !== null ? (
                        <>
                          Right now the scale reads{" "}
                          <strong>{Math.abs(offBy) < 0.005 ? "about right" : `about ${Math.round(Math.abs(offBy) * 100)}% ${offBy > 0 ? "high" : "low"}`}</strong>
                          . Saving fixes that for this station.
                        </>
                      ) : (
                        "Saving uses the weights above to correct this station."
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => apply()} disabled={busy !== null}>
                        {busy === "apply" ? "Saving…" : "Save Calibration"}
                      </Button>
                      <Button variant="outline" className="border-border text-text" onClick={() => setConfirmReset(true)} disabled={busy !== null}>
                        Start Over
                      </Button>
                    </div>
                  </>
                )}
                <p className="text-sm text-muted">
                  Correction in use: ×{station.calibrationFactor}. Check it any time: put a known weight in and compare it
                  with the number at the top.
                </p>
              </StepCard>
            </>
          ) : null}
        </>
      )}

      <Card>
        <CardTitle
          title="Set up a new scale board"
          subtitle="Put the right software on a new Heltec LoRa 32 (V3) board straight from this page, then give it a name."
        />
        <FlashBoard nodeCodes={state?.nodeCodes ?? []} />
      </Card>

      {confirmReset ? (
        <ConfirmModal
          title="Start over?"
          message="This clears the recorded weights and removes this station's correction. The zero stays."
          confirmLabel="Start Over"
          danger
          onConfirm={startOver}
          onCancel={() => setConfirmReset(false)}
        />
      ) : null}
    </div>
  );
}

/** The worker's messages, in plainer words where it helps. */
function friendly(text: string): string {
  if (/still settling/.test(text)) return "The scale is still moving. Wait until it says Steady, then try again.";
  if (/no reading from the scale/.test(text)) return "No reading from this scale in the last 30 seconds. Check that it is on and the gateway is running.";
  if (/reads about 0/.test(text)) return "The scale reads about 0. Put the item in the bucket first (and set zero with it out).";
  if (/more than 2x/.test(text)) return "That is a big change (more than double or half). Check the weight you typed and that zero was set with only the empty bucket on.";
  if (/forbidden|401|403|sign in/i.test(text)) return "You need to be signed in as a Manager or Owner to calibrate.";
  return text.charAt(0).toUpperCase() + text.slice(1);
}
