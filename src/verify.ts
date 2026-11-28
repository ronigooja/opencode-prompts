import { createHash } from "node:crypto"

export const digest = (text: string) => createHash("sha256").update(text, "utf8").digest("hex")

export type BlockVerification = "match" | "different" | "unknown"
export type PromptVerification = { whole: string[]; blocks: BlockVerification[]; mapped: (string | undefined)[]; notices?: readonly string[] }

type RecordValue = Record<string, unknown>
const record = (value: unknown): value is RecordValue => value !== null && typeof value === "object" && !Array.isArray(value)

// Only accept documented text forms in explicitly privileged prompt fields.
const content = (value: unknown, types: readonly string[]): string | undefined => {
  if (typeof value === "string") return value
  if (!Array.isArray(value)) return undefined
  const texts: string[] = []
  for (const part of value) {
    if (!record(part) || typeof part.text !== "string" || (part.type !== undefined && (typeof part.type !== "string" || !types.includes(part.type)))) return undefined
    texts.push(part.text)
  }
  return texts.join("")
}

const textParts = (value: unknown, types: readonly string[]) => {
  if (!Array.isArray(value)) return undefined
  const parts = value.map((part) => content([part], types))
  return parts.some((part) => part === undefined) ? undefined : parts as string[]
}

const leadingMessages = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const result: string[] = []
  for (const item of value) {
    if (!record(item) || typeof item.role !== "string") return undefined
    if (item.role !== "system" && item.role !== "developer") break
    // Responses messages may have an explicit message type, but not a tool type.
    if (item.type !== undefined && item.type !== "message") return undefined
    const text = content(item.content, ["text", "input_text"])
    if (text === undefined) return undefined
    result.push(text)
  }
  return result
}

const extract = (payload: unknown): string[] | undefined => {
  if (!record(payload)) return undefined
  // Codex websocket messages carry response.create fields directly.
  if (payload.type !== undefined && payload.type !== "response.create") return undefined
  const has = (key: string) => Object.prototype.hasOwnProperty.call(payload, key)
  const families = Number(has("messages") && !has("system")) + Number(has("system")) + Number(has("systemInstruction"))
    + Number(has("system_instruction") || has("instructions") || has("input") || payload.type === "response.create")
  if (families !== 1) return undefined
  if (has("system")) {
    return typeof payload.system === "string" ? [payload.system] : textParts(payload.system, ["text"])
  }
  if (has("messages")) return leadingMessages(payload.messages)
  if (has("systemInstruction")) {
    if (!record(payload.systemInstruction)) return undefined
    return textParts(payload.systemInstruction.parts, [])
  }
  if (has("system_instruction")) return !has("instructions") && typeof payload.system_instruction === "string" ? [payload.system_instruction] : undefined
  const result: string[] = []
  if (has("instructions") && payload.instructions != null) {
    if (typeof payload.instructions !== "string") return undefined
    result.push(payload.instructions)
  }
  if (Array.isArray(payload.input)) {
    const leading = leadingMessages(payload.input)
    if (!leading) return undefined
    result.push(...leading)
  } else if (has("input") && typeof payload.input !== "string" && payload.input != null) return undefined
  return result
}

const occurrences = (parts: string[], text: string) => text ? parts.reduce((count, part) => {
  for (let i = part.indexOf(text); i >= 0; i = part.indexOf(text, i + 1)) {
    if ((i === 0 || part[i - 1] === "\n") && (i + text.length === part.length || part[i + text.length] === "\n")) count++
  }
  return count
}, 0) : 0

const noticeDigests = (payload: unknown) => {
  if (!record(payload) || !Array.isArray(payload.input) || payload.previous_response_id != null) return undefined
  return payload.input.flatMap((item) => {
    if (!record(item) || item.type !== "message" || item.role !== "developer") return []
    const text = content(item.content, ["input_text", "text"])
    return text === undefined ? [] : [digest(text)]
  })
}

export const promptDigests = (payload: unknown, baseline: readonly string[]): PromptVerification | undefined => {
  const parts = extract(payload)
  if (!parts) return undefined
  const whole = parts.map(digest)
  const blocks: BlockVerification[] = baseline.map((text, i) => baseline.indexOf(text) === i && baseline.lastIndexOf(text) === i
    && occurrences(parts, text) === 1 ? "match" : "unknown")
  const mapped = baseline.map((text, i) => blocks[i] === "match" ? digest(text) : undefined)
  if (parts.length === baseline.length && parts.length >= 3) {
    for (let i = 1; i < parts.length - 1; i++) {
      if (blocks[i] === "unknown" && parts[i - 1] === baseline[i - 1] && parts[i + 1] === baseline[i + 1] && baseline[i - 1] !== baseline[i + 1]) {
        blocks[i] = "different"
        mapped[i] = whole[i]
      }
    }
  }
  const notices = noticeDigests(payload)
  return { whole, blocks, mapped, ...(notices ? { notices } : {}) }
}
