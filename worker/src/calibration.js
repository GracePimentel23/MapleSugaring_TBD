/**
 * The Calibrate page: zero a station's scale (tare), weigh known items on it, and save the
 * correction (calibration_factor) that makes its readings match. Permission "stations:calibrate"
 * (Managers and up, see rbac.config.js). The temporary Demo tab (demo.js) reuses these helpers.
 *
 * How the numbers fit together (domain/rules.js netKg): what the app shows is
 *   (node reading - tare_kg) * calibration_factor
 * so tare moves the zero point and the factor fixes the slope.
 */
import { Router } from "express";
import { audit } from "./audit.js";
import { pool, withTransaction } from "./db.js";
import { CALIBRATION_FORCED, calibrationFactor, calibrationFit, netKg } from "./domain/rules.js";
import { kgToLbs, lbsToKg } from "./domain/units.js";
import { HttpError, idParam, optionalNumber, optionalText, wrap } from "./http.js";
import { requirePermission } from "./rbac.js";

/** Readings this recent count as "on the scale now"; the node sends one every 5 s. */
const RECENT_SECONDS = 30;
/** The last few readings must agree this closely before a tare or calibration point is taken. */
const SETTLED_KG = 0.05;
/** Units a known weight can be typed in, to kg. Kitchen and bathroom scales read any of these. */
const UNIT_TO_KG = { lb: lbsToKg(1), oz: lbsToKg(1) / 16, kg: 1, g: 0.001 };

export async function loadBucket(db, bucketId) {
  const bucket = (await db.query("select * from buckets where id = $1", [bucketId])).rows[0];
  if (!bucket) throw new HttpError(404, "no such station");
  if (!bucket.node_id) throw new HttpError(409, "this station has no scale linked to it");
  return bucket;
}

/** The last 3 recent readings of the bucket's node: their average, and whether they agree. */
export async function scaleNow(db, bucket) {
  const { rows } = await db.query(
    `select weight_kg from readings
      where node_id = $1 and kind <> 'nohx' and weight_kg between -1 and 55
        and measured_at > now() - make_interval(secs => $2)
      order by measured_at desc limit 3`,
    [bucket.node_id, RECENT_SECONDS],
  );
  if (!rows.length) return null;
  const weights = rows.map((row) => row.weight_kg);
  return {
    rawKg: weights.reduce((sum, value) => sum + value, 0) / weights.length,
    settled: weights.length === 3 && Math.max(...weights) - Math.min(...weights) <= SETTLED_KG,
  };
}

/** With force, a scale that is still moving is taken as it is (the average of its last readings). */
export async function settledScale(db, bucket, { force = false } = {}) {
  const now = await scaleNow(db, bucket);
  if (!now) throw new HttpError(409, "no reading from the scale in the last 30 seconds: is it on, and is the gateway running?");
  if (!now.settled && !force) throw new HttpError(409, "the scale is still settling; wait a few seconds and try again", { canForce: true });
  return now;
}

/**
 * How fast the weight is changing, in lbs per minute, from the readings of the last minute (a line
 * fit). Shows creep: a scale that keeps sinking after a weight is put on has a problem in its mount.
 */
export function driftLbsPerMinute(rows, bucket) {
  const cutoff = Date.now() - 60_000;
  const points = rows
    .filter((row) => new Date(row.measured_at).getTime() >= cutoff)
    .map((row) => ({ t: new Date(row.measured_at).getTime() / 60_000, y: kgToLbs(netKg(row.weight_kg, bucket), 3) }));
  if (points.length < 5) return null;
  const n = points.length;
  const meanT = points.reduce((sum, p) => sum + p.t, 0) / n;
  const meanY = points.reduce((sum, p) => sum + p.y, 0) / n;
  let top = 0;
  let bottom = 0;
  for (const p of points) {
    top += (p.t - meanT) * (p.y - meanY);
    bottom += (p.t - meanT) ** 2;
  }
  return bottom ? Math.round((top / bottom) * 100) / 100 : null;
}

/** { known, unit } (unit lb, oz, kg or g), or the older { knownLbs }, as kg. */
export function knownKgOf(body) {
  if (body?.known === undefined && body?.knownLbs !== undefined) {
    return lbsToKg(optionalNumber(body.knownLbs, "knownLbs", { min: 0.02, max: 120 }));
  }
  const unit = String(body?.unit ?? "lb");
  if (!(unit in UNIT_TO_KG)) throw new HttpError(400, `unit must be one of ${Object.keys(UNIT_TO_KG).join(", ")}`);
  const known = optionalNumber(body?.known, "known", { min: 0.000001 });
  if (known === null) throw new HttpError(400, "known (the weight from your trusted scale) is required");
  const kg = known * UNIT_TO_KG[unit];
  if (kg < 0.01 || kg > 55) throw new HttpError(400, "the known weight must be between 10 g and 55 kg (121 lb)");
  return kg;
}

