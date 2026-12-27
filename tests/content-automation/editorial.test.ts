import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { blogFamilyPath, presentArticle } from "../../lib/content-automation/editorial";
import { normalizeExternalBlogWebhookInput } from "../../lib/content-automation/external-blog-webhook-input";
import { validateExternalBlogImageUrl } from "../../lib/content-automation/external-blog-image-policy";

const draft = {
  slug: "top-air-compressor-brands-for-reliable-performance-6b30fd656d",
  productFamily: "external-blog", productUrl: "/products", title: "Air Compressors", summary: "Test",
  body: "## Air Compressors\n\nArticle body", updatedAt: "2026-09-01T00:00:00.000Z",
  image: undefined as import("../../types/content-automation").ContentImage | undefined,
};

test("published Blog cards and details share editorial covers without modifying incoming articles", () => {
  const item = presentArticle(draft);
  assert.equal(item.body, "Article body");
  assert.equal(item.productUrl, "/products/compressed-air-equipment");
  assert.ok(item.image && existsSync("public" + item.image.src));
  assert.equal(draft.image, undefined);
  const supplied = { ...item.image, src: "/images/uploads/original.jpg" };
  assert.deepEqual(presentArticle({ ...draft, image: supplied }).image, supplied);
  assert.equal(blogFamilyPath("Temporary power"), "/products");
  assert.equal(presentArticle({ ...draft, slug: "future-post" }).image, undefined);
});

test("publication accepts inline cover fallback but prefers explicit plugin fields", () => {
  const input = { content: '<p>Introduction</p><img alt="Photo" src="https://media.example.com/tool.jpg?w=800&amp;h=600">' };
  assert.equal(normalizeExternalBlogWebhookInput(input, new Headers()).imageUrl, "https://media.example.com/tool.jpg?w=800&h=600");
  assert.equal(normalizeExternalBlogWebhookInput({ ...input, coverUrl: "https://example.com/photo.jpg" }, new Headers()).imageUrl, "https://example.com/photo.jpg");
  for (const value of ["https://[::1]/a.jpg", "https://169.254.1.1/a.jpg", "https://localhost/a.jpg"]) {
    assert.equal(validateExternalBlogImageUrl(value), undefined);
  }
});
