import assert from "node:assert/strict"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { fileFor, promptFor } from "../src/prompt.ts"

test("selects and reads prompt files, respecting agent system prompts", async () => {
  const dir = await mkdtemp(path.join(process.cwd(), ".prompt-test-"))
  const previous = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = dir
  try {
    await mkdir(path.join(dir, "prompts"))
    assert.equal(fileFor("GPT-5"), "gpt.txt")
    assert.equal(fileFor("GPT-Astra"), "gpt-astra.txt")
    assert.equal(fileFor("claude"), undefined)
    assert.equal(await promptFor("gpt-5"), undefined)
    await writeFile(path.join(dir, "prompts", "gpt.txt"), "  custom prompt\n")
    await writeFile(path.join(dir, "prompts", "gpt-astra.txt"), "astra prompt")
    assert.equal(await promptFor("gpt-5"), "custom prompt")
    assert.equal(await promptFor("GPT-ASTRA"), "astra prompt")
    assert.equal(await promptFor("gpt-5", "agent prompt"), undefined)
    assert.equal(await promptFor("claude"), undefined)
    await writeFile(path.join(dir, "prompts", "gpt.txt"), " \n ")
    assert.equal(await promptFor("gpt-5"), undefined)
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
    await rm(dir, { recursive: true, force: true })
  }
})
