import CalibratePage from "@/components/calibrate/CalibratePage";
import type { CalibrationState } from "@/components/calibrate/types";
import { fetchWorker } from "@/lib/api/server";

/** Calibrate a station's scale step by step, and set up a new scale board from the browser. */
export default async function CalibrateRoute({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { bucket } = await searchParams;
  const query = typeof bucket === "string" && /^\d+$/.test(bucket) ? `?bucket=${bucket}` : "";
  const state = await fetchWorker<CalibrationState>(`/calibration${query}`);
  return <CalibratePage initial={state} />;
}
