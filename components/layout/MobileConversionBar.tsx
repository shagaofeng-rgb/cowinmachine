import { QuoteLink } from "./QuoteLink";
import { whatsappHref } from "@/lib/site";

export function MobileConversionBar() {
  return <div className="mobile-conversion-bar"><a href={whatsappHref}>WhatsApp</a><QuoteLink>Get a Quote</QuoteLink></div>;
}
