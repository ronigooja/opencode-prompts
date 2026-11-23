import assert from "node:assert/strict"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { promptFor } from "../src/prompt.ts"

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
    assert.equal(await promptFor("gpt-astra-plus"), "exact")
    assert.equal(await promptFor("GPT-ASTRA-other"), "astra")
    assert.equal(await promptFor("gpt-5"), "generic")
    assert.equal(await promptFor("gpt-5", "agent prompt"), undefined)
    await writeFile(path.join(prompts, "gpt-astra.txt"), " \n ")
    assert.equal(await promptFor("gpt-astra-other"), "generic")
    await writeFile(path.join(prompts, "claude.md"), "wrong extension")
    await writeFile(path.join(prompts, ".claude.txt"), "hidden")
    await mkdir(path.join(prompts, "claude-trial.txt"))
    assert.equal(await promptFor("claude"), undefined)
    await writeFile(path.join(prompts, "ClAuDe.TxT"), "claude prompt")
    assert.equal(await promptFor("CLAUDE-trial"), "claude prompt")
    assert.equal(await promptFor("unmatched"), undefined)
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
    await rm(dir, { recursive: true, force: true })
  }
})
