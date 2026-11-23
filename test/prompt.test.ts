import assert from "node:assert/strict"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { promptFor } from "../src/prompt.ts"
import { previewParts } from "../src/server.ts"

test("matches prompt files dynamically and respects agent system prompts", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "prompt-test-"))
  const previous = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = dir
  try {
    assert.equal(await promptFor("gpt-5"), undefined)
    const prompts = path.join(dir, "prompts")
    await mkdir(prompts)
    await writeFile(path.join(prompts, "gpt.txt"), "  generic\n")
    await writeFile(path.join(prompts, "gpt-astra.txt"), "astra")
    await writeFile(path.join(prompts, "GPT-ASTRA-PLUS.TXT"), "exact")
    assert.deepEqual(await promptFor("gpt-astra-plus"), { file: "GPT-ASTRA-PLUS.TXT", text: "exact" })
    assert.deepEqual(await promptFor("GPT-ASTRA-other"), { file: "gpt-astra.txt", text: "astra" })
    assert.deepEqual(await promptFor("gpt-5"), { file: "gpt.txt", text: "generic" })
    assert.equal(await promptFor("gpt-5", "agent prompt"), undefined)
    await writeFile(path.join(prompts, "gpt-astra.txt"), " \n ")
    assert.deepEqual(await promptFor("gpt-astra-other"), { file: "gpt.txt", text: "generic" })
    await writeFile(path.join(prompts, "claude.md"), "wrong extension")
    await writeFile(path.join(prompts, ".claude.txt"), "hidden")
    await mkdir(path.join(prompts, "claude-trial.txt"))
    assert.equal(await promptFor("claude"), undefined)
    await writeFile(path.join(prompts, "ClAuDe.TxT"), "claude prompt")
    assert.deepEqual(await promptFor("CLAUDE-trial"), { file: "ClAuDe.TxT", text: "claude prompt" })
    assert.equal(await promptFor("unmatched"), undefined)
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test("preview labels sources and preserves instruction metadata even when text differs", () => {
  const parts = [
    { text: "system" },
    { text: "# Your Model\nmodel" },
    { text: "rewritten", metadata: { experimental: { instructions: [{ key: "core/date", text: "original" }] } } },
    { text: "malformed", metadata: { experimental: { instructions: [{ key: 123 }] } } },
    { text: "other" },
  ].map((part) => ({ ...part, type: "text" as const }))
  assert.deepEqual(previewParts(parts, "gpt.txt"), [
    { text: "system", source: "prompts/gpt.txt" },
    { text: "# Your Model\nmodel", source: "model identity" },
    { text: "rewritten", source: "instructions", items: [{ key: "core/date", text: "original" }] },
    { text: "malformed", source: "instructions" },
    { text: "other", source: "plugin" },
  ])
  assert.equal(previewParts(parts)[0].source, "built-in default")
  assert.equal(previewParts(parts, undefined, "agent")[0].source, "agent system")
})
