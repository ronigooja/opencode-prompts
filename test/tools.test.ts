import assert from "node:assert/strict"
import { test } from "node:test"
import { inspectTools, previewTools } from "../src/tools.ts"

const input = { type: "object", properties: { path: { type: "string" } }, required: ["path"] }
const definition = { description: "Read a file", input }
const flat = { type: "function", name: "read", description: definition.description, parameters: input }
const legacy = { name: "read", description: definition.description, parameters: input }

test("compares common protocol definitions without losing their wire format", () => {
  const { type, ...fn } = flat
  const wires = [
    { type, function: { ...fn, parameters: { required: ["path"], properties: input.properties, type: "object" }, strict: false } },
    flat,
    { name: "read", description: definition.description, input_schema: input, cache_control: { type: "ephemeral" } },
    { functionDeclarations: [{ name: "read", description: definition.description, parametersJsonSchema: input }] },
  ]
  for (const wire of wires) {
    const result = previewTools({ read: definition }, inspectTools({ tools: [wire] }))
    assert.equal(result?.source, "tools")
    assert.equal(result?.items?.length, 1)
    assert.equal(result?.items?.[0].verification, undefined)
    assert.deepEqual(JSON.parse(result!.items![0].requestText!), ("functionDeclarations" in wire && wire.functionDeclarations?.[0]) || wire)
  }
})

test("compares namespaced tools and reports changed, absent and outbound-only definitions", () => {
  const namespace = { type: "namespace", name: "files", tools: [{ ...flat, description: "Provider description" }] }
  const sent = inspectTools({ type: "response.create", tools: [namespace, flat] })
  const part = previewTools({ files_read: definition, missing: definition }, sent)!
  assert.deepEqual(part.items?.map(({ key, verification }) => [key, verification]), [
    ["files_read", "different"], ["missing", "not-in-request"], ["read", "from-request"],
  ])
  assert.deepEqual(JSON.parse(part.items![2].text), flat)
})

test("compares legacy top-level functions and preserves the outbound JSON", () => {
  const extra = { ...legacy, name: "extra" }
  const part = previewTools({ read: definition, missing: definition }, inspectTools({ functions: [legacy, extra] }))!
  assert.deepEqual(part.items?.map(({ key, verification }) => [key, verification]), [
    ["read", undefined], ["missing", "not-in-request"], ["extra", "from-request"],
  ])
  assert.deepEqual(JSON.parse(part.items![0].requestText!), legacy)
  assert.deepEqual(JSON.parse(part.items![2].text), extra)
})

test("captures both modern and legacy definitions without asserting absence in mixed requests", () => {
  const modern = { ...flat, name: "modern" }
  const part = previewTools({ missing: definition }, inspectTools({ tools: [modern], functions: [legacy] }))!
  assert.deepEqual(part.items?.map(({ key, verification }) => [key, verification]), [
    ["missing", "unverified"], ["modern", "from-request"], ["read", "from-request"],
  ])
  const duplicate = previewTools({ read: definition }, inspectTools({ tools: [flat], functions: [legacy] }))!
  assert.deepEqual(duplicate.items?.map(({ verification }) => verification), ["unverified", "unverified", "unverified"])
})

test("does not infer absence from missing, incomplete, or ambiguous tool data", () => {
  for (const payload of [
    {}, { tools: null }, { type: "other", tools: [] },
    { previous_response_id: "prior", tools: [] }, { cachedContent: "cached", tools: [] },
    { tools: [{ type: "image_generation" }] }, { tools: [flat, flat] },
    { functions: null }, { functions: [null] }, { tools: null, functions: [] }, { tools: [], functions: null },
  ]) {
    assert.equal(previewTools({ read: definition }, inspectTools(payload))?.items?.[0].verification, "unverified")
  }
  assert.equal(previewTools({ read: definition }, inspectTools({ tools: [] }))?.items?.[0].verification, "not-in-request")
})
