import { isDeepStrictEqual } from "node:util"
import type { SessionHooks } from "@opencode/plugin/promise/session"
import type { Preview } from "./rpc.ts"

type Tools = SessionHooks["context"]["tools"]
type Definition = Tools[string]
type Part = Preview["parts"][number]
type RecordValue = Record<string, unknown>
type SentTool = { key: string; raw: RecordValue; definition?: Definition }
type SentTools = { items: SentTool[]; complete: boolean }

const record = (value: unknown): value is RecordValue => value !== null && typeof value === "object" && !Array.isArray(value)
const json = (value: unknown) => JSON.stringify(value, null, 2)

export function inspectTools(payload: unknown): SentTools | undefined {
  if (!record(payload) || (payload.type !== undefined && payload.type !== "response.create")) return
  const tools = Array.isArray(payload.tools) ? payload.tools : undefined
  const functions = Array.isArray(payload.functions) ? payload.functions : undefined
  if (!tools && !functions) return
  const items: SentTool[] = []
  // Mixed modern/legacy fields are not evidence of a single authoritative list.
  let complete = !(Object.hasOwn(payload, "tools") && Object.hasOwn(payload, "functions"))
    && payload.previous_response_id == null && payload.previous_interaction_id == null && payload.cachedContent == null
  const add = (raw: unknown, group = "") => {
    if (!record(raw)) {
      complete = false
      return
    }
    if (Array.isArray(raw.functionDeclarations)) {
      for (const declaration of raw.functionDeclarations) add(declaration, group)
      if (Object.keys(raw).length === 1) return
    }
    if (raw.type === "namespace" && typeof raw.name === "string" && Array.isArray(raw.tools)) {
      for (const tool of raw.tools) add(tool, `${group}${raw.name}_`)
      return
    }
    const entry = raw.type === "function" && record(raw.function) ? raw.function : raw
    const { name, description } = entry
    const input = entry.parameters ?? entry.input_schema ?? entry.parametersJsonSchema
    if ((raw.type === undefined || raw.type === "function") && typeof name === "string" && record(input)
      && (description === undefined || typeof description === "string")) {
      items.push({ key: `${group}${name}`, raw, definition: { description: description ?? "", input } })
    } else {
      // Provider-native tools and unfamiliar wrappers can hide or rename tools.
      complete = false
      const key = typeof name === "string" ? name : typeof raw.type === "string" ? raw.type : "(unknown tool)"
      items.push({ key: `${group}${key}`, raw })
    }
  }
  for (const tool of tools ?? []) add(tool)
  for (const fn of functions ?? []) add(fn)
  return { items, complete }
}

export function previewTools(baseline: Tools | undefined, sent: SentTools | undefined): Part | undefined {
  const items: NonNullable<Part["items"]> = []
  const byName = new Map<string, SentTool[]>()
  const matched = new Set<SentTool>()
  for (const tool of sent?.items ?? []) {
    const group = byName.get(tool.key)
    if (group) group.push(tool)
    else byName.set(tool.key, [tool])
  }
  for (const [key, definition] of Object.entries(baseline ?? {})) {
    const group = byName.get(key) ?? []
    const tool = group.length === 1 ? group[0] : undefined
    if (tool) matched.add(tool)
    const verification = tool?.definition
      ? isDeepStrictEqual(definition, tool.definition) ? undefined : "different"
      : !group.length && sent?.complete ? "not-in-request" : "unverified"
    items.push({ key, text: json(definition), captured: true, ...(verification && { verification }), ...(tool && { requestText: json(tool.raw) }) })
  }
  for (const tool of sent?.items ?? []) {
    if (!matched.has(tool)) items.push({ key: tool.key, text: json(tool.raw), verification: byName.get(tool.key)?.length === 1
      ? "from-request" : "unverified" })
  }
  if (!items.length && !sent?.complete) return
  return { source: "tools", text: "", items, ...(baseline === undefined && { verification: "from-request" }) }
}
