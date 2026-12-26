import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import type { ContentChannel } from "@/types/content-automation";
import { publishedTag } from "./article-cache";
import { getPublishedArticle as article, getPublishedArticles as cards } from "./storage";

export { getArticleChannel } from "./storage";

// Repository articles ship with the deployment. Never reuse an earlier build's list.
// Only anonymous GETs import this module. Admin and discovery read storage directly.
const version = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA;
const enabled = !!version && process.env.VERCEL === "1" && process.env.CONTENT_STORAGE_ADAPTER !== "file"
  && !!(process.env.DATABASE_URL || process.env.POSTGRES_URL);
const policy = { tags: [publishedTag], revalidate: 900 };
const list = unstable_cache(async (channel: ContentChannel | "all") =>
  cards(channel === "all" ? undefined : channel), ["article-list", version || "local"], policy);
const detail = unstable_cache(async (slug: string) =>
  (await article(slug)) ?? null, ["article-detail", version || "local"], policy);

export const getPublishedArticles = cache((channel?: ContentChannel) =>
  enabled ? list(channel ?? "all") : cards(channel));
export const getPublishedNewsArticles = () => getPublishedArticles("news");
export const getPublishedBlogArticles = () => getPublishedArticles("blog");

export const getPublishedArticle = cache(async (slug: string) => {
  if (!enabled || !/^[a-z0-9-]{1,160}$/.test(slug)) return article(slug);
  return (await detail(slug)) ?? undefined;
});
