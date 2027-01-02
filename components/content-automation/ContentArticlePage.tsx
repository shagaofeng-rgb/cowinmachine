import Link from "next/link";
import { ArrowLeft, ArrowRight, ArrowUpRight } from "@phosphor-icons/react/ssr";
import type { ReactNode } from "react";
import { ArticleStructuredData } from "@/components/content-automation/ArticleStructuredData";
import { EditorialDate, EditorialMedia } from "@/components/content-automation/EditorialMedia";
import { InteriorBreadcrumbs } from "@/components/interior/Interior";
import { normalizeInquiryProductUrl } from "@/lib/inquiry-context";
import { siteConfig, whatsappHref } from "@/lib/site";
import type { ContentArticle } from "@/types/content-automation";
import type { PublishedArticleCard } from "@/lib/content-automation/storage";

type ContentArticlePageProps = {
  article: ContentArticle;
  relatedArticles?: PublishedArticleCard[];
  sectionName: "News" | "Blog";
  sectionPath: "/news" | "/blog";
};

function safeArticleLink(value: string) {
  if (/^\/(?![\/\\])/.test(value)) return value;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function InlineMarkdown({ value }: { value: string }) {
  const match = value.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
  if (!match) return <>{value}</>;
  const href = safeArticleLink(match[2]);
  return href ? <a href={href}>{match[1]}</a> : <>{match[1]}</>;
}

function sectionId(index: number) {
  return `article-section-${index}`;
}

function articleLines(body: string) {
  return body.split("\n").filter((line) => line && !line.startsWith("# ") && !line.startsWith("> "));
}

function ArticleBody({ lines }: { lines: string[] }) {
  const blocks: ReactNode[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.startsWith("## ")) blocks.push(<h2 id={sectionId(index)} key={index}>{line.slice(3)}</h2>);
    else if (line.startsWith("### ")) blocks.push(<h3 key={index}>{line.slice(4)}</h3>);
    else if (line.startsWith("- ")) {
      const start = index;
      const items = [line.slice(2)];
      while (lines[index + 1]?.startsWith("- ")) items.push(lines[++index].slice(2));
      blocks.push(<ul key={start}>{items.map((item, itemIndex) => <li key={itemIndex}><InlineMarkdown value={item} /></li>)}</ul>);
    } else blocks.push(<p key={index}><InlineMarkdown value={line} /></p>);
  }

  return <div className="cw-prose">{blocks}</div>;
}

