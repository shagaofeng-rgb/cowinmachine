import "server-only";
import { after } from "next/server";

type Incident = "inquiry-write" | "blog-cover" | "blog-publish" | "blog-visibility" | "database-health" | "google-discovery";

// Never forward request data, article text, contact details or exception messages.
export function reportIncident(event: Incident, requestId?: string) {
  const body = { site: "cowinmachine.com", event, requestId, time: new Date().toISOString() };
  console.error("operations-incident", body);
  const target = process.env.OPERATIONS_ALERT_WEBHOOK_URL;
  if (!target?.startsWith("https://")) return;
  after(async () => {
    const result = await fetch(target, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    if (!result?.ok) console.error("operations-alert-delivery-failed", { event });
  });
}
