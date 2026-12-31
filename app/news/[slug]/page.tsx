import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { ContentArticlePage } from "@/components/content-automation/ContentArticlePage";
import {
  getArticleChannel,
  getPublishedArticle,
  getPublishedNewsArticles,
} from "@/lib/content-automation/storage";

// Generate News on first access. Published News cards carry the expiry tag,
// including on a miss so an editor can publish a previously missing URL.
export const revalidate = 7200;
export function generateStaticParams() { return []; }

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const article = await getPublishedArticle((await params).slug);
  if (!article) return { robots: { index: false, follow: false } };
  const isBlog = getArticleChannel(article) === "blog";
  const url = (isBlog ? "/blog/" : "/news/") + article.slug;
  return {
    title: article.title,
    description: article.summary,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      title: article.title,
      description: article.summary,
      url,
      publishedTime: article.publishedAt,
      modifiedTime: article.updatedAt,
      images: article.image ? [{ url: article.image.src, alt: article.image.alt }] : undefined,
    },
    robots: { index: !isBlog, follow: true },
  };
}

export default async function NewsArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const article = await getPublishedArticle((await params).slug);
  if (!article) {
    await getPublishedNewsArticles();
    notFound();
  }
  if (getArticleChannel(article) === "blog") permanentRedirect("/blog/" + article.slug);
  const newsArticles = await getPublishedNewsArticles();
  const currentIndex = newsArticles.findIndex((item) => item.id === article.id);
  const relatedArticles = [newsArticles[currentIndex - 1], newsArticles[currentIndex + 1]]
    .filter((item): item is NonNullable<typeof item> => Boolean(item) && item.id !== article.id);
  return <ContentArticlePage article={article} relatedArticles={relatedArticles} sectionName="News" sectionPath="/news" />;
}
