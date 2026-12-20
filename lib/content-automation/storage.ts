import { industryEditions } from "./industryEditions";
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { cache } from "react";
import { getContentArticleChannel, isThirdPartyBlogFamily, legacyThirdPartyBlogFamilies } from "@/lib/content-automation/channel";
import { expirePublishedArticles } from "./article-cache";
import { newsSql } from "@/lib/content-automation/database";
import type { ContentArticle, ContentAutomationState, ContentChannel, ContentImage, ContentQualityReport, ContentSource } from "@/types/content-automation";

const statePath = path.join(process.cwd(), "data", "content-automation", "content-state.json");
const emptyState = (): ContentAutomationState => ({ version: 1, articles: [], runs: [] });

export type ContentStore = { read(): Promise<ContentAutomationState>; write(state: ContentAutomationState): Promise<void> };

const array = <T>(value: unknown): T[] => Array.isArray(value) ? value as T[] : [];
const date = (value: unknown) => value ? new Date(String(value)).toISOString() : undefined;
export type PublishedArticleCard = Pick<ContentArticle, "id" | "slug" | "title" | "summary" | "channel" | "productFamily" | "industry" | "image" | "publishedAt" | "updatedAt">;
const cardColumns = "id, slug, title, summary, product_category, industry, images, published_at, updated_at";

function toCard(row: Record<string, unknown>): PublishedArticleCard {
  const productFamily = String(row.product_category);
  return {
    id: String(row.id), slug: String(row.slug), title: String(row.title), summary: String(row.summary),
    channel: isThirdPartyBlogFamily(productFamily) ? "blog" : "news",
    productFamily, industry: String(row.industry ?? ""), image: array<ContentImage>(row.images)[0],
    publishedAt: date(row.published_at), updatedAt: date(row.updated_at) ?? new Date().toISOString(),
  };
}

export function getArticleChannel(article: Pick<ContentArticle, "channel" | "productFamily">): ContentChannel {
  return getContentArticleChannel(article);
}

function toArticle(row: Record<string, unknown>): ContentArticle {
  const quality = row.quality_report && typeof row.quality_report === "object" ? row.quality_report as ContentQualityReport : { passed: false, checks: [], titleSimilarity: 0, bodySimilarity: 0, internalLinkCount: 0 };
  const productFamily = String(row.product_category);
  return {
    id: String(row.id), slug: String(row.slug), title: String(row.title), summary: String(row.summary), body: String(row.content),
    channel: isThirdPartyBlogFamily(productFamily) ? "blog" : "news",
    productFamily, productUrl: String(row.product_id), industry: String(row.industry),
    scenario: String(row.application_scenario), similarityKey: String(row.topic_key), sources: array<ContentSource>(row.citations),
    internalLinks: array<string>(row.internal_links), image: array<ContentImage>(row.images)[0],
    status: String(row.status) as ContentArticle["status"], createdAt: date(row.created_at) ?? new Date().toISOString(),
    updatedAt: date(row.updated_at) ?? new Date().toISOString(), publishedAt: date(row.published_at),
    discoveryStatus: row.status === "published" ? "included-in-sitemap" : "crawl-status-unknown", qualityReport: quality,
  };
}

export class FileContentStore implements ContentStore {
  async read() {
    try { return JSON.parse(await fs.readFile(statePath, "utf8")) as ContentAutomationState; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState(); throw error; }
  }
  async write(state: ContentAutomationState) {
    if (process.env.VERCEL === "1") throw new Error("File storage is not persistent on Vercel. Configure the Neon storage adapter.");
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    await fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  }
}

export class NeonContentStore implements ContentStore {
  async read(): Promise<ContentAutomationState> {
    const sql = newsSql();
    const [articles, runs] = await Promise.all([
      sql.query("SELECT * FROM news_articles ORDER BY COALESCE(published_at, created_at) DESC"),
      sql.query("SELECT idempotency_key AS id, started_at, status FROM news_runs ORDER BY started_at DESC LIMIT 120"),
    ]);
    return { version: 1, articles: articles.map((row) => toArticle(row as Record<string, unknown>)), runs: runs.map((row) => ({ id: String(row.id), startedAt: date(row.started_at) ?? new Date().toISOString(), mode: "publish", dryRun: false, result: String(row.status) })) };
  }

