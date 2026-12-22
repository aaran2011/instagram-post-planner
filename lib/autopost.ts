import { timingSafeEqual } from "node:crypto";

// Shared secret for the owner's automated video maker (env AUTOPOST_KEY).
// No key configured = the machine door is closed.
export function autopostKeyOk(given: string | null | undefined): boolean {
  const want = process.env.AUTOPOST_KEY || "";
  if (!want || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
