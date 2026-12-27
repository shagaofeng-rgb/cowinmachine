import "server-only";

import { createHash } from "node:crypto";
import sharp from "sharp";
import { put } from "@vercel/blob";
import {
  externalBlogImageExtension,
  MAX_EXTERNAL_BLOG_IMAGE_BYTES,
  normalizeExternalBlogImageMimeType,
  validateExternalBlogImageUrl,
} from "@/lib/content-automation/external-blog-image-policy";
import type { ContentImage } from "@/types/content-automation";

export type ExternalBlogImageStoreStatus = "local-authorized" | "stored-external" | "external-omitted" | "invalid" | "storage-unavailable";

type StoreExternalBlogImageInput = {
  imageUrl: string;
  title: string;
  digest: string;
  sourcePage?: string;
  duplicate?: (digest: string, sourceUrl: string) => Promise<boolean>;
};

type StoreExternalBlogImageResult = {
  status: ExternalBlogImageStoreStatus;
  image?: ContentImage;
  reason?: string;
};

async function readImageBody(response: Response) {
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_EXTERNAL_BLOG_IMAGE_BYTES) {
    throw new Error("image-too-large");
  }

  if (!response.body) throw new Error("image-response-empty");

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > MAX_EXTERNAL_BLOG_IMAGE_BYTES) {
      await reader.cancel();
      throw new Error("image-too-large");
    }
    chunks.push(value);
  }
  const image = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    image.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return image.buffer;
}

export async function storeExternalBlogImage(input: StoreExternalBlogImageInput): Promise<StoreExternalBlogImageResult> {
  const source = validateExternalBlogImageUrl(input.imageUrl);
  if (!source) return { status: "invalid", reason: "image-url-not-allowed" };

  if (/(^|\.)cowinmachine\.com\.?$/i.test(source.hostname) ||
      (source.hostname.endsWith(".blob.vercel-storage.com") && source.pathname.startsWith("/external-blog/"))) {
    return { status: "invalid", reason: "dedicated-cover-required" };
  }

  const hasBlobToken = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
  const hasVercelOidc = Boolean(process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN);
  if (!hasBlobToken && !hasVercelOidc) {
    return { status: "storage-unavailable", reason: "blob-storage-not-configured" };
  }

  try {
    let response: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      response = await fetch(source, {
        headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif" },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(6500),
      }).catch(() => undefined);
      if (response && response.status !== 429 && response.status < 500) break;
      await response?.body?.cancel();
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 350));
    }
    if (!response?.ok) return { status: "external-omitted", reason: "image-fetch-failed" };

    const mimeType = normalizeExternalBlogImageMimeType(response.headers.get("content-type"));
    if (!mimeType) return { status: "invalid", reason: "image-content-type-not-allowed" };

    const body = await readImageBody(response);
    const digest = createHash("sha256").update(new Uint8Array(body)).digest("hex");
    const decoded = sharp(Buffer.from(body), { limitInputPixels: 32_000_000, failOn: "error" });
    const info = await decoded.metadata().catch(() => null);
    if (!info || info.width < 100 || info.height < 100 ||
        (info.format === "heif" ? "image/avif" : "image/" + info.format) !== mimeType ||
        !await decoded.resize({ width: 160 }).toBuffer().catch(() => null)) {
      return { status: "invalid", reason: "cover-decode-failed" };
    }
    const page = validateExternalBlogImageUrl(input.sourcePage ?? "");
    const sourceUrl = source.origin + source.pathname;
    const details = {
      origin: source.origin, sourceUrl, sourcePage: page ? page.origin + page.pathname : undefined,
      width: info.width, height: info.height, mime: mimeType, bytes: body.byteLength, digest,
    };
    if (await input.duplicate?.(digest, sourceUrl)) return { status: "invalid", reason: "duplicate-cover" };
    // The same article and bytes always target one immutable URL, including concurrent retries.
    const fileDigest = digest;
    const blob = await put(`external-blog/${input.digest.slice(0, 16)}-${fileDigest}.${externalBlogImageExtension(mimeType)}`, new Blob([body], { type: mimeType }), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      abortSignal: AbortSignal.timeout(10000),
      contentType: mimeType,
      cacheControlMaxAge: 60 * 60 * 24 * 365,
      maximumSizeInBytes: MAX_EXTERNAL_BLOG_IMAGE_BYTES,
    });

    return {
      status: "stored-external",
      image: {
        ...details,
        src: blob.url,
        alt: `${input.title} - COWIN MACHINE Blog`,
        source: "user-provided",
        licenseStatus: "authorized",
      },
    };
  } catch (error) {
    const reason = error instanceof Error && error.message === "image-too-large" ? "image-too-large" : "image-storage-failed";
    return { status: "external-omitted", reason };
  }
}
