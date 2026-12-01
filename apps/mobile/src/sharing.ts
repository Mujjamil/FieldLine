import { AppState } from "react-native";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import { randomUUID } from "expo-crypto";
import { requireOptionalNativeModule } from "expo";
import { point, version, type Point } from "@field/shared";

type Session = {
  id: string;
  state: "active" | "paused" | "stopped";
  pending: boolean;
};
type Saved = { policyVersion?: string; intervalSeconds?: number; lastUpload?: string; token: string; accepted: boolean; session: Session | null };
let saved: Saved = { token: "", accepted: false, session: null };
let queued: Point[] = [];
let subscription: Location.LocationSubscription | undefined;
let writes = Promise.resolve();
let syncing = false,
  starting = false;
let message = "";
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const snapshot = () => ({
  ...saved,
  message,
  queued: queued.length,
  intervalSeconds: saved.intervalSeconds ?? 5,
  starting,
});
export async function request(
  path: string,
  body?: unknown,
  token = saved.token,
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const r = await fetch(
      (process.env.EXPO_PUBLIC_API_URL || "http://127.0.0.1:3000") + path,
      {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      },
    );
    const data = await r.json();
    if (!r.ok) throw Error(data.message || "Request failed");
    return data;
  } finally {
    clearTimeout(timeout);
  }
}
function persist() {
  const value = JSON.stringify(saved);
  writes = writes
    .catch(() => {})
    .then(() => SecureStore.setItemAsync("fieldline", value));
  notify();
  return writes;
}
export function report(e: unknown) {
  message = e instanceof Error ? e.message : String(e);
  notify();
}
export async function enroll(token: string) {
  saved = { token, accepted: false, session: null };
  await persist();
}
export async function setIntervalSeconds(seconds: number) {
  if (saved.session?.state === "active") throw Error("Pause sharing before changing the interval.");
  if (![5, 15, 60].includes(seconds)) throw Error("Unsupported interval");
  saved.intervalSeconds = seconds;
  await persist();
}
export async function accept() {
  saved.policyVersion = version;
  saved.accepted = true;
  await persist();
}
export async function initialize() {
  const value = await SecureStore.getItemAsync("fieldline");
  if (value) saved = JSON.parse(value);
  saved.accepted = saved.policyVersion === version;
  if (saved.session?.state === "active") await close("paused");
  notify();
}
export async function close(state: "paused" | "stopped") {
  const s = saved.session;
  if (!s) return;
  subscription?.remove();
  subscription = undefined;
  queued = [];
  saved.session = { id: s.id, state, pending: true };
  message = "";
  await persist();
  void sync();
}
export async function sync() {
  if (syncing || !saved.session) return;
  syncing = true;
  const s = saved.session;
  try {
    await writes;
    if (s !== saved.session) return;
    if (s.pending) {
      await request("/sessions/" + s.id + "/close", { state: s.state });
      if (saved.session === s) {
        saved.session = { ...s, pending: false };
        message = "";
        await persist();
      }
    } else if (s.state === "active" && !starting) {
      const permission = await Location.getForegroundPermissionsAsync();
      if (saved.session !== s) return;
      if (!permission.granted || AppState.currentState !== "active") {
        await close("paused");
        report("Sharing paused. Check foreground location permission.");
        return;
      }
      const points = queued.slice(0, 100);
      if (points.length) {
        await request("/sessions/" + s.id + "/points", { points });
        if (saved.session === s) {
          queued = queued.slice(points.length);
          saved.lastUpload = new Date().toISOString();
          await persist();
          message = "";
        }
      }
    }
  } catch (e) {
    if (s === saved.session) report(e);
  } finally {
    syncing = false;
    notify();
    if (saved.session !== s && saved.session?.pending) void sync();
  }
}
export async function start() {
  if (
    starting ||
    saved.session?.pending ||
    saved.session?.state === "active" ||
    !saved.accepted
  )
    return;
  starting = true;
  message = "";
  notify();
  let s: Session | undefined;
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) throw Error("Grant location access before starting.");
    if (AppState.currentState !== "active") return;
    s = { id: randomUUID(), state: "active", pending: false };
    saved.session = s;
    await persist();
    if (saved.session !== s) return;
    const { started } = await request("/sessions", { id: s.id });
    const startedAt = Date.parse(started);
    if (saved.session !== s || AppState.currentState !== "active") return;
    // Older development builds can still share locations without this native module.
    const battery = requireOptionalNativeModule<{getBatteryLevelAsync(): Promise<number>}>("ExpoBattery");
    const handle = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: (saved.intervalSeconds ?? 5) * 1000,
        distanceInterval: 0,
      },
      async (location) => {
        if (saved.session !== s || AppState.currentState !== "active") return;
        let level: number | undefined;
        try {
          level = await battery?.getBatteryLevelAsync();
        } catch {
          // A missing reading should never block a location update.
        }
        if (saved.session !== s || AppState.currentState !== "active") return;
        const data = point.safeParse({
          batteryPercent: level !== undefined && level >= 0 && level <= 1 ? Math.round(level * 100) : undefined,
          id: randomUUID(),
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
          accuracy: location.coords.accuracy,
          measured: new Date(location.timestamp).toISOString(),
        });
        if (
          data.success &&
          location.timestamp >= startedAt &&
          queued.length < 500
        ) {
          queued.push(data.data);
          notify();
          void sync();
        }
      },
      (reason) => {
        if (saved.session === s) {
          void close("paused");
          report(reason);
        }
      },
    );
    if (saved.session === s) subscription = handle;
    else handle.remove();
  } catch (e) {
    if (s && saved.session === s) await close("paused");
    throw e;
  } finally {
    starting = false;
    notify();
  }
}
