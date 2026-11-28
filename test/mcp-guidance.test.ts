import assert from "node:assert/strict"
import { test } from "node:test"
import { replayMcpGuidance } from "../src/mcp-guidance.ts"

const server = (name: string, body: string) => `  <server name="${name}">\n${body}\n  </server>`
const list = (...entries: string[]) => `<mcp_instructions>\n${entries.join("\n")}\n</mcp_instructions>`
const a = server("alpha", "    original\n      exact whitespace")
const b = server("beta", "    beta")
const updated = server("alpha", "    updated")
const add = "New MCP server instructions are available in addition to those previously listed:"
const change = "The following MCP server instructions have changed. Each entry replaces the previously listed server with the same name:"
const replace = "The available MCP server instructions have changed. This list supersedes the previous one."

test("replays mixed notices and sorts complete blocks without changing their contents", () => {
  const notices = [
    { text: `Unrelated core notice\n${add}\n${b}\nOther core notice\n${change}\n${updated}` },
    { text: "Instructions for the following MCP servers are no longer available: beta." },
  ]
  assert.equal(replayMcpGuidance(list(a), notices), list(updated))
  assert.equal(replayMcpGuidance(list(b, a), []), list(a, b))
  assert.equal(replayMcpGuidance(list(updated), notices), list(updated))
})

test("distinguishes unknown and known empty state and recovers on complete replacement", () => {
  assert.equal(replayMcpGuidance(undefined, [{ text: `${add}\n${a}` }]), undefined)
  assert.equal(replayMcpGuidance(undefined, [{ text: "MCP server instructions are no longer available." }]), "")
  assert.equal(replayMcpGuidance("", [{ text: `${add}\n${a}` }]), list(a))
  assert.equal(replayMcpGuidance(undefined, [{ text: `Other notice\n${replace}\n${list(b, a)}` }]), list(a, b))
  assert.equal(replayMcpGuidance(undefined, [{ text: `Other notice\n${list(a)}` }]), list(a))
})

test("fails closed on malformed or ambiguous input, then allows recovery", () => {
  assert.equal(replayMcpGuidance(list(a, a), []), undefined)
  assert.equal(replayMcpGuidance(list(a), [{ text: `${add}\n  <server name="beta">\n    incomplete` }]), undefined)
  assert.equal(replayMcpGuidance(list(a), [{ text: "Instructions for the following MCP servers are no longer available: alpha, ." }]), undefined)
  assert.equal(replayMcpGuidance(list(a), [{ text: "MCP server instructions changed unexpectedly." }, { text: list(b) }]), list(b))
  assert.equal(replayMcpGuidance(list(a), [{ text: "MCP server instructions are no longer available.", removed: true }]), list(a))
})
