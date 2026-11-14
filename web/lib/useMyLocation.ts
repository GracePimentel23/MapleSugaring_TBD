"use client";

import { useCallback, useState } from "react";

export interface MyLocation {
  lat: number;
  lon: number;
  /** Metres, as the device reports it */
  accuracy: number;
}

export type LocateStatus = "idle" | "locating" | "found" | "failed";

/** Why the device's location could not be used, in words for the person holding it. */
function failureMessage(code: number | "unsupported"): string {
  if (code === "unsupported") {
    return "This browser can't share its location. Drag the pin on the Stations map instead.";
  }
  if (code === 1) {
    return "Location is turned off for this site. Allow it in your browser settings, or drag the pin on the Stations map.";
  }
  return "Couldn't find your location. Try again with a clearer view of the sky, or drag the pin on the Stations map.";
}

/**
 * The device's own position, for placing a bucket where you are standing ("I'm here").
 * Asks only when called; if location is denied or unavailable it says so and the map's
 * drag-to-place still works.
 */
export function useMyLocation() {
  const [status, setStatus] = useState<LocateStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);

  const locate = useCallback(
    () =>
      new Promise<MyLocation | null>((resolve) => {
        if (typeof navigator === "undefined" || !navigator.geolocation || !window.isSecureContext) {
          setStatus("failed");
          setMessage(failureMessage("unsupported"));
          resolve(null);
          return;
        }
        setStatus("locating");
        setMessage(null);
        navigator.geolocation.getCurrentPosition(
          (position) => {
            const found = {
              lat: Math.round(position.coords.latitude * 1e6) / 1e6,
              lon: Math.round(position.coords.longitude * 1e6) / 1e6,
              accuracy: Math.round(position.coords.accuracy),
            };
            setStatus("found");
            setMessage(null);
            resolve(found);
          },
          (error) => {
            setStatus("failed");
            setMessage(failureMessage(error.code));
            resolve(null);
          },
          { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
        );
      }),
    [],
  );

  return { locate, status, message };
}
