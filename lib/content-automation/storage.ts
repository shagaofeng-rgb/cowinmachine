import { industryEditions } from "./industryEditions";
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { presentArticle } from "./editorial";
import { cache } from "react";
import { revalidateTag, unstable_cache } from "next/cache";
import { getContentArticleChannel, isThirdPartyBlogFamily, legacyThirdPartyBlogFamilies } from "@/lib/content-automation/channel";
import { newsSql } from "@/lib/content-automation/database";
import type { ContentArticle, ContentAutomationState, ContentChannel, ContentImage, ContentQualityReport, ContentSource } from "@/types/content-automation";

const statePath = path.join(process.cwd(), "data", "content-automation", "content-state.json");
const emptyState = (): ContentAutomationState => ({ version: 1, articles: [], runs: [] });

type BlogStore = {
  coverUsed: (digest: string, url: string, articleKey: string) => Promise<boolean>;
  findBlog: (keys: string[]) => Promise<ContentArticle | undefined>;
  saveBlog: (article: ContentArticle) => Promise<boolean>;
};
export type ContentStore = BlogStore & { read(): Promise<ContentAutomationState>; write(state: ContentAutomationState): Promise<void> };

const array = <T>(value: unknown): T[] => Array.isArray(value) ? value as T[] : [];
const date = (value: unknown) => value ? new Date(String(value)).toISOString() : undefined;
export type PublishedArticleCard = Pick<ContentArticle, "id" | "slug" | "title" | "summary" | "channel" | "productFamily" | "industry" | "image" | "publishedAt" | "updatedAt"> & { edition?: boolean; failures?: string[] };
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

let fileQueue = Promise.resolve();
export class FileContentStore implements ContentStore {
  async coverUsed(digest: string, url: string, articleKey: string) {
    return (await this.read()).articles.some((item) => item.similarityKey !== articleKey &&
      (item.image?.digest === digest || item.image?.src === url));
  }

  async findBlog(keys: string[]) {
    return (await this.read()).articles.find((article) => getArticleChannel(article) === "blog" && keys.includes(article.similarityKey));
  }

  async saveBlog(article: ContentArticle) {
    const save = fileQueue.then(async () => {
      const state = await this.read();
      const current = state.articles.find((other) => other.slug === article.slug);
      if (current) {
        if (current.id !== article.id || current.image || !article.image || current.status !== "pending-review" && current.status !== "published") return false;
        Object.assign(current, article);
      } else state.articles.unshift(article);
      if (article.status === "published" && !state.runs.some((run) => run.id === "external-blog-" + article.id)) {
        state.runs.push({ id: "external-blog-" + article.id, startedAt: article.updatedAt, mode: "publish", dryRun: false, result: "published:blog" });
      }
      await this.write(state);
      return true;
    });
    fileQueue = save.then(() => undefined, () => undefined);
    return save;
  }

  async read() {
    try { return JSON.parse(await fs.readFile(statePath, "utf8")) as ContentAutomationState; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState(); throw error; }
  }
  async write(state: ContentAutomationState) {
    if (process.env.VERCEL === "1") throw new Error("File storage is not persistent on Vercel. Configure the Neon storage adapter.");
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    const temporary = statePath + "." + randomUUID();
    await fs.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    await fs.rename(temporary, statePath);
  }
}

export class NeonContentStore implements ContentStore {
  async coverUsed(digest: string, url: string, articleKey: string) {
    const rows = await newsSql().query(
      "SELECT 1 FROM news_articles WHERE topic_key <> $3 AND (images->0->>'digest'=$1 OR images->0->>'src'=$2) LIMIT 1",
      [digest, url, articleKey],
    );
    return rows.length > 0;
  }

  async findBlog(keys: string[]) {
    const [row] = await newsSql().query(
      "SELECT * FROM news_articles WHERE topic_key = ANY($1::text[]) AND product_category = ANY($2::text[]) ORDER BY published_at DESC NULLS LAST LIMIT 1",
      [keys, legacyThirdPartyBlogFamilies],
    );
    return row ? toArticle(row) : undefined;
  }

  async saveBlog(article: ContentArticle) {
    // A single statement makes the first publication and its run atomic. Replays can only fill an empty cover.
    const rows = await newsSql().query(
      `WITH saved AS (
         INSERT INTO news_articles (id,slug,status,title,summary,content,word_count,character_count,product_id,product_category,industry,application_scenario,topic_key,source_ids,citations,images,internal_links,seo_title,seo_description,canonical_url,similarity_score,quality_report,published_at,created_at,updated_at)
         VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,'external-blog',$10,$11,$12,'[]'::jsonb,'[]'::jsonb,$13::jsonb,$14,$4,$5,$15,0,$16::jsonb,$17,$18,$19)
         ON CONFLICT (slug) DO UPDATE SET images=EXCLUDED.images,quality_report=EXCLUDED.quality_report,
           status='published',updated_at=EXCLUDED.updated_at,published_at=COALESCE(news_articles.published_at,EXCLUDED.published_at)
         WHERE news_articles.id=EXCLUDED.id AND news_articles.topic_key=EXCLUDED.topic_key
           AND news_articles.status IN ('pending-review','published') AND news_articles.images='[]'::jsonb
           AND EXCLUDED.status='published' AND jsonb_array_length(EXCLUDED.images)>0
         RETURNING id, status, published_at
       ), logged AS (
         INSERT INTO news_runs (run_date,run_type,status,idempotency_key,started_at,finished_at)
         SELECT (published_at AT TIME ZONE 'UTC')::date,'content-automation','published:blog','external-blog-' || id::text,published_at,published_at
         FROM saved WHERE status='published' AND published_at=$19::timestamptz
         ON CONFLICT (idempotency_key) DO NOTHING
       ) SELECT id FROM saved`,
      [article.id, article.slug, article.status, article.title, article.summary, article.body, article.body.split(/\s+/).length,
        article.body.length, article.productUrl, article.industry, article.scenario, article.similarityKey,
        JSON.stringify(article.image ? [article.image] : []), article.internalLinks, "https://cowinmachine.com/blog/" + article.slug,
        JSON.stringify(article.qualityReport), article.publishedAt ?? null, article.createdAt, article.updatedAt],
    );
    if (rows.length === 1) expirePublicArticles();
    return rows.length === 1;
  }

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
    }
    if (state.articles.length > 0) expirePublicArticles();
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

