import { getPublishedBlogArticles } from "@/lib/content-automation/public-articles";
import { siteConfig } from "@/lib/site";

export const dynamic = "force-dynamic";
const escapeXml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function GET() {
  const articles = await getPublishedBlogArticles();
  const items = articles.map((article) => "<item><title>" + escapeXml(article.title) + "</title><link>" + siteConfig.siteUrl + "/blog/" + article.slug + "</link><guid isPermaLink=\"true\">" + siteConfig.siteUrl + "/blog/" + article.slug + "</guid><pubDate>" + new Date(article.publishedAt ?? article.updatedAt).toUTCString() + "</pubDate><description>" + escapeXml(article.summary) + "</description>" + (article.image ? '<media:thumbnail url="' + escapeXml(new URL(article.image.src, siteConfig.siteUrl).href) + '"/>' : "") + "</item>").join("");
  const xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><rss xmlns:media=\"http://search.yahoo.com/mrss/\" version=\"2.0\"><channel><title>" + escapeXml(siteConfig.brandName) + " Blog</title><link>" + siteConfig.siteUrl + "/blog</link><description>Practical equipment guidance and application notes.</description>" + items + "</channel></rss>";
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=0, must-revalidate" } });
}
