"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { AnalyticsEventName, AnalyticsEventPayload } from "@/types/admin-operations";

const consentKey = "cw_analytics_consent";
const visitorKey = "cw_visitor_id";
const sessionKey = "cw_session_id";
const settingsEvent = "cowin:analytics-settings";

function id() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}-cw`;
}

function readCookie(name: string) {
  return document.cookie.split("; ").find((part) => part.startsWith(`${name}=`))?.split("=").slice(1).join("=") ?? "";
}

function writeCookie(name: string, value: string, maxAge: number) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; SameSite=Lax; Secure`;
}

function analyticsIds() {
  let visitorId = readCookie(visitorKey);
  if (!visitorId) {
    visitorId = id();
    writeCookie(visitorKey, visitorId, 60 * 60 * 24 * 180);
  }
  let sessionId = sessionStorage.getItem(sessionKey);
  if (!sessionId) {
    sessionId = id();
    sessionStorage.setItem(sessionKey, sessionId);
  }
  return { visitorId, sessionId };
}

function productFromPath(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "products") return {};
  return { productCategory: parts[1], productSlug: parts[2] };
}

function cleanReferrer() {
  if (!document.referrer) return undefined;
  try { return new URL(document.referrer).origin; } catch { return undefined; }
}

function send(eventName: AnalyticsEventName, pathname: string, metadata?: Record<string, string | number | boolean>) {
  if (readCookie(consentKey) !== "granted") return;
  let ids: ReturnType<typeof analyticsIds>;
  try { ids = analyticsIds(); } catch { return; }
  const url = new URL(window.location.href);
  const utm = Object.fromEntries([...url.searchParams.entries()].filter(([key]) => /^utm_(source|medium|campaign|term|content|id)$/.test(key)).slice(0, 6));
  const payload: AnalyticsEventPayload = {
    eventId: id(), ...ids, eventName, pagePath: pathname, pageTitle: url.searchParams.has("q") ? "Catalog search" : document.title,
    referrer: cleanReferrer(), language: navigator.language, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    screen: `${window.screen.width}x${window.screen.height}`, ...productFromPath(pathname), metadata, utm,
  };
  void fetch("/api/analytics/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), keepalive: true }).catch(() => undefined);
}

export function trackAnalyticsEvent(eventName: AnalyticsEventName, metadata?: Record<string, string | number | boolean>) {
  if (typeof window === "undefined") return;
  send(eventName, window.location.pathname, metadata);
}

export function getAnalyticsRequestHeaders(): Record<string, string> {
  if (typeof window === "undefined" || readCookie(consentKey) !== "granted") return {};
  try {
    const { visitorId, sessionId } = analyticsIds();
    return { "x-cowin-visitor-id": visitorId, "x-cowin-session-id": sessionId };
  } catch { return {}; }
}

export function AnalyticsSettingsButton() {
  return <button type="button" className="footer-privacy-button" onClick={() => window.dispatchEvent(new Event(settingsEvent))}>Analytics settings</button>;
}

export function AnalyticsTracker() {
  const query = useSearchParams();
  const notice = useRef<HTMLElement>(null);
  const pathname = usePathname();
  const [consent, setConsent] = useState<"loading" | "pending" | "granted" | "rejected">("loading");
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const value = readCookie(consentKey);
    const timer = window.setTimeout(() => {
      setConsent(value === "granted" || value === "rejected" ? value : "pending");
    }, 0);
    const openSettings = () => setSettingsOpen(true);
    window.addEventListener(settingsEvent, openSettings);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(settingsEvent, openSettings);
    };
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    const trigger = document.activeElement;
    notice.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSettingsOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [settingsOpen]);

  useEffect(() => {
    if (consent === "granted") {
      const page = Number(query.get("page"));
      const filters = {
        page: Number.isSafeInteger(page) && page > 0 ? page : 1,
        search: Boolean(query.get("q")?.trim()),
        family: query.has("family") || query.has("category") || query.has("industry") || query.has("topic"),
      };
      send("page_view", pathname, filters);
      if (/^\/products\/[^/]+$/.test(pathname)) send("category_view", pathname);
      if ((pathname.startsWith("/products") || pathname === "/news" || pathname === "/blog")
          && (filters.search || filters.family || filters.page > 1)) send("filter_used", pathname, filters);
      if (pathname.startsWith("/products/") && pathname.split("/").filter(Boolean).length === 3) send("product_view", pathname);
      if (pathname.startsWith("/news/") && pathname !== "/news") send("news_view", pathname);
    }
  }, [consent, pathname, query]);

  useEffect(() => {
    if (consent !== "granted") return;
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest("a");
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      if (href.includes("wa.me")) send("whatsapp_click", pathname);
      else if (href.startsWith("mailto:")) send("email_click", pathname);
      else if (href.includes("request-a-quote") || /quote/i.test(anchor.textContent ?? "")) send("quote_click", pathname);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [consent, pathname]);

  const choose = (value: "granted" | "rejected") => {
    writeCookie(consentKey, value, 60 * 60 * 24 * 180);
    if (value === "rejected") {
      writeCookie(visitorKey, "", 0);
      try { sessionStorage.removeItem(sessionKey); } catch { /* Storage is optional. */ }
    }
    setConsent(value);
    setSettingsOpen(false);
  };

  if (pathname.startsWith("/internal") || consent === "loading" || (consent !== "pending" && !settingsOpen)) return null;
  return <aside ref={notice} tabIndex={-1} className="analytics-consent analytics-consent-inline" aria-label="Analytics preference">
    <p><strong>Analytics preference</strong><span>Optional analytics may link visits to inquiries. You can request a quote either way.</span></p>
    <div><button className="button button-outline" onClick={() => choose("granted")}>Allow analytics</button><button className="button button-outline" onClick={() => choose("rejected")}>Essential only</button></div>
  </aside>;
}