/** Fits the bucket's points and saves the factor. Without force, a fit more than 2x off is refused. */
export async function applyCalibration(db, bucket, { force = false } = {}) {
  const { rows } = await db.query("select known_kg, measured_kg from calibration_points where bucket_id = $1", [bucket.id]);
  const points = rows.map((row) => ({ knownKg: row.known_kg, measuredKg: row.measured_kg }));
  const factor = calibrationFactor(points, { force });
  if (factor === null) {
    const fit = calibrationFit(points);
    if (fit === null) throw new HttpError(409, "record at least one known weight first");
    if (force) {
      throw new HttpError(409, `×${fit} is outside ${CALIBRATION_FORCED[0]} to ${CALIBRATION_FORCED[1]}: check the weights and the zero`);
    }
    throw new HttpError(409, `that would change the reading ×${fit} (more than 2x): check the weights and the zero, or save anyway`, { canForce: true });
  }
  await db.query("update buckets set calibration_factor = $2 where id = $1", [bucket.id, factor]);
  return factor;
}

/** The calibration points of a bucket, as the pages show them. */
export async function calibrationPoints(db, bucket) {
  const factor = Number(bucket.calibration_factor);
  const { rows } = await db.query(
    "select id, label, known_kg, measured_kg, created_at from calibration_points where bucket_id = $1 order by id",
    [bucket.id],
  );
  const fitPoints = rows.map((row) => ({ knownKg: row.known_kg, measuredKg: row.measured_kg }));
  return {
    points: rows.map((row) => ({
      id: row.id,
      label: row.label,
      knownLbs: kgToLbs(row.known_kg, 2),
      measuredLbs: kgToLbs(row.measured_kg, 2),
      // What the scale would read for this weight with the current calibration, and the error.
      readsLbs: kgToLbs(row.measured_kg * factor, 2),
      errorLbs: kgToLbs(row.measured_kg * factor - row.known_kg, 2),
      // The factor this item alone asks for: one far from the others was weighed or typed wrong.
      factor: Math.round((row.known_kg / row.measured_kg) * 1000) / 1000,
      at: new Date(row.created_at).toISOString(),
    })),
    suggestedFactor: calibrationFactor(fitPoints),
    // The best fit even when it is more than 2x off; applying that needs force.
    fitFactor: calibrationFit(fitPoints),
  };
}

/** The live state of one station's scale. */
export async function scaleState(db, bucket) {
  const node = (await db.query(
    "select node_code, status, last_seen, last_rssi, calibrated from node where id = $1",
    [bucket.node_id],
  )).rows[0];
  const [recent, scale] = await Promise.all([
    db.query(
      `select weight_kg, measured_at from readings
        where node_id = $1 and kind <> 'nohx' and weight_kg between -1 and 55
        order by measured_at desc limit 24`,
      [bucket.node_id],
    ),
    scaleNow(db, bucket),
  ]);
  const latest = recent.rows[0] ?? null;
  return {
    bucketId: bucket.id,
    name: bucket.label ?? node?.node_code ?? `Bucket #${bucket.id}`,
    nodeCode: node?.node_code ?? null,
    online: node?.status !== "offline",
    lastSeen: node?.last_seen ? new Date(node.last_seen).toISOString() : null,
    rssi: node?.last_rssi ?? null,
    tareLbs: kgToLbs(Number(bucket.tare_kg), 2),
    calibrationFactor: Number(bucket.calibration_factor),
    capacityLbs: kgToLbs(Number(bucket.capacity_liters ?? 11.36)),
    weightLbs: latest ? kgToLbs(Math.max(netKg(latest.weight_kg, bucket), 0), 2) : null,
    // Signed, so a scale that drifts below its zero shows it.
    exactWeightLbs: latest ? kgToLbs(netKg(latest.weight_kg, bucket), 2) : null,
    measuredAt: latest ? new Date(latest.measured_at).toISOString() : null,
    // Heard from in the last 30 s, i.e. a tare or a known weight can be taken now.
    fresh: Boolean(scale),
    settled: scale?.settled ?? false,
    driftLbsPerMin: driftLbsPerMinute(recent.rows, bucket),
    // false while the node is still on its default scale (never calibrated on the device).
    nodeCalibrated: node?.calibrated !== false,
    recent: recent.rows.reverse().map((row) => ({
      at: new Date(row.measured_at).toISOString(),
      lbs: kgToLbs(Math.max(netKg(row.weight_kg, bucket), 0), 2),
    })),
  };
}

/** Stations that have a scale, most recently heard from first in `newest`. */
async function stationsWithScales(db) {
  const { rows } = await db.query(
    `select b.id as bucket_id, coalesce(b.label, n.node_code, 'Bucket #' || b.id) as name, n.node_code, n.last_seen
       from buckets b join node n on n.id = b.node_id
      where not coalesce(b.retired, false)
      order by b.id`,
  );
  return rows;
}

