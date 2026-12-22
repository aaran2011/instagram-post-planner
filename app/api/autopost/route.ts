import { NextRequest } from "next/server";
import { badRequest, json, newId, unauthorized } from "@/lib/api";
import { findUserByEmail, readAccount, updateAccount } from "@/lib/db";
import type { MediaItem, Post } from "@/lib/types";
import { autopostKeyOk } from "@/lib/autopost";

export const dynamic = "force-dynamic";

// Machine door for the automated horror-shorts maker on the owner's Mac.
// The Mac uploads the finished video straight to Blob (token from
// /api/blob/upload with the same key), then calls this to put it on the
// calendar of ONE named account as a scheduled Reel. The normal scheduler
// tick publishes it to Instagram; cross-posting copies it to YouTube.
// Auth: header x-autopost-key must equal env AUTOPOST_KEY. No key set = closed.

async function accountFor(email: string) {
  const user = email ? await findUserByEmail(email) : null;
  if (!user) return null;
  const db = await readAccount(user.id);
  return db ? { uid: user.id, db } : null;
}

// GET ?email=… → is that account ready to post?
export async function GET(req: NextRequest) {
  if (!autopostKeyOk(req.headers.get("x-autopost-key"))) return unauthorized();
  const email = new URL(req.url).searchParams.get("email") || "";
  const acc = await accountFor(email);
  if (!acc) return json({ account: false });
  const { db } = acc;
  return json({
    account: true,
    instagram: db.instagram.connected && !db.instagram.demo ? db.instagram.username : null,
    youtube: db.youtube.connected ? db.youtube.channelTitle : null,
    youtubeCopy: Boolean(db.crossPost.enabled && db.crossPost.destinations.youtube),
    upcoming: db.posts
      .filter((p) => p.status === "scheduled")
      .map((p) => ({ id: p.id, at: p.scheduledAt })),
  });
}

// POST { email, ref, fileUrl, size, width, height, duration, caption, hashtags, scheduledAt }
export async function POST(req: NextRequest) {
  if (!autopostKeyOk(req.headers.get("x-autopost-key"))) return unauthorized();
  let body: any;
  try { body = await req.json(); } catch { return badRequest("Invalid body"); }

  const acc = await accountFor(String(body?.email || ""));
  if (!acc) return json({ error: "No planner account with that email" }, 404);

  const ref = String(body?.ref || "").slice(0, 200);
  if (!ref) return badRequest("Missing ref");

  // The owner deleted the video from their folder → take it off the calendar
  // (only while it is still waiting; a published post is left alone).
  if (body?.action === "cancel") {
    const removed = await updateAccount(acc.uid, (db) => {
      const media = db.media.find((m) => m.originalName === ref);
      if (!media) return false;
      const waiting = db.posts.filter((p) => p.mediaId === media.id && p.status === "scheduled");
      if (!waiting.length) return false;
      db.posts = db.posts.filter((p) => !waiting.includes(p));
      if (!db.posts.some((p) => p.mediaId === media.id || (p.mediaIds ?? []).includes(media.id))) db.media = db.media.filter((m) => m !== media);
      return true;
    });
    return json({ ok: true, removed: Boolean(removed) });
  }

  const fileUrl = String(body?.fileUrl || "");
  if (!ref) return badRequest("Missing ref");
  if (!/^https:\/\//i.test(fileUrl)) return badRequest("Missing fileUrl");
  const when = Date.parse(String(body?.scheduledAt || ""));
  if (isNaN(when)) return badRequest("Invalid scheduledAt");
  const num = (v: any) => (v == null || isNaN(Number(v)) ? null : Number(v));

  const result = await updateAccount(acc.uid, (db) => {
    // Same video sent twice (a retry) → keep the first.
    const existing = db.media.find((m) => m.originalName === ref);
    if (existing) {
      const post = db.posts.find((p) => p.mediaId === existing.id);
      if (post) return { post, duplicate: true };
    }
    const now = new Date().toISOString();
    const media: MediaItem = existing ?? {
      id: newId("media"),
      type: "video",
      originalName: ref,
      mime: "video/mp4",
      size: num(body?.size) ?? 0,
      width: num(body?.width),
      height: num(body?.height),
      duration: num(body?.duration),
      file: fileUrl,
      thumb: null,
      fileUrl,
      thumbUrl: null,
      igUrl: null,
      createdAt: now,
      analysis: null,
    };
    if (!existing) db.media.push(media);
    const post: Post = {
      id: newId("post"),
      mediaId: media.id,
      mediaIds: [media.id],
      order: (db.posts.reduce((max, p) => Math.max(max, p.order), 0) || 0) + 1,
      caption: String(body?.caption || "").slice(0, 2100),
      hashtags: Array.isArray(body?.hashtags) ? body.hashtags.map(String).slice(0, 30) : [],
      cta: "",
      category: "Reel",
      mood: "", subject: "", format: "reel", music: null,
      scheduledAt: new Date(when).toISOString(),
      timezone: "Asia/Kolkata",
      status: "scheduled",
      igMediaId: null, error: null, publishedAt: null,
      createdAt: now, updatedAt: now,
    };
    db.posts.push(post);
    return { post, duplicate: false };
  });
  if (!result) return json({ error: "Account vanished" }, 404);
  return json({ ok: true, postId: result.post.id, scheduledAt: result.post.scheduledAt, duplicate: result.duplicate });
}
