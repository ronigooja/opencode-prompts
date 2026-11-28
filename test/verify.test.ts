import assert from "node:assert/strict"
import { test } from "node:test"
import { digest, inspectPrompt, promptDigests } from "../src/verify.ts"

test("extracts only leading privileged chat messages", () => {
  const result = promptDigests({ messages: [
    { role: "system", content: "system" },
    { role: "developer", content: [{ type: "text", text: "developer" }] },
    { role: "user", content: "secret" },
    { role: "system", content: "later" },
  ] }, ["system", "developer", "secret", "later"])
  assert.deepEqual(result, { whole: [digest("system"), digest("developer")], blocks: ["match", "match", "unknown", "unknown"], mapped: [digest("system"), digest("developer"), undefined, undefined] })
})

test("recognizes Responses, websocket, Anthropic and Gemini prompt fields", () => {
  for (const payload of [
    { instructions: "prefix\nmodule\nsuffix", input: "private" },
    { type: "response.create", instructions: "prefix\nmodule\nsuffix", input: [{ role: "user", content: "private" }] },
    { system: [{ type: "text", text: "prefix\nmodule\nsuffix" }], messages: [{ role: "user", content: "private" }] },
    { systemInstruction: { parts: [{ text: "prefix\nmodule\nsuffix" }] }, contents: [{ role: "user", parts: [{ text: "private" }] }] },
  ]) {
    assert.deepEqual(promptDigests(payload, ["module", "private"])?.blocks, ["match", "unknown"])
  }
  assert.deepEqual(promptDigests({ system: [{ type: "text", text: "prefix module suffix" }] }, ["module"])?.blocks, ["unknown"])
  assert.deepEqual(promptDigests({ input: [{ role: "developer", content: [{ type: "input_text", text: "dev" }] }, { role: "user", content: "private" }] }, ["dev", "private"])?.blocks, ["match", "unknown"])
})

test("reports differences only with unambiguous neighboring anchors", () => {
  const messages = (texts: string[]) => ({ messages: texts.map((content) => ({ role: "system", content })) })
  assert.deepEqual(promptDigests(messages(["before", "changed", "after"]), ["before", "original", "after"])?.blocks, ["match", "different", "match"])
  assert.deepEqual(promptDigests(messages(["changed"]), ["original"])?.blocks, ["unknown"])
  assert.deepEqual(promptDigests(messages(["same", "changed", "same"]), ["same", "original", "same"])?.blocks, ["unknown", "unknown", "unknown"])
})

test("rejects unknown, ambiguous and unsupported payloads", () => {
  assert.equal(promptDigests({ arbitrary: "prompt" }, ["prompt"]), undefined)
  assert.equal(promptDigests({ instructions: "a", systemInstruction: { parts: [{ text: "b" }] } }, ["a"]), undefined)
  assert.equal(promptDigests({ messages: [{ role: "system", content: [{ type: "image", text: "a" }] }] }, ["a"]), undefined)
  assert.equal(promptDigests({ type: "other", instructions: "a" }, ["a"]), undefined)
})

test("finds extra system text in joined prompts without using user content", () => {
  const payload = { instructions: "base\n\nadded block\n\nmodule", input: [{ role: "user", content: "private" }] }
  assert.deepEqual(inspectPrompt(payload, ["base", "module"])?.extra, ["added block"])
  assert.equal(inspectPrompt({ ...payload, previous_response_id: "prior" }, ["base", "module"])?.incomplete, true)
  assert.equal(inspectPrompt({ instructions: "same" }, ["same", "same"])?.ambiguous, true)
})