  async write(state: ContentAutomationState) {
    const sql = newsSql();
    let changed = false;
    try {
      for (const article of state.articles) {
        const words = article.body.trim() ? article.body.trim().split(/\s+/).length : 0;
        const channel = getArticleChannel(article);
        const storedProductFamily = channel === "blog" ? "external-blog" : article.productFamily;
        await sql.query(
          `INSERT INTO news_articles (id,slug,status,title,summary,content,word_count,character_count,product_id,product_category,industry,application_scenario,topic_key,source_ids,citations,images,internal_links,seo_title,seo_description,canonical_url,similarity_score,quality_report,published_at,created_at,updated_at)
           VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17,$18,$19,$20,$21,$22::jsonb,$23,$24,$25)
           ON CONFLICT (slug) DO UPDATE SET status=EXCLUDED.status,title=EXCLUDED.title,summary=EXCLUDED.summary,content=EXCLUDED.content,word_count=EXCLUDED.word_count,character_count=EXCLUDED.character_count,product_id=EXCLUDED.product_id,product_category=EXCLUDED.product_category,industry=EXCLUDED.industry,application_scenario=EXCLUDED.application_scenario,topic_key=EXCLUDED.topic_key,source_ids=EXCLUDED.source_ids,citations=EXCLUDED.citations,images=EXCLUDED.images,internal_links=EXCLUDED.internal_links,seo_title=EXCLUDED.seo_title,seo_description=EXCLUDED.seo_description,canonical_url=EXCLUDED.canonical_url,similarity_score=EXCLUDED.similarity_score,quality_report=EXCLUDED.quality_report,published_at=EXCLUDED.published_at,updated_at=EXCLUDED.updated_at`,
          [article.id,article.slug,article.status,article.title,article.summary,article.body,words,article.body.length,article.productUrl,storedProductFamily,article.industry,article.scenario,article.similarityKey,article.sources.map((source) => source.id),JSON.stringify(article.sources),JSON.stringify(article.image ? [article.image] : []),article.internalLinks,article.title,article.summary,`https://cowinmachine.com/${channel}/${article.slug}`,article.qualityReport.bodySimilarity,JSON.stringify(article.qualityReport),article.publishedAt ?? null,article.createdAt,article.updatedAt],
        );
        changed = true;
      }
    } finally {
      // An earlier upsert may have committed even if a later row failed.
      if (changed) expirePublishedArticles();
    }
    for (const run of state.runs) {
      await sql.query("INSERT INTO news_runs (run_date,run_type,status,idempotency_key,started_at,finished_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (idempotency_key) DO NOTHING",[run.startedAt.slice(0,10),"content-automation",run.result,run.id,run.startedAt,run.startedAt]);
    }
  }
}

export function contentStore(): ContentStore {
  const adapter = process.env.CONTENT_STORAGE_ADAPTER ?? ((process.env.DATABASE_URL ?? process.env.POSTGRES_URL) ? "neon" : "file");
  if (adapter === "neon") return new NeonContentStore();
  if (adapter === "file") return new FileContentStore();
  throw new Error("Unsupported CONTENT_STORAGE_ADAPTER. Use neon in production or file for local development.");
}

const readFilePublicArticles = cache(async () => {
  const state = await new FileContentStore().read();
  return state.articles
    .filter((article) => article.status === "published")
    .sort((a,b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "") || a.slug.localeCompare(b.slug));
});

export const getPublishedArticle = cache(async (slug: string) => {
  const edition = industryEditions.find(item => item.slug === slug);
  if (edition) return edition;
  if (contentStore() instanceof FileContentStore) return (await readFilePublicArticles()).find((article) => article.slug === slug);
  const rows = await newsSql().query(
    `SELECT ${cardColumns}, content, status, product_id, application_scenario, topic_key, citations,
      internal_links, quality_report, created_at FROM news_articles WHERE slug = $1 AND status = 'published' LIMIT 1`,
    [slug],
  );
  return rows[0] ? toArticle(rows[0]) : undefined;
});

export const getPublishedArticles = cache(async (channel?: ContentChannel): Promise<PublishedArticleCard[]> => {
  if (contentStore() instanceof FileContentStore) return (await readFilePublicArticles()).filter((article) => !channel || getArticleChannel(article) === channel);
  const blogPredicate = "COALESCE(product_category, '') = ANY($1::text[])";
  const scope = channel === "blog" ? `AND ${blogPredicate}` : channel === "news" ? `AND NOT (${blogPredicate})` : "";
  const rows = await newsSql().query(
    `SELECT ${cardColumns} FROM news_articles WHERE status = 'published' ${scope} ORDER BY published_at DESC NULLS LAST, slug ASC`,
    channel ? [legacyThirdPartyBlogFamilies] : [],
  );
  const cards = rows.map(toCard);
  if (channel === "blog") return cards;
  const seen = new Set(cards.map(item => item.slug));
  return cards.concat(industryEditions.filter(item => !seen.has(item.slug))).sort((a,b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""));
});

export const getPublishedNewsArticles = () => getPublishedArticles("news");
export const getPublishedBlogArticles = () => getPublishedArticles("blog");