export function ContentArticlePage({ article, relatedArticles = [], sectionName, sectionPath }: ContentArticlePageProps) {
  const isBlog = sectionPath === "/blog";
  const type = isBlog ? "Equipment guide" : article.slug.startsWith("technical-brief-") ? "Technical brief" : "Industry update";
  const lines = articleLines(article.body);
  const headings = lines.flatMap((line, index) => line.startsWith("## ") ? [{ id: sectionId(index), label: line.slice(3) }] : []);
  const readingMinutes = Math.max(1, Math.ceil(article.body.trim().split(/\s+/).filter(Boolean).length / 220));
  const normalizedProductUrl = normalizeInquiryProductUrl(article.productUrl);
  const productPath = normalizedProductUrl ? new URL(normalizedProductUrl).pathname : "/products";
  const quoteHref = article.slug === "fy300-water-well-rig-250m-drilling-intervals" ? "/request-a-quote?product=FY300+Water-Well+Drilling+Rig&productUrl=%2Fproducts%2Fdrilling-equipment%2Frig-fy300-150&category=drilling-equipment&productModel=FY300&request=verified-specifications" : article.slug === "diesel-light-tower-separate-service-truck" ? "/request-a-quote?product=UGT4000PLED+Diesel+Mobile+Light+Tower&productUrl=%2Fproducts%2Fmobile-lighting-systems%2Ftower-ugt4000pled-106&category=mobile-lighting-systems&productModel=UGT4000PLED&request=verified-specifications" : article.slug === "rc-drilling-air-compressor-20-25-bar" ? "/request-a-quote?product=ZD-40%2F25+Diesel+Screw+Air+Compressor&productUrl=%2Fproducts%2Fcompressed-air-equipment%2Fair-zd-40-25-135&category=compressed-air-equipment&productModel=ZD-40&request=verified-specifications" : article.slug === "generator-load-schedule-150-kva" ? "/request-a-quote?product=BF-150KVA+Silent+Diesel+Generator+System&productUrl=%2Fproducts%2Fgenerator-systems%2Fgen-bf-150kva-144&category=generator-systems&productModel=BF-150KVA&request=verified-specifications" : article.slug === "water-well-drilling-rig-bore-diameter" ? "/request-a-quote?product=FY300+Water-Well+Drilling+Rig&productUrl=%2Fproducts%2Fdrilling-equipment%2Frig-fy300-150&category=drilling-equipment&productModel=FY300&request=verified-specifications" : article.slug === "mobile-light-tower-night-work-hours" ? "/request-a-quote?product=UST600L+Solar+Mobile+Light+Tower&productUrl=%2Fproducts%2Fmobile-lighting-systems%2Ftower-ust600l-090&category=mobile-lighting-systems&productModel=UST600L" : productPath !== "/products" ? `/request-a-quote?productUrl=${encodeURIComponent(productPath)}` : "/request-a-quote";
  const sources = article.sources.flatMap((source) => {
    const href = safeArticleLink(source.url);
    return href ? [{ ...source, href }] : [];
  });

  return (
    <div className="cw-interior">
      <ArticleStructuredData article={article} />
      <article className={`cw-article ${isBlog ? "cw-article-blog" : "cw-article-news"}`}>
        <header className="cw-article-header">
          <div className="cw-wrap">
            <InteriorBreadcrumbs items={[{ label: sectionName, href: sectionPath }, { label: type }]} />
            <div className="cw-title cw-article-title">
              <p className="cw-kicker">{type}{article.industry && article.industry !== type ? ` / ${article.industry}` : ""}</p>
              <h1>{article.title}</h1>
              {article.summary && <p>{article.summary}</p>}
              <div className="cw-editorial-meta cw-article-dates">
                <span>{isBlog ? "Contributed article published by" : "By"} {siteConfig.brandName}</span>
                {article.publishedAt && <span>Published <EditorialDate value={article.publishedAt} long /></span>}
                {article.updatedAt && article.updatedAt.slice(0, 10) !== article.publishedAt?.slice(0, 10) && <span>Updated <EditorialDate value={article.updatedAt} long /></span>}
                <span>{readingMinutes} min read</span>
              </div>
            </div>
          </div>
        </header>
        <div className={`cw-wrap cw-article-layout${headings.length >= 3 ? " cw-article-with-outline" : ""}`}>
          {headings.length >= 3 && (
            <aside className="cw-article-outline">
              <details open>
                <summary>In this article</summary>
                <nav aria-label="Article outline"><ol>{headings.map(({ id, label }) => <li key={id}><a href={`#${id}`}>{label}</a></li>)}</ol></nav>
              </details>
            </aside>
          )}
          <div className="cw-article-main">
            {article.image && <EditorialMedia image={article.image} channel={sectionPath} sizes="(max-width: 760px) 92vw, 760px" eager />}
            <ArticleBody lines={lines} />
            {isBlog && productPath === "/products/compressed-air-equipment" && <section className="cw-article-sources">
              <h2>Check the air requirement</h2>
              <p>Compare pressure and delivery at the same operating point. Confirm the available power supply and daily running hours before selecting equipment.</p>
              <ul>
                <li><Link className="cw-link" href="/products/compressed-air-equipment/air-zd10lg-8-122">ZD10LG-8: 0.8 MPa catalog pressure</Link></li>
                <li><Link className="cw-link" href="/products/compressed-air-equipment/air-kylc-18-129">KYLC-18: 13 bar and 18.5 m³/min catalog delivery</Link></li>
              </ul>
            </section>}
            {sources.length > 0 && <section className="cw-article-sources"><h2>Sources</h2><ul>{sources.map((source) => <li key={source.id}><a className="cw-link" href={source.href} rel="noreferrer">{source.name}<ArrowUpRight size={15} aria-hidden="true" /></a></li>)}</ul></section>}
            <section className="cw-article-cta">
              <h2>Discuss your equipment requirements</h2>
              <div>
                <Link className="cw-btn cw-btn-primary" href={quoteHref}>{article.slug === "fy300-water-well-rig-250m-drilling-intervals" ? "Review the FY300 drilling schedule" : article.slug === "diesel-light-tower-separate-service-truck" ? "Request the tower dimensions" : article.slug === "rc-drilling-air-compressor-20-25-bar" ? "Check the ZD-40/25 air duty" : article.slug === "generator-load-schedule-150-kva" ? "Check the BF-150KVA against your load" : article.slug === "water-well-drilling-rig-bore-diameter" ? "Request an FY300 site review" : article.slug === "mobile-light-tower-night-work-hours" ? "Request a UST600L quote" : "Request a quote"} <ArrowRight size={17} aria-hidden="true" /></Link>
                <Link className="cw-btn cw-btn-outline" href={productPath}>{productPath === "/products" ? "Browse equipment" : "View related equipment"}</Link>
                <a className="cw-link" href={whatsappHref}>WhatsApp</a>
              </div>
            </section>
            <Link className="cw-link cw-article-back" href={sectionPath}><ArrowLeft size={16} aria-hidden="true" />Back to {sectionName}</Link>
          </div>
        </div>
      </article>
      {relatedArticles.length > 0 && <section className="cw-section cw-section-muted">
        <div className="cw-wrap">
          <div className="cw-section-title"><h2>{isBlog ? "More equipment guides" : "More industry updates"}</h2></div>
          <ul className="cw-related-articles">
            {relatedArticles.map((related) => <li key={related.id}>
              <Link href={`${sectionPath}/${related.slug}`}><span><EditorialDate value={related.publishedAt} /><strong>{related.title}</strong></span><ArrowRight size={18} aria-hidden="true" /></Link>
            </li>)}
          </ul>
        </div>
      </section>}
    </div>
  );
}
