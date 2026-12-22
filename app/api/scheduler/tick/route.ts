import { NextRequest } from "next/server";
import { getSession } from "@/lib/session";
import { json, unauthorized } from "@/lib/api";
import { processAllDue } from "@/lib/publisher";
import { processAllCrossPosts } from "@/lib/crosspost";
import { setLastTick } from "@/lib/kvstore";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Publishes any due posts across ALL accounts (each via its own Instagram
// connection). Auth: a logged-in session, ?key=SCHEDULER_KEY (external cron),
// or Vercel Cron's CRON_SECRET bearer (see vercel.json).
async function run(req: NextRequest) {
  const key = new URL(req.url).searchParams.get("key");
  const cronKey = process.env.SCHEDULER_KEY;
  // Vercel's own cron sends "Authorization: Bearer <CRON_SECRET>".
  const cronSecret = process.env.CRON_SECRET;
  const vercelCron = Boolean(cronSecret) && req.headers.get("authorization") === `Bearer ${cronSecret}`;
  const authed = Boolean(getSession()) || (cronKey && key === cronKey) || vercelCron;
  if (!authed) return unauthorized();

  const outcomes = await processAllDue();
  // Cross-post new Instagram media to connected LinkedIn/YouTube (never let a
  // cross-post error break Instagram publishing).
  const crossPosts = await processAllCrossPosts().catch(() => []);
  await setLastTick(new Date().toISOString()).catch(() => {});
  return json({ ran: true, processed: outcomes.length, outcomes, crossPosts });
}

export async function GET(req: NextRequest) {
  return run(req);
}
export async function POST(req: NextRequest) {
  return run(req);
}
