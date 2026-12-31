import "server-only";

import { reportIncident } from "@/lib/operations-alert";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after, NextResponse } from "next/server";
import {
  recordBlogWebhookEvent,
  type BlogWebhookEventStatus,
  type BlogWebhookImageStatus,
} from "@/lib/content-automation/inbound-publication-log";
import { storeExternalBlogImage } from "@/lib/content-automation/external-blog-image-store";
import { normalizeExternalBlogWebhookInput } from "@/lib/content-automation/external-blog-webhook-input";
import { contentStore } from "@/lib/content-automation/storage";
import { blogFamilyPath } from "./editorial";
import { verifyBlogPublication } from "./verify-blog-publication";
import type { ContentArticle } from "@/types/content-automation";

type WebhookInput = ReturnType<typeof normalizeExternalBlogWebhookInput>;

async function licensedCover(title: string) {
  const endpoint = process.env.BLOG_LICENSED_MEDIA_SEARCH_URL;
  if (!endpoint?.startsWith("https://")) return;
  const result = await fetch(endpoint, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(3500),
    headers: { "Content-Type": "application/json", ...(process.env.BLOG_LICENSED_MEDIA_TOKEN
      ? { Authorization: "Bearer " + process.env.BLOG_LICENSED_MEDIA_TOKEN } : {}) },
    body: JSON.stringify({ title, category: blogFamilyPath(title), usage: "commercial-editorial" }),
  }).catch(() => null);
  if (!result?.ok) return;
  const candidate = await result.json().catch(() => null);
  if (candidate?.commercialUse === true && typeof candidate.imageUrl === "string" && typeof candidate.sourcePage === "string") {
    return { imageUrl: candidate.imageUrl, sourcePage: candidate.sourcePage };
  }
}

function response(code: 0 | 1, msg: string, status = 200) {
  return NextResponse.json({ code, msg }, { status, headers: { "Cache-Control": "no-store" } });
}

function sameSecret(received: string, expected: string) {
  const first = Buffer.from(received);
  const second = Buffer.from(expected);
  return first.length === second.length && timingSafeEqual(first, second);
}

const clean = (value: unknown, maximum: number) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, maximum) : "";

function htmlToMarkdown(value: string) {
  const lineBreaks = value
    .replace(/\r/g, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*\/\s*p\s*>/gi, "\n\n")
    .replace(/<\s*h[23][^>]*>/gi, "\n## ")
    .replace(/<\s*\/\s*h[1-6]\s*>/gi, "\n\n")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\s*\/\s*li\s*>/gi, "")
    .replace(/<[^>]*>/g, "");

  return lineBreaks
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, String.fromCharCode(34))
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 120_000);
}

function coverImageDetail(imageStatus: BlogWebhookImageStatus, hasImageUrl: boolean) {
  if (!hasImageUrl) return "No cover image supplied.";
  if (imageStatus === "local-authorized") return "Authorized COWIN MACHINE image path accepted.";
  if (imageStatus === "stored-external") return "Third-party cover copied to COWIN MACHINE managed media storage.";
  if (imageStatus === "storage-unavailable") return "Cover omitted because managed media storage is not configured.";
  if (imageStatus === "invalid") return "Cover omitted because its source URL or media type was not allowed.";
  return "Cover omitted because it could not be fetched or stored safely.";
}

async function revalidateArticle(article: ContentArticle) {
  revalidatePath("/blog");
  revalidatePath(`/blog/${article.slug}`);
  revalidatePath(`/news/${article.slug}`); // Refresh any cached legacy redirect or miss.
  revalidatePath("/sitemap.xml");
  revalidatePath("/blog-feed.xml");
}

async function readInput(request: Request): Promise<WebhookInput> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const payload = await request.json().catch(() => null);
    return normalizeExternalBlogWebhookInput(payload && typeof payload === "object" ? payload : {}, request.headers);
  }

  const form = await request.formData().catch(() => null);
  return normalizeExternalBlogWebhookInput(Object.fromEntries(form?.entries() ?? []), request.headers);
}

function sourceEndpoint(request: Request) {
  const url = new URL(request.url);
  return url.pathname === "/" ? "root-webhook" : url.pathname;
}

