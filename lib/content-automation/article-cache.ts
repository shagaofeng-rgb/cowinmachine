import "server-only";
import { revalidateTag } from "next/cache";

export const publishedTag = "cowin-published-articles-v1";

export function expirePublishedArticles() {
  // Local file jobs have no Next cache. In a Vercel request, never defer withdrawal.
  if (process.env.VERCEL === "1") revalidateTag(publishedTag, { expire: 0 });
}
