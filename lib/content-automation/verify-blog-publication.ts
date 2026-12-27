import "server-only";
import { reportIncident } from "@/lib/operations-alert";
import { newsSql } from "./database";

export async function verifyBlogPublication(slug: string, requestId: string, checkFirstPage: boolean) {
  const path = "/blog/" + slug;
  const routes = [path, "/blog-feed.xml", "/sitemap.xml", ...(checkFirstPage ? ["/blog"] : [])];
  const check = async (route: string) => {
    const result = await fetch("https://cowinmachine.com" + route, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    const body = result?.ok ? await result.text().catch(() => "") : "";
    return body.includes(path) && (route !== path || body.includes('property="og:image"'));
  };
  let failed = routes;
  for (const delay of [800, 3200]) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    const status = await Promise.all(failed.map(check));
    failed = failed.filter((_, index) => !status[index]);
    if (!failed.length) break;
  }
  if (failed.length) reportIncident("blog-visibility", requestId);
  await newsSql().query(
    "UPDATE inbound_blog_webhook_events SET reason=concat_ws(':',reason,$2::text) WHERE request_id=$1::uuid AND status='published'",
    [requestId, failed.length ? "visibility-check-failed " + failed.join(", ") : "visibility-confirmed"],
  ).catch(() => console.error("blog-visibility-log-failed", { requestId }));
}
