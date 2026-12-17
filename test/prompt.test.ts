import assert from "node:assert/strict"
import { test } from "node:test"
import { previewParts } from "../src/server.ts"

test("preview labels sources and preserves instruction metadata even when text differs", () => {
  const parts = [
    { text: "system" },
    { text: "# Your Model\nmodel" },
    { text: "rewritten", metadata: { experimental: { instructions: [{ key: "core/date", text: "original" }] } } },
    { text: "malformed", metadata: { experimental: { instructions: [{ key: 123 }] } } },
    { text: "other" },
  ].map((part) => ({ ...part, type: "text" as const }))
  assert.deepEqual(previewParts(parts), [
    { text: "system", source: "built-in default" },
    { text: "# Your Model\nmodel", source: "model identity" },
    { text: "rewritten", source: "instructions", items: [{ key: "core/date", text: "original" }] },
    { text: "malformed", source: "instructions" },
    { text: "other", source: "plugin" },
  ])
  assert.equal(previewParts(parts, "agent")[0].source, "agent system")
  assert.equal(previewParts(parts, undefined, "gpt-5")[0].source, "built-in default (gpt.txt)")
  assert.equal(previewParts(parts, undefined, "GPT-Astra-1")[0].source, "built-in default (gpt-astra.txt)")
  assert.equal(previewParts(parts, undefined, "claude-sonnet-5-5")[0].source, "built-in default (+ anthropic.txt)")
})
