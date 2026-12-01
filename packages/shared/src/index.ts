import { z } from "zod";
export const version = "2026-12-v2";
export const disclosure =
  "While sharing, Fieldline sends your phone’s location, accuracy and measurement time to your organization so its administrators can locate this device on a map. When available, your battery percentage is stored with the location update so administrators can see the last reported charge. Points are stored on the server. Pause or Stop ends collection and discards unsent points. Administrators can still see your last known position. Leaving the app pauses sharing.";
export const login = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((s) => s.toLowerCase()),
    password: z.string().min(1).max(256),
  })
  .strict();
export const enrollment = z
  .object({
    code: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(80),
  })
  .strict();
export const point = z
  .object({
    id: z.string().uuid(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().finite().min(0).max(100000),
    batteryPercent: z.number().int().min(0).max(100).optional(),
    measured: z.string().datetime(),
  })
  .strict();
export const batch = z
  .object({ points: z.array(point).min(1).max(100) })
  .strict();
export type Point = z.infer<typeof point>;
export type Device = {
  current_session: boolean;
  id: string;
  name: string;
  state: "active" | "paused" | "stopped";
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  measured: string | null;
  received: string | null;
  battery_percent: number | null;
  battery_measured: string | null;
};
export const staleMs = 120000;
