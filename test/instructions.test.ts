import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { captureInstructionSources, refreshInstructionSources } from "../src/instructions.ts"

const render = (file: string, text: string) => `Instructions from: ${file}\n${text}`

test("refreshes known files on each call without reading source-like lines inside a file", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "instructions-test-"))
  try {
    const first = path.join(dir, "AGENTS.md")
    const second = path.join(dir, "project rules.md")
    const nested = path.join(dir, "not a source.md")
    const body = `global\n\n${render(nested, "literal text")}\n`
    const remote = render("https://example.com/rules", "remote\n")
    await writeFile(first, body)
    await writeFile(second, "old\r\n")
    await writeFile(nested, "must not be shown")
    const sources = await captureInstructionSources([render(first, body), render(second, "old\r\n"), remote].join("\n\n"))

    await writeFile(second, "new\r\n")
    assert.equal(await refreshInstructionSources(sources), [render(first, body), render(second, "new\r\n"), remote].join("\n\n"))
    await rm(second)
    assert.equal(await refreshInstructionSources(sources), [render(first, body), remote].join("\n\n"))
    await writeFile(first, "")
    assert.equal(await refreshInstructionSources(sources), [render(first, ""), remote].join("\n\n"))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("refreshes a single known file even if the captured content was already stale", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "instructions-test-"))
  try {
    const file = path.join(dir, "AGENTS.md")
    await writeFile(file, "current\n")
    const sources = await captureInstructionSources(render(file, "old\n"))
    assert.equal(await refreshInstructionSources(sources), render(file, "current\n"))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
