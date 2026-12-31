import QuotePage, { metadata } from "../quote-results/view";

// Only the empty form is static. A URL with any prefill is rendered per request.
export { metadata };

export default function EmptyQuote() {
  return QuotePage({ searchParams: Promise.resolve({}) });
}