async function calibrationState(bucketId) {
  const stations = await stationsWithScales(pool);
  // Every node name in use, so the flasher can suggest the next free one (LC02, LC03, ...).
  const nodes = (await pool.query("select node_code from node order by node_code")).rows.map((row) => row.node_code);
  const newest = [...stations].sort((a, b) => new Date(b.last_seen ?? 0) - new Date(a.last_seen ?? 0))[0];
  const chosenId = bucketId ?? newest?.bucket_id;
  const base = {
    stations: stations.map((row) => ({ bucketId: row.bucket_id, name: row.name, nodeCode: row.node_code })),
    nodeCodes: nodes,
  };
  if (!chosenId) return { ...base, station: null, calibration: null };
  const bucket = await loadBucket(pool, chosenId);
  const [station, calibration] = await Promise.all([scaleState(pool, bucket), calibrationPoints(pool, bucket)]);
  return { ...base, station, calibration };
}

function bucketIdOf(req) {
  return idParam(req.body?.bucketId ?? req.query.bucket);
}

function label(bucket) {
  return bucket.label ?? `Bucket #${bucket.id}`;
}

export function calibrationRouter() {
  const router = Router();
  const can = requirePermission("stations:calibrate");

  router.get("/calibration", can, wrap(async (req, res) => {
    res.json(await calibrationState(req.query.bucket ? idParam(req.query.bucket) : null));
  }));

  /** Step 1. Whatever is on the scale now (the empty bucket) reads 0 lbs from here on. */
  router.post("/calibration/tare", can, wrap(async (req, res) => {
    const bucket = await loadBucket(pool, bucketIdOf(req));
    const { rawKg } = await settledScale(pool, bucket, { force: req.body?.force === true });
    await withTransaction(async (client) => {
      await client.query("update buckets set tare_kg = $2 where id = $1", [bucket.id, rawKg]);
      await audit(client, req, {
        entity: "bucket", entityId: bucket.id, action: "Calibrated scale", record: label(bucket), change: "Set to zero",
      });
    });
    res.json({ ok: true, tareLbs: kgToLbs(rawKg, 2) });
  }));

  /**
   * Step 2. The known weight sitting on the scale now: { bucketId, known, unit, label }. force takes
   * the reading even if the scale is still settling.
   */
  router.post("/calibration/points", can, wrap(async (req, res) => {
    const bucket = await loadBucket(pool, bucketIdOf(req));
    const knownKg = knownKgOf(req.body);
    const itemLabel = optionalText(req.body?.label, "label", 60);
    const { rawKg } = await settledScale(pool, bucket, { force: req.body?.force === true });
    const measuredKg = rawKg - Number(bucket.tare_kg);
    if (measuredKg < 0.005) throw new HttpError(409, "the scale reads about 0: put the weight on (and set zero with it off first)");
    await pool.query(
      "insert into calibration_points (bucket_id, known_kg, measured_kg, label) values ($1, $2, $3, $4)",
      [bucket.id, knownKg, measuredKg, itemLabel],
    );
    res.status(201).json({ ok: true, measuredLbs: kgToLbs(measuredKg, 2) });
  }));

  /** Drop one weight (weighed or typed wrong). The saved correction stays until Save. */
  router.delete("/calibration/points/:id", can, wrap(async (req, res) => {
    const { rowCount } = await pool.query("delete from calibration_points where id = $1", [idParam(req.params.id)]);
    if (!rowCount) throw new HttpError(404, "no such calibration point");
    res.json({ ok: true });
  }));

  /** Step 3. { bucketId, force }: use the weights recorded so far to set the correction. */
  router.post("/calibration/apply", can, wrap(async (req, res) => {
    const bucket = await loadBucket(pool, bucketIdOf(req));
    const before = Number(bucket.calibration_factor);
    const factor = await withTransaction(async (client) => {
      const next = await applyCalibration(client, bucket, { force: req.body?.force === true });
      await audit(client, req, {
        entity: "bucket", entityId: bucket.id, action: "Calibrated scale", record: label(bucket),
        change: `Correction ×${before} to ×${next}`,
      });
      return next;
    });
    res.json({ ok: true, factor });
  }));

  /** Start over: no correction (factor 1) and no recorded weights. The zero stays. */
  router.post("/calibration/reset", can, wrap(async (req, res) => {
    const bucket = await loadBucket(pool, bucketIdOf(req));
    await withTransaction(async (client) => {
      await client.query("delete from calibration_points where bucket_id = $1", [bucket.id]);
      await client.query("update buckets set calibration_factor = 1 where id = $1", [bucket.id]);
      await audit(client, req, {
        entity: "bucket", entityId: bucket.id, action: "Calibrated scale", record: label(bucket), change: "Started over",
      });
    });
    res.json({ ok: true });
  }));

  return router;
}
