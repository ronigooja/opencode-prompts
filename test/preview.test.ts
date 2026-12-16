import assert from "node:assert/strict"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { renderEnvironment } from "../src/core-refresh.ts"
import type { Preview } from "../src/rpc.ts"
import plugin from "../src/server.ts"

test("preview stays empty until the session has a primary outbound request", async () => {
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
    const hooks = new Map<string, (event: unknown) => Promise<void>>()
    let reads = 0
    let preview!: (input: { sessionID?: string; model?: typeof model }) => Promise<Preview>
    const ctx = {
      location: { directory: workspace, project: { directory: workspace } },
      rpc: { register: (_: unknown, methods: { preview: typeof preview }) => { preview = methods.preview } },
      session: {
        hook: (key: string, run: (event: unknown) => Promise<void>) => { hooks.set(key, run) },
        get: async ({ sessionID }: { sessionID: string }) => { reads++; return { agent: sessionID === "file-session" ? "file-agent" : "test-agent", model: { providerID: "provider", id: "test" } } },
        context: async () => [],
        instructions: { entry: { list: async () => [{ key: "rules", value: "session rules" }] } },
      },
      agent: { get: async ({ agentID }: { agentID: string }) => ({ data: agentID === "file-agent" ? {} : { system: "agent override" } }) },
    }
    await plugin.setup(ctx as unknown as Parameters<typeof plugin.setup>[0])

    const sessionID = "session"
    const noRequest = { captured: false, kind: "no-request", model: "", parts: [] }
    assert.deepEqual(await preview({ model }), noRequest)
    assert.deepEqual(await preview({ sessionID }), noRequest)
    const event = { sessionID, agent: "test-agent", model: { providerID: "provider", id: "test" } }
    await hooks.get("context")!({ ...event, system: [{ text: "agent override" }] })
    const frame = JSON.stringify({ type: "response.create", instructions: "agent override" })
    await hooks.get("experimental.ws.send")!({ ...event, frame, kind: "title" })
    assert.deepEqual(await preview({ sessionID }), noRequest)
    assert.equal(reads, 0)
    await hooks.get("experimental.ws.send")!({ ...event, frame, kind: "primary" })
    assert.deepEqual(await preview({ model }), noRequest)
    assert.deepEqual(await preview({ sessionID: "another session" }), noRequest)

    await writeFile(path.join(workspace, "AGENTS.md"), "updated rules")
    const session = await preview({ sessionID })
    assert.equal(session.captured, true)
    assert.deepEqual(session, JSON.parse(JSON.stringify(session)))
    assert.equal(session.model, "provider/test")
    assert.equal(session.parts[0].text, "agent override")
    assert.match(session.parts[1].text, /updated rules[\s\S]*session rules/)

    const system = [{ type: "text", text: "original", metadata: { keep: true } }]
    const native = { ...event, sessionID: "file-session", agent: "file-agent" }
    await hooks.get("context")!({ ...native, system })
    assert.deepEqual(system[0], { type: "text", text: "original", metadata: { keep: true } })
    await hooks.get("experimental.ws.send")!({ ...native, kind: "primary", frame: JSON.stringify({ type: "response.create", instructions: "original" }) })
    assert.deepEqual((await preview({ sessionID: native.sessionID })).parts[0], { source: "built-in default", text: "original", captured: true })
    const switched = await preview({ sessionID: native.sessionID, model: { ...model, modelID: "other" } })
    assert.deepEqual(switched.parts[0], { source: "built-in default", text: "", verification: "unverified" })
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test("captures tools from HTTP and WebSocket independently of system prompt verification", async () => {
  const hooks = new Map<string, (event: unknown) => Promise<void>>()
  const model = { providerID: "provider", id: "test" }
  let preview!: (input: { sessionID: string }) => Promise<Preview>
  const ctx = {
    location: { directory: "/tmp", project: { directory: "/tmp" } },
    rpc: { register: (_: unknown, methods: { preview: typeof preview }) => { preview = methods.preview } },
    session: {
      hook: (key: string, run: (event: unknown) => Promise<void>) => { hooks.set(key, run) },
      get: async () => ({ agent: "build", model }),
      context: async () => [],
      instructions: { entry: { list: async () => [] } },
    },
    agent: { get: async () => ({ data: { system: "base" } }) },
  }
  await plugin.setup(ctx as unknown as Parameters<typeof plugin.setup>[0])
  const event = { sessionID: "tools", agent: "build", model, kind: "primary" }
  const input = { type: "object" }
  const tools = { read: { description: "Read", input }, missing: { description: "Absent", input } }
  await hooks.get("context")!({ ...event, system: [{ text: "base" }], tools })
  tools.read.description = "Mutated after capture"
  const wire = { type: "function", name: "read", description: "Read", parameters: input }
  const request = new Request("https://example.test/v1/responses", { method: "POST", body: JSON.stringify({ tools: [wire] }) })
  await hooks.get("http.request")!({ ...event, request })
  assert.equal(request.bodyUsed, false)
  const toolPart = async () => (await preview(event)).parts.find(({ source }) => source === "tools")
  assert.deepEqual((await toolPart())?.items?.map(({ key, verification }) => [key, verification]), [
    ["read", undefined], ["missing", "not-in-request"],
  ])
  assert.deepEqual(JSON.parse((await toolPart())!.items![0].requestText!), wire)

  await hooks.get("experimental.ws.send")!({ ...event, frame: JSON.stringify({ type: "response.create", tools: [
    { ...wire, name: "extra" }, { ...wire, description: "Changed" },
  ] }) })
  assert.deepEqual((await toolPart())?.items?.map(({ key, verification }) => [key, verification]), [
    ["read", "different"], ["missing", "not-in-request"], ["extra", "from-request"],
  ])

  await hooks.get("experimental.ws.send")!({ ...event, frame: "not JSON" })
  assert.deepEqual((await toolPart())?.items?.map(({ verification }) => verification), ["unverified", "unverified"])
  await hooks.get("experimental.ws.send")!({ ...event, model: { ...model, id: "other" }, frame: JSON.stringify({
    type: "response.create", tools: [wire],
  }) })
  assert.deepEqual((await toolPart())?.items?.map(({ key, verification }) => [key, verification]), [["read", "from-request"]])
})

test("refreshes environment and built-in worktree guidance against the latest exit capture", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "preview-environment-"))
  const previous = process.env.TMPDIR
  process.env.TMPDIR = dir
  try {
    const tmp = path.join(dir, "opencode")
    await mkdir(tmp)
    const approved = await realpath(tmp)
    const location = { directory: dir, project: { directory: dir } }
    const hooks = new Map<string, (event: unknown) => Promise<void>>()
    let preview!: (input: { sessionID: string }) => Promise<Preview>
    let provider: string | undefined = "git"
    let permissions: { action: string; resource: string; effect: string }[] = []
    const model = { providerID: "provider", id: "test" }
    const ctx = {
      location,
      vcs: { get: async () => ({ data: { provider } }) },
      tool: { list: async () => [{ id: "opencode_session_move" }] },
      rpc: { register: (_: unknown, methods: { preview: typeof preview }) => { preview = methods.preview } },
      session: {
        hook: (key: string, run: (event: unknown) => Promise<void>) => { hooks.set(key, run) },
        get: async () => ({ agent: "build", permissions, model }),
        context: async () => [{ id: "first", type: "user" }],
        instructions: { entry: { list: async () => [] } },
      },
      agent: { get: async () => ({ data: { system: "base", permissions: [] } }) },
    }
    await plugin.setup(ctx as unknown as Parameters<typeof plugin.setup>[0])
    const sessionID = "test"
    const worktree = { text: "When you create a worktree outside the current working directory and intend to use it as your primary working directory, consider using `execute` to call `tools.opencode.session.move` and make the worktree the session's working directory." }
    const environment = { key: "core/environment", text: renderEnvironment(location, true, approved) }
    const codeMode = { key: "core/codemode", text: "captured catalog" }
    const items = [environment, codeMode]
    const instructions = items.map(({ text }) => text).join("\n\n")
    const event = { sessionID, model, agent: "build", kind: "primary" }
    await hooks.get("context")!({ ...event, system: [
      { text: "base" }, { text: instructions, metadata: { experimental: { instructions: items } } }, { text: worktree.text },
    ] })
    await hooks.get("experimental.ws.send")!({ ...event, frame: JSON.stringify({ type: "response.create", instructions: `base\n\n${instructions}\n\n${worktree.text}` }) })
    const item = (result: Preview, key: string) => result.parts.flatMap(({ items }) => items ?? []).find((entry) => entry.key === key)
    const matched = await preview({ sessionID })
    assert.deepEqual(item(matched, environment.key), environment)
    assert.deepEqual(item(matched, codeMode.key), { ...codeMode, captured: true })
    assert.deepEqual(matched.parts.find(({ source }) => source === "plugin"), { source: "plugin", text: worktree.text })

    provider = undefined
    permissions = [{ action: "execute", resource: "*", effect: "deny" }]
    const changed = await preview({ sessionID })
    assert.match(item(changed, environment.key)!.text, /git repo: no/)
    assert.equal(item(changed, environment.key)?.verification, "different")
    assert.deepEqual(item(changed, codeMode.key), { ...codeMode, verification: "from-request" })
    const moved = changed.parts.find(({ source }) => source === "plugin")!
    assert.match(moved.text, /opencode_session_move/)
    assert.equal(moved.verification, "different")
  } finally {
    if (previous === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test("verifies blocks against primary outbound requests and refreshes MCP and API instructions", async () => {
  type Hook = (event: unknown) => Promise<void>
  const hooks = new Map<string, Hook>()
  const render = (name: string) => `  <server name="${name}">\n    ${name} rules\n  </server>`
  const baseline = `<mcp_instructions>\n${render("browser_cli")}\n</mcp_instructions>`
  const expected = `<mcp_instructions>\n${render("agent_browser")}\n</mcp_instructions>`
  const api = '<context key="test">\nold\n</context>'
  const history: unknown[] = [{ id: "start", type: "user" }]
  let agentSystem = "old base"
  let entries = [{ key: "test", value: "old" }]
  let preview!: (input: { sessionID: string }) => Promise<Preview>
  const ctx = {
    location: { directory: "/tmp", project: { directory: "/tmp" } },
    rpc: { register: (_: unknown, methods: { preview: typeof preview }) => { preview = methods.preview } },
    session: {
      hook: (key: string, run: Hook) => { hooks.set(key, run) },
      get: async () => ({ agent: "build" }),
      context: async () => history,
      instructions: { entry: { list: async () => entries } },
    },
    agent: { get: async () => ({ data: { system: agentSystem } }) },
    reference: { list: async () => ({ data: [] }) },
  }
  await plugin.setup(ctx as unknown as Parameters<typeof plugin.setup>[0])
  const sessionID = "test"
  const parts = [
    { key: "core/mcp-guidance", text: baseline },
    { key: "api/test", text: api },
    { key: "core/codemode", text: "captured catalog" },
    { key: "core/environment", text: "captured environment" },
  ]
  const instructions = parts.map(({ text }) => text).join("\n\n")
  const model = { providerID: "provider", id: "test" }
  const context = {
    sessionID, agent: "build", model,
    system: [{ text: agentSystem }, { text: instructions, metadata: { experimental: { instructions: parts } } }, { text: "captured plugin text" }],
  }
  const request = (texts: string[]) => new Request("https://example.test/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ messages: texts.map((content) => ({ role: "system", content })) }),
  })
  await hooks.get("context")!(context)
  const event = { sessionID, agent: context.agent, model, kind: "primary", request: request([agentSystem, instructions]) }
  await hooks.get("http.request")!(event)
  assert.equal(event.request.bodyUsed, false)
  await hooks.get("http.request")!({ ...event, kind: "title", request: request(["title"]) })
  let result = await preview({ sessionID })
  assert.deepEqual(result, JSON.parse(JSON.stringify(result)))
  assert.equal(result.parts[0].verification, undefined)
  assert.equal(result.parts[1].items?.find(({ key }) => key === "core/mcp-guidance")?.verification, undefined)
  assert.deepEqual(result.parts[1].items?.filter(({ key }) => key === "core/codemode" || key === "core/environment"), [
    { key: "core/codemode", text: "captured catalog", captured: true },
    { key: "core/environment", text: "captured environment", captured: true },
  ])
  assert.deepEqual(result.parts[2], { source: "plugin", text: "captured plugin text", captured: true, verification: "not-in-request" })
  await hooks.get("http.request")!({ ...event, request: request([agentSystem, instructions, "captured plugin text"]) })
  assert.deepEqual((await preview({ sessionID })).parts[2], { source: "plugin", text: "captured plugin text", captured: true })

  history.push({ id: "next", type: "system", metadata: { notice: "instructions", instructionSources: ["core/mcp-guidance"] }, text: [
    "New MCP server instructions are available in addition to those previously listed:", render("agent_browser"),
    "Instructions for the following MCP servers are no longer available: browser_cli.",
  ].join("\n") })
  agentSystem = "new base"
  entries = [{ key: "new", value: "new preview-only rules" }]
  result = await preview({ sessionID })
  assert.equal(result.parts[0].verification, "different")
  const item = result.parts[1].items?.find(({ key }) => key === "core/mcp-guidance")
  assert.equal(item?.text, expected)
  assert.equal(item?.verification, "different")
  assert.deepEqual(result.parts[1].items?.find(({ key }) => key === "api/test"), { key: "api/test", text: api, verification: "from-request" })
  assert.equal(result.parts[1].items?.find(({ key }) => key === "api/new")?.verification, "not-in-request")
  assert.equal(result.parts[1].text.includes(api), false)
  await hooks.get("http.request")!({ ...event, request: request([context.system[0].text, instructions, "captured plugin text", "extra outbound block"]) })
  assert.deepEqual((await preview({ sessionID })).parts.at(-1), { source: "outbound system", text: "extra outbound block", verification: "from-request" })

  await hooks.get("context")!(context)
  const replayed = new Request("https://example.test/v1/responses", { method: "POST", body: JSON.stringify({
    instructions: `${context.system[0].text}\n${instructions}`,
    input: [{ role: "user", content: "not retained" }, { type: "message", role: "developer", content: (history[1] as { text: string }).text }],
  }) })
  await hooks.get("http.request")!({ ...event, request: replayed })
  const verified = (await preview({ sessionID })).parts[1].items?.find(({ key }) => key === "core/mcp-guidance")
  assert.deepEqual(verified, { key: "core/mcp-guidance", text: expected })

  history.splice(0, history.length, { id: "after-compaction", type: "user" }, history[1])
  const withoutBaseline = (await preview({ sessionID })).parts[1].items?.find(({ key }) => key === "core/mcp-guidance")
  assert.deepEqual(withoutBaseline, { key: "core/mcp-guidance", text: "", verification: "unverified" })

  await hooks.get("experimental.ws.send")!({ ...event, frame: JSON.stringify({ type: "response.create", instructions: `${context.system[0].text}\n${instructions}` }) })
  assert.equal((await preview({ sessionID })).parts[0].verification, "different")
  const unsupported = { ...event, frame: JSON.stringify({ type: "other" }) }
  await hooks.get("experimental.ws.send")!(unsupported)
  const unverified = await preview({ sessionID })
  assert.equal(unverified.parts[0].verification, "unverified")
  assert.deepEqual(unverified.parts[1].items?.find(({ key }) => key === "core/codemode"),
    { key: "core/codemode", text: "captured catalog", captured: true, verification: "unverified" })
})
