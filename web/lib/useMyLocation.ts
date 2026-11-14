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
    return "This browser can't share its location. Tap the map or drag the pin to place the bucket instead.";
  }
  if (code === 1) {
    return "Location is blocked for this site. Allow it from the icon beside the address bar, or tap the map to place the bucket.";
  }
  return "Couldn't find your location. Check that location is on for this device, or tap the map to place the bucket.";
}

function position(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));
}

/**
 * The device's own position, for placing a bucket where you are standing ("I'm here").
 * Asks only when called. Tries GPS first, then whatever the device can give (Wi-Fi, network)
 * if GPS times out; if location is blocked or unavailable it says so, and tapping the map or
 * dragging the pin still works.
 */
export function useMyLocation() {
  const [status, setStatus] = useState<LocateStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);

  const locate = useCallback(async (): Promise<MyLocation | null> => {
    if (typeof navigator === "undefined" || !navigator.geolocation || !window.isSecureContext) {
      setStatus("failed");
      setMessage(failureMessage("unsupported"));
      return null;
    }
    setStatus("locating");
    setMessage(null);
    let found: GeolocationPosition | null = null;
    let lastCode = 2;
    for (const options of [
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    ]) {
      try {
        found = await position(options);
        break;
      } catch (error) {
        lastCode = (error as GeolocationPositionError).code;
        if (lastCode === 1) break; // blocked: asking again will not help
      }
    }
    if (!found) {
      setStatus("failed");
      setMessage(failureMessage(lastCode));
      return null;
    }
    setStatus("found");
    return {
      lat: Math.round(found.coords.latitude * 1e6) / 1e6,
      lon: Math.round(found.coords.longitude * 1e6) / 1e6,
      accuracy: Math.round(found.coords.accuracy),
    };
  }, []);

  return { locate, status, message };
}
