import { Plugin } from "@opencode/plugin"
import type { SessionHooks } from "@opencode/plugin/promise/session"
import { Definition, type Preview } from "./rpc.ts"
import { promptFor } from "./prompt.ts"

type Captured = Omit<Extract<Preview, { captured: true }>, "captured">

export function previewParts(system: SessionHooks["context"]["system"], file?: string, agentSystem?: string): Captured["parts"] {
  return system.map((part, index) => {
    if (index === 0) return { text: part.text, source: file ? `prompts/${file}` : agentSystem ? "agent system" : "built-in default" }
    if (part.text.startsWith("# Your Model")) return { text: part.text, source: "model identity" }
    const experimental = part.metadata?.experimental
    const instructions = experimental && typeof experimental === "object" && "instructions" in experimental ? experimental.instructions : undefined
    if (instructions !== undefined) {
      const items = Array.isArray(instructions) && instructions.every((item) => item && typeof item === "object" && typeof item.key === "string" && typeof item.text === "string")
        ? instructions.map((item) => ({ key: item.key, text: item.text }))
        : undefined
      return { text: part.text, source: "instructions", ...(items ? { items } : {}) }
    }
    return { text: part.text, source: "plugin" }
  })
}

export default Plugin.define({
  id: "ronigooja.prompts",
  setup: async (ctx) => {
    const captured = new Map<string, Captured>()

    const hook = (kind: string) =>
      async (event: SessionHooks["context"]) => {
        const agent = await ctx.agent.get({ agentID: event.agent })
        const prompt = await promptFor(event.model.id, agent.data.system)
        const first = event.system[0]
        if (prompt && first) event.system[0] = { ...first, text: prompt.text }
        captured.set(event.sessionID, {
          kind,
          model: `${event.model.providerID}/${event.model.id}`,
          parts: previewParts(event.system, first && prompt ? prompt.file : undefined, agent.data.system),
        })
      }

    await ctx.session.hook("context", hook("context"))
    await ctx.session.hook("compaction", hook("compaction"))
    await ctx.session.hook("generate", hook("generate"))
    await ctx.rpc.register(Definition, {
      preview: async (input): Promise<Preview> => {
        const found = captured.get(input.sessionID)
        if (!found) return { captured: false }
        return { captured: true, ...found }
      },
    })
  },
})
