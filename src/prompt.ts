import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"

export const fileFor = (modelID: string) => {
  const id = modelID.toLowerCase()
  if (!id.includes("gpt")) return undefined
  return id.includes("astra") ? "gpt-astra.txt" : "gpt.txt"
}

export const promptFor = async (modelID: string, agentSystem?: string) => {
  const file = fileFor(modelID)
  if (!file || agentSystem) return undefined
  const config = process.env.OPENCODE_CONFIG_DIR || path.join(homedir(), ".config", "opencode")
  return readFile(path.join(config, "prompts", file), "utf8").then(
    (text) => text.trim() || undefined,
    () => undefined,
  )
}
