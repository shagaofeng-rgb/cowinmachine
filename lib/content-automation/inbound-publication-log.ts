import "server-only";

import { randomUUID } from "node:crypto";
import { isNewsDatabaseConfigured, newsSql } from "@/lib/content-automation/database";

export type BlogWebhookEventStatus =
  | "validation"
  | "published"
  | "duplicate"
  | "rejected"
  | "failed";

export type BlogWebhookImageStatus =
  | "none"
  | "local-authorized"
  | "stored-external"
  | "storage-unavailable"
  | "external-omitted"
  | "invalid";

export type BlogWebhookEvent = {
  id: string;
  occurredAt: string;
  endpoint: string;
  channel: "blog";
  status: BlogWebhookEventStatus;
  classId: string | null;
  titleLength: number;
  contentLength: number;
  imageStatus: BlogWebhookImageStatus;
  reason: string | null;
  articleId: string | null;
  requestId: string;
};

type RecordEventInput = Omit<BlogWebhookEvent, "id" | "occurredAt"> & {
  id?: string;
  occurredAt?: string;
};

export async function recordBlogWebhookEvent(input: RecordEventInput) {
  if (!isNewsDatabaseConfigured()) return false;

  const event: BlogWebhookEvent = {
    id: input.id ?? randomUUID(),
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    ...input,
  };

  // The existing production CHECK constraint predates managed cover storage.
  const storedImageStatus = event.imageStatus === "stored-external" ? "local-authorized"
    : event.imageStatus === "storage-unavailable" ? "external-omitted" : event.imageStatus;

  await newsSql().query(
    `INSERT INTO inbound_blog_webhook_events
      (id, occurred_at, endpoint, channel, status, class_id, title_length, content_length, image_status, reason, article_id, request_id)
      VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::uuid, $12)`,
    [
      event.id,
      event.occurredAt,
      event.endpoint,
      event.channel,
      event.status,
      event.classId,
      event.titleLength,
      event.contentLength,
      storedImageStatus,
      storedImageStatus === event.imageStatus ? event.reason : [event.imageStatus, event.reason].filter(Boolean).join(":"),
      event.articleId,
      event.requestId,
    ],
  );

  return true;
}

export async function isBlogPublicationOverdue() {
  if (!isNewsDatabaseConfigured()) return false;
  const [row] = await newsSql().query(
    "SELECT max(occurred_at) < now() - interval '48 hours' AS overdue FROM inbound_blog_webhook_events WHERE status='published' AND COALESCE(reason,'') NOT LIKE '%cover-backfilled%'",
  );
  return row?.overdue === true;
}

export async function getRecentBlogWebhookEvents(limit = 20): Promise<BlogWebhookEvent[]> {
  if (!isNewsDatabaseConfigured()) return [];

  const rows = await newsSql().query(
    `SELECT id, occurred_at, endpoint, channel, status, class_id, title_length, content_length, image_status, reason, article_id, request_id
       FROM inbound_blog_webhook_events
       ORDER BY occurred_at DESC
       LIMIT $1`,
    [Math.min(Math.max(limit, 1), 100)],
  );

  return rows.map((row) => ({
    id: String(row.id),
    occurredAt: new Date(String(row.occurred_at)).toISOString(),
    endpoint: String(row.endpoint),
    channel: "blog",
    status: String(row.status) as BlogWebhookEventStatus,
    classId: row.class_id ? String(row.class_id) : null,
    titleLength: Number(row.title_length),
    contentLength: Number(row.content_length),
    imageStatus: String(row.reason).startsWith("stored-external") ? "stored-external"
      : String(row.reason).startsWith("storage-unavailable") ? "storage-unavailable" : String(row.image_status) as BlogWebhookImageStatus,
    reason: String(row.reason ?? "").replace(/^(stored-external|storage-unavailable):?/, "") || null,
    articleId: row.article_id ? String(row.article_id) : null,
    requestId: String(row.request_id),
  }));
}
