import assert from "node:assert/strict";
import test from "node:test";

import { markdownToSpans, normalizePageDraft } from "../src/formatting/editorial.js";

test("normalizePageDraft adds a summary callout and a default emoji", () => {
  const draft = normalizePageDraft({
    title: "Project Plan",
    summary: "High-level summary",
    profile: "document",
    blocks: [{ type: "paragraph", text: "Intro paragraph" }],
  });

  assert.equal(draft.iconEmoji, "🧭");
  assert.equal(draft.blocks[0]?.type, "callout");
  assert.equal(draft.blocks[0]?.text, "High-level summary");
});

test("markdownToSpans preserves bold, code, and links", () => {
  const spans = markdownToSpans("Use **bold** and `code` plus [docs](https://example.com).");

  assert.ok(spans.some((span) => span.bold && span.text === "bold"));
  assert.ok(spans.some((span) => span.code && span.text === "code"));
  assert.ok(spans.some((span) => span.linkUrl === "https://example.com" && span.text === "docs"));
});
