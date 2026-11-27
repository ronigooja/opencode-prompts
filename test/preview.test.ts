import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import type { Preview } from "../src/rpc.ts"
import plugin from "../src/server.ts"

test("preview works on the home screen and in a session without invoking a request hook", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "preview-test-"))
  const previous = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = dir
  try {
    const workspace = path.join(dir, "workspace")
    await mkdir(workspace)
    await mkdir(path.join(dir, "prompts"))
    await writeFile(path.join(dir, "AGENTS.md"), "global rules")
    await writeFile(path.join(workspace, "AGENTS.md"), "workspace rules")
    await writeFile(path.join(dir, "prompts", "test.txt"), "model override")
    const model = { providerID: "provider", modelID: "test" }
    let preview!: (input: { sessionID?: string; model?: typeof model }) => Promise<Preview>
    const ctx = {
      location: { directory: workspace, project: { directory: workspace } },
      rpc: { register: (_: unknown, methods: { preview: typeof preview }) => { preview = methods.preview } },
      session: {
        hook: () => {},
        get: async () => ({ agent: "test-agent", model: { providerID: "provider", id: "test" } }),
        instructions: { entry: { list: async () => [{ key: "session/rules", value: "session rules" }] } },
      },
      agent: { get: async () => ({ data: { system: "agent override" } }) },
    }
    await plugin.setup(ctx as unknown as Parameters<typeof plugin.setup>[0])

    const home = await preview({ model })
    assert.equal(home.captured, false)
    assert.equal(home.kind, "partial")
    assert.equal(home.parts[0].text, "model override")
    assert.match(home.parts[1].text, /global rules[\s\S]*workspace rules/)

    await writeFile(path.join(workspace, "AGENTS.md"), "updated rules")
    const session = await preview({ sessionID: "session" })
    assert.equal(session.captured, false)
    assert.equal(session.model, "provider/test")
    assert.equal(session.parts[0].text, "agent override")
    assert.match(session.parts[1].text, /updated rules[\s\S]*session rules/)
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
    await rm(dir, { recursive: true, force: true })
  }
})
