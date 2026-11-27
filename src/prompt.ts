import { readFile, readdir } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"

export const configDir = () => process.env.OPENCODE_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "opencode")

export const promptFor = async (modelID: string, agentSystem?: string) => {
  if (agentSystem) return undefined
  const dir = path.join(configDir(), "prompts")
  const id = modelID.toLowerCase()
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const files = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && entry.name.toLowerCase().endsWith(".txt"))
    .filter((entry) => id.includes(entry.name.slice(0, -4).toLowerCase()) && entry.name.length > 4)
    .sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name))
  for (const file of files) {
    const text = await readFile(path.join(dir, file.name), "utf8").then((value) => value.trim(), () => "")
    if (text) return { file: file.name, text }
  }
  return undefined
}
