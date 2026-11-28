type Notice = { text?: string; removed?: boolean }
type Servers = Map<string, string>

const replacement = "The available MCP server instructions have changed. This list supersedes the previous one."
const addition = "New MCP server instructions are available in addition to those previously listed:"
const changed = "The following MCP server instructions have changed. Each entry replaces the previously listed server with the same name:"
const removal = "Instructions for the following MCP servers are no longer available: "
const cleared = "MCP server instructions are no longer available."
const open = "<mcp_instructions>"
const close = "</mcp_instructions>"

// Only accept complete, unambiguous blocks. Their contents are kept byte-for-byte.
function blocks(text: string): Servers | undefined {
  const result: Servers = new Map()
  const block = /^  <server name="([^"\r\n,]+)">\n([\s\S]*?)\n  <\/server>(?=\n|$)/
  let rest = text
  while (rest) {
    const match = block.exec(rest)
    if (!match || result.has(match[1]) || /(^|\n)\s*<\/?(?:server|mcp_instructions)\b/.test(match[2])) return undefined
    result.set(match[1], match[0])
    rest = rest.slice(match[0].length)
    if (rest.startsWith("\n")) rest = rest.slice(1)
  }
  return result
}

function complete(text: string): Servers | undefined {
  if (text === "") return new Map()
  if (!text.startsWith(`${open}\n`) || !text.endsWith(`\n${close}`)) return undefined
  return blocks(text.slice(open.length + 1, -close.length - 1))
}

function render(servers: Servers): string {
  if (!servers.size) return ""
  return `${open}\n${[...servers.keys()].sort((a, b) => a.localeCompare(b)).map((name) => servers.get(name)).join("\n")}\n${close}`
}

export function replayMcpGuidance(base: string | undefined, notices: Notice[]): string | undefined {
  let state = base === undefined ? undefined : complete(base)
  for (const notice of notices) {
    if (notice.removed) continue
    if (notice.text === undefined) {
      state = undefined
      continue
    }
    const lines = notice.text.split("\n")
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line === replacement) {
        // The following complete list is handled as a replacement even if the old state is unknown.
        if (lines[i + 1] !== open) state = undefined
        continue
      }
      if (line === open) {
        const end = lines.indexOf(close, i + 1)
        if (end < 0) {
          state = undefined
          break
        }
        state = complete(lines.slice(i, end + 1).join("\n"))
        i = end
        continue
      }
      if (line === addition || line === changed) {
        const start = i + 1
        let end = start
        while (end < lines.length && /^  <server name="/.test(lines[end])) {
          const closing = lines.indexOf("  </server>", end + 1)
          if (closing < 0) break
          end = closing + 1
        }
        const parsed = end > start ? blocks(lines.slice(start, end).join("\n")) : undefined
        if (!parsed) state = undefined
        else if (state) for (const [name, block] of parsed) state.set(name, block)
        i = end - 1
        continue
      }
      if (line.startsWith(removal)) {
        const names = line.endsWith(".") ? line.slice(removal.length, -1).split(", ") : []
        if (!names.length || names.some((name) => !name || /[,\r\n]/.test(name)) || new Set(names).size !== names.length) state = undefined
        else if (state) for (const name of names) state.delete(name)
        continue
      }
      if (line === cleared) {
        state = new Map()
        continue
      }
      if (/MCP server instructions|<\/?(?:mcp_instructions|server)\b/.test(line)) state = undefined
    }
  }
  return state === undefined ? undefined : render(state)
}