// Only cache the public Neon projection. Admin date ranges and local files are live.
const publicArticleTag = "cowinmachine:published-articles:v1";
const publicArticleOptions = { revalidate: 7200, tags: [publicArticleTag] };

export function expirePublicArticles() {
  revalidateTag(publicArticleTag, { expire: 0 });
}

const readPublicArticle = unstable_cache(async (slug: string) => {
  const rows = await newsSql().query(
    `SELECT ${cardColumns}, content, status, product_id, application_scenario, topic_key, citations,
      internal_links, quality_report, created_at FROM news_articles WHERE slug = $1 AND status = 'published' LIMIT 1`,
    [slug],
  );
  return rows[0] ? presentArticle(toArticle(rows[0])) : null;
}, [publicArticleTag, "detail"], publicArticleOptions);

export const getPublishedArticle = cache(async (slug: string) => {
  const edition = industryEditions.find(item => item.slug === slug);
  if (edition?.status === "published") return edition;
  if (contentStore() instanceof FileContentStore) {
    const article = (await readFilePublicArticles()).find((item) => item.slug === slug);
    return article && presentArticle(article);
  }
  return (await readPublicArticle(slug)) ?? undefined;
});

type PublicationRange = { start: string; end: string };

async function readCards(channel?: ContentChannel, range?: PublicationRange): Promise<PublishedArticleCard[]> {
  const fields = range ? cardColumns + ",quality_report->'checks' AS checks" : cardColumns;
  const rows = await newsSql().query(
    `SELECT ${fields} FROM news_articles WHERE status='published'
     AND ($1::text IS NULL OR (COALESCE(product_category, '') = ANY($2::text[])) = ($1='blog'))
     ${range ? "AND published_at >= $3 AND published_at < $4" : ""}`,
    [channel ?? null, legacyThirdPartyBlogFamilies, ...(range ? [range.start, range.end] : [])],
  );
  return rows.map((row) => ({
    ...toCard(row), failures: array<ContentQualityReport["checks"][number]>(row.checks).filter((check) => !check.passed).map((check) => check.name),
  }));
}

const readPublicCards = unstable_cache(
  (channel: ContentChannel | null) => readCards(channel ?? undefined),
  [publicArticleTag, "cards"],
  publicArticleOptions,
);

export const getPublishedArticles = cache(async (channel?: ContentChannel, range?: PublicationRange): Promise<PublishedArticleCard[]> => {
  let cards: PublishedArticleCard[];
  if (contentStore() instanceof FileContentStore) {
    cards = (await readFilePublicArticles()).map((item) => ({
      ...item, failures: item.qualityReport.checks.filter((check) => !check.passed).map((check) => check.name),
    }));
  } else {
    cards = range ? await readCards(channel, range) : await readPublicCards(channel ?? null);
  }
  const bySlug = new Map(cards.map((article) => [article.slug, presentArticle(article)]));
  for (const item of industryEditions) {
    if (item.status === "published") bySlug.set(item.slug, { ...item, edition: true });
  }
  return [...bySlug.values()].filter((item) => {
    if (channel && getArticleChannel(item) !== channel) return false;
    const time = Date.parse(item.publishedAt ?? "");
    return !range || time >= Date.parse(range.start) && time < Date.parse(range.end);
  }).sort((a, b) => Date.parse(b.publishedAt ?? "") - Date.parse(a.publishedAt ?? "") || a.slug.localeCompare(b.slug));
});

export async function pendingBlogCovers() {
  if (contentStore() instanceof FileContentStore) {
    return (await new FileContentStore().read()).articles.filter((item) => item.status === "pending-review" && !item.image && getArticleChannel(item) === "blog").slice(0, 20);
  }
  return (await newsSql().query(
    `SELECT ${cardColumns} FROM news_articles WHERE status='pending-review' AND product_category='external-blog'
     AND images='[]'::jsonb ORDER BY updated_at DESC LIMIT 20`,
  )).map(toCard);
}

export const getPublishedNewsArticles = () => getPublishedArticles("news");
export const getPublishedBlogArticles = () => getPublishedArticles("blog");
