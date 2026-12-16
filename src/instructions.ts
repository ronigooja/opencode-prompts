import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"

const configDir = () => process.env.OPENCODE_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "opencode")
const header = "Instructions from: "
const separator = "\n\n"
const render = (file: string, content: string) => `${header}${file}\n${content}`
type Source = { file: string; captured: string } | { captured: string }

const readLocal = async (file: string) => {
  try {
    if ((await stat(file)).isFile()) return await readFile(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
  }
  return undefined
}

export async function captureInstructionSources(text: string): Promise<Source[]> {
  const sources: Source[] = []
  let rest = text
  while (rest.startsWith(header)) {
    const lineEnd = rest.indexOf("\n")
    if (lineEnd < 0) break
    const file = rest.slice(header.length, lineEnd)
    if (!path.isAbsolute(file)) break
    const body = rest.slice(lineEnd + 1)
    if (!body.includes(`${separator}${header}`)) {
      sources.push({ file, captured: rest })
      return sources
    }
    // A header inside a file is just text. Advance only past an exact match of the preceding file.
    const content = await readLocal(file)
    if (typeof content !== "string" || !body.startsWith(content)) break
    const end = lineEnd + 1 + content.length
    if (end === rest.length) {
      sources.push({ file, captured: rest })
      return sources
    }
    if (!rest.startsWith(`${separator}${header}`, end)) break
    sources.push({ file, captured: rest.slice(0, end) })
    rest = rest.slice(end + separator.length)
  }
  return [...sources, { captured: rest }]
}

export async function refreshInstructionSources(sources: Source[]) {
  return (await refreshInstructionFiles(sources, true)).text
}

export async function refreshInstructionFiles(sources: Source[], keepCaptured = false) {
  const rendered = await Promise.all(sources.map(async (source) => {
    if (!("file" in source)) return source.captured ? { text: keepCaptured ? source.captured : "", unknown: true } : undefined
    const content = await readLocal(source.file)
    if (content === null) return undefined
    if (content === undefined) return { text: keepCaptured ? source.captured : "", unknown: true }
    return { text: render(source.file, content), file: source.file }
  }))
  return {
    text: rendered.flatMap((block) => block?.text || []).join(separator),
    files: new Set(rendered.flatMap((block) => block?.file ?? [])),
    complete: !rendered.some((block) => block?.unknown),
  }
}

export async function localInstructions(directory: string, project: string, exclude: ReadonlySet<string> = new Set()) {
  const within = (root: string, file: string) => {
    const relative = path.relative(root, file)
    return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
  }
  const files = new Set([path.join(configDir(), "AGENTS.md")])
  if (within(project, directory)) {
    const stop = within(homedir(), directory) ? homedir() : project
    for (let dir = directory; within(stop, dir); dir = path.dirname(dir)) {
      files.add(path.join(dir, "AGENTS.md"))
      if (dir === stop || dir === path.dirname(dir)) break
    }
  }
  const blocks = await Promise.all([...files].map(async (file) => {
    if (exclude.has(file)) return undefined
    const content = await readLocal(file)
    return typeof content === "string" ? render(file, content) : undefined
  }))
  return blocks.filter((block) => block !== undefined).join(separator)
}