async function recordSafely(input: {
  endpoint: string;
  status: BlogWebhookEventStatus;
  classId: string;
  titleLength: number;
  contentLength: number;
  imageStatus: BlogWebhookImageStatus;
  reason?: string;
  articleId?: string;
  requestId: string;
}) {
  try {
    await recordBlogWebhookEvent({
      endpoint: input.endpoint,
      channel: "blog",
      status: input.status,
      classId: input.classId || null,
      titleLength: input.titleLength,
      contentLength: input.contentLength,
      imageStatus: input.imageStatus,
      reason: input.reason ?? null,
      articleId: input.articleId ?? null,
      requestId: input.requestId,
    });
  } catch (error) {
    console.error("external-blog-webhook-audit-failed", {
      requestId: input.requestId,
      error: error instanceof Error ? error.name : "unknown",
    });
  }
}

export async function publishExternalBlog(request: Request) {
  const requestId = randomUUID();
  const endpoint = sourceEndpoint(request);
  const contentLength = Number(request.headers.get("content-length") ?? 0);

  if (contentLength > 262_144) {
    await recordSafely({ endpoint, status: "rejected", classId: "", titleLength: 0, contentLength, imageStatus: "none", reason: "payload-too-large", requestId });
    return response(0, "请求内容过大", 413);
  }

  const rawExpectedSecret = process.env.EXTERNAL_NEWS_WEBHOOK_SECRET;
  const expectedSecret = rawExpectedSecret?.trim();
  if (!expectedSecret) {
    await recordSafely({ endpoint, status: "failed", classId: "", titleLength: 0, contentLength, imageStatus: "none", reason: "webhook-not-configured", requestId });
    return response(0, "发布接口未配置");
  }

  const input = await readInput(request);
  if (input.content.length > 160_000) {
    await recordSafely({ endpoint, status: "rejected", classId: input.classId, titleLength: input.title.length, contentLength: input.content.length, imageStatus: "none", reason: "content-too-large", requestId });
    return response(0, "文章内容过长", 413);
  }

  if (!input.secretCandidates.some((candidate) => sameSecret(candidate, expectedSecret))) {
    await recordSafely({ endpoint, status: "rejected", classId: input.classId, titleLength: input.title.length, contentLength: input.content.length, imageStatus: "none", reason: "invalid-secret", requestId });
    console.warn("external-blog-webhook-auth-failed", { requestId });
    return response(0, "秘钥错误", 401);
  }

  const title = clean(input.title, 200);
  const body = htmlToMarkdown(input.content);
  const validationClass = input.classId.toLowerCase() === "blog" || input.classId === "31";
  const isPluginValidation = validationClass && (!title || !body || (title.length < 8 && body.length < 80));
  if (isPluginValidation) {
    await recordSafely({ endpoint, status: "validation", classId: input.classId, titleLength: title.length, contentLength: body.length, imageStatus: "none", reason: "validation-request-no-article-created", requestId });
    return response(1, "接口验证成功（未创建文章）");
  }

  if (title.length < 8 || body.length < 80) {
    await recordSafely({ endpoint, status: "rejected", classId: input.classId, titleLength: title.length, contentLength: body.length, imageStatus: "none", reason: "title-or-content-incomplete", requestId });
    return response(0, "文章标题或内容不完整", 422);
  }

  const digest = createHash("sha256").update(`${title}\n${body}`).digest("hex");
  const similarityKey = `external-blog:${digest}`;
  const store = contentStore();

  try {
    const keys = [similarityKey, "external-webhook:" + digest];
    const existing = await store.findBlog(keys);
    const receipt = { endpoint, classId: input.classId, titleLength: title.length, contentLength: body.length, requestId };
    if (existing?.image && existing.status === "published") {
      await recordSafely({ ...receipt, status: "duplicate", imageStatus: existing.image.src.startsWith("https:") ? "stored-external" : "local-authorized", reason: "duplicate-content", articleId: existing.id });
      return response(1, "发布成功（重复请求已忽略）");
    }
    if (existing && existing.status !== "published" &&
        !(existing.status === "pending-review" && existing.qualityReport.checks.some((check) => check.name === "cover-image-rights" && !check.passed))) {
      await recordSafely({ ...receipt, status: "rejected", imageStatus: "none", reason: "editorial-review", articleId: existing.id });
      return response(0, "稿件需人工审核", 409);
    }
    const duplicate = (hash: string, url: string) => store.coverUsed(hash, url, existing?.similarityKey ?? similarityKey);
    const startedAt = Date.now();
    let stored: Awaited<ReturnType<typeof storeExternalBlogImage>> | undefined;
    for (const imageUrl of new Set([input.imageUrl, input.alternateImage].filter(Boolean))) {
      stored = await storeExternalBlogImage({ imageUrl, title, digest, sourcePage: input.sourcePage, duplicate });
      if (stored.image || stored.status === "storage-unavailable" || Date.now() - startedAt > 11000) break;
    }
    if (!stored?.image && Date.now() - startedAt < 16000 && stored?.status !== "storage-unavailable") {
      const licensed = await licensedCover(title);
      if (licensed) {
        stored = await storeExternalBlogImage({ ...licensed, title, digest, duplicate });
        if (stored.image) stored.image.source = "commercially-licensed";
      }
    }
    const imageStatus = stored?.status ?? "none";
    const image = stored?.image;
    const productUrl = blogFamilyPath(title);
    const check = { name: "cover-image-rights", passed: Boolean(image), detail: stored?.reason ?? coverImageDetail(imageStatus, Boolean(image)) };

    const slugBase = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 72) || "equipment-guide";
    const now = new Date().toISOString();
    const article: ContentArticle = existing ? {
      ...existing, image, updatedAt: now, publishedAt: existing.publishedAt ?? now,
      status: "published",
      discoveryStatus: "included-in-sitemap",
      qualityReport: {
        ...existing.qualityReport, passed: existing.qualityReport.checks.every((item) => item.name === check.name || item.passed) && check.passed,
        checks: [...existing.qualityReport.checks.filter((item) => item.name !== check.name), check],
      },
    } : {
      id: randomUUID(),
      slug: `${slugBase}-${digest.slice(0, 10)}`,
      title,
      summary: body.replace(/^##[^\n]*\n?/, "").replace(/\s+/g, " ").slice(0, 330),
      body,
      channel: "blog",
      productFamily: "external-blog",
      productUrl,
      industry: "Equipment guidance",
      scenario: "Third-party editorial publication",
      similarityKey,
      sources: [],
      internalLinks: [productUrl, "/blog", "/request-a-quote"],
      image,
      status: image ? "published" : "pending-review",
      createdAt: now,
      updatedAt: now,
      publishedAt: image ? now : undefined,
      discoveryStatus: image ? "included-in-sitemap" : "discovery-pending",
      qualityReport: {
        passed: check.passed,
        checks: [
          { name: "webhook-authentication", passed: true, detail: "Shared secret accepted." },
          { name: "category-routing", passed: true, detail: `External class_id ${input.classId || "not supplied"} routed to Blog.` },
          check,
          { name: "source-author", passed: true, detail: input.authorId ? "Third-party author identifier received." : "No author identifier supplied." },
        ],
        titleSimilarity: 0,
        bodySimilarity: 0,
        internalLinkCount: 3,
      },
    };

    if (!existing || image) {
      if (!await store.saveBlog(article)) {
        const concurrent = await store.findBlog(keys);
        if (concurrent?.status === "published" && concurrent.image) {
          await recordSafely({ ...receipt, status: "duplicate", articleId: concurrent.id, imageStatus, reason: "concurrent-replay" });
          return response(1, "发布成功（重复请求已忽略）");
        }
        await recordSafely({ ...receipt, status: "failed", imageStatus, reason: "retry-conflict" });
        return response(0, "稿件更新中，请重试", 409);
      }
    }
    if (!image) {
      const reason = stored?.reason ?? "missing-cover";
      await recordSafely({ ...receipt, status: "failed", articleId: article.id, imageStatus, reason });
      reportIncident("blog-cover", requestId);
      return response(0, "缺少可用封面，请带有效图片重推相同标题和正文", imageStatus === "none" || imageStatus === "invalid" ? 422 : 503);
    }
    await recordSafely({ ...receipt, status: "published", imageStatus, articleId: article.id, reason: existing ? "cover-backfilled" : undefined });
    await revalidateArticle(article);
    if (process.env.VERCEL_ENV === "production") after(() => verifyBlogPublication(article.slug, requestId, !existing?.publishedAt));
    return response(1, existing ? "发布成功（已补充封面）" : imageStatus === "stored-external" ? "发布成功（封面已托管）" : "发布成功");
  } catch (error) {
    await recordSafely({ endpoint, status: "failed", classId: input.classId, titleLength: title.length, contentLength: body.length, imageStatus: input.imageUrl ? "external-omitted" : "none", reason: "database-write-failed", requestId });
    reportIncident("blog-publish", requestId);
    console.error("external-blog-webhook-failed", { requestId, error: error instanceof Error ? error.name : "unknown" });
    return response(0, "数据录入失败，请重试", 503);
  }
}

export async function POST(request: Request) {
  return publishExternalBlog(request);
}

export async function GET() {
  return response(0, "仅支持 POST 请求", 405);
}
