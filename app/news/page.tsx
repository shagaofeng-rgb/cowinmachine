import NewsPage, { generateMetadata as newsMetadata } from "../news-results/view";

export const revalidate = 7200;

export function generateMetadata() {
  return newsMetadata({ searchParams: Promise.resolve({}) });
}

export default function NewsIndex() {
  return NewsPage({ searchParams: Promise.resolve({}) });
}
