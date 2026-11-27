import { Plugin } from "@opencode/plugin"
import type { SessionHooks } from "@opencode/plugin/promise/session"
import { Definition, type Preview } from "./rpc.ts"
import { promptFor } from "./prompt.ts"
import { captureInstructionSources, localInstructions, refreshInstructionSources } from "./instructions.ts"

type Captured = Omit<Extract<Preview, { captured: true }>, "captured">
const coreInstructions = "core/instructions"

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
    type Entry = Captured & {
      modelID: string
      agentSystem?: string
      base?: string
      instructions?: { text: string; sources: ReturnType<typeof captureInstructionSources> }
    }
    const captured = new Map<string, Entry>()

    const hook = (kind: string) =>
      async (event: SessionHooks["context"]) => {
        const agent = await ctx.agent.get({ agentID: event.agent })
        const prompt = await promptFor(event.model.id, agent.data.system)
        const first = event.system[0]
        if (prompt && first) event.system[0] = { ...first, text: prompt.text }
        const parts = previewParts(event.system, first && prompt ? prompt.file : undefined, agent.data.system)
        const core = parts.find((part) => part.source === "instructions")?.items?.find((item) => item.key === coreInstructions)
        const previous = captured.get(event.sessionID)?.instructions
        captured.set(event.sessionID, {
          kind,
          model: `${event.model.providerID}/${event.model.id}`,
          modelID: event.model.id,
          agentSystem: agent.data.system,
          base: first?.text,
          parts,
          instructions: core && (previous?.text === core.text ? previous : {
            text: core.text,
            sources: captureInstructionSources(core.text),
          }),
        })
      }

    // Re-read what can change between requests, so the preview is current when the command runs.
    const refresh = async (sessionID: string, found: Entry): Promise<Captured["parts"]> => {
      const parts = found.parts.map((part) => ({ ...part }))
      if (parts[0]) {
        const prompt = await promptFor(found.modelID, found.agentSystem)
        parts[0] = {
          ...parts[0],
          text: prompt?.text ?? found.base ?? parts[0].text,
          source: prompt ? `prompts/${prompt.file}` : found.agentSystem ? "agent system" : "built-in default",
        }
      }
      const entries = await ctx.session.instructions.entry.list({ sessionID }).catch(() => undefined)
      const index = parts.findIndex((part) => part.source === "instructions")
      if (index >= 0 && (found.instructions || entries?.length)) {
        const part = parts[index]
        let items = [...(part.items ?? [])]
        if (found.instructions) {
          const text = await refreshInstructionSources(await found.instructions.sources)
          items = items.flatMap((item) => item.key === coreInstructions ? (text ? [{ ...item, text }] : []) : [item])
        }
        for (const entry of entries ?? []) {
          if (entry.key === coreInstructions) continue
          const text = typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value)
          const at = items.findIndex((item) => item.key === entry.key)
          if (at >= 0) items[at] = { key: entry.key, text }
          else items.push({ key: entry.key, text })
        }
        const text = part.items && part.text !== part.items.map((item) => item.text).join("\n\n")
          ? part.text
          : items.map((item) => item.text).join("\n\n")
        parts[index] = { ...part, text, items }
      }
      return parts
    }

    await ctx.session.hook("context", hook("context"))
    await ctx.session.hook("compaction", hook("compaction"))
    await ctx.session.hook("generate", hook("generate"))
    await ctx.rpc.register(Definition, {
      preview: async (input): Promise<Preview> => {
        if (input.sessionID) {
          const found = captured.get(input.sessionID)
          if (found) return { captured: true, kind: found.kind, model: found.model, parts: await refresh(input.sessionID, found) }
        }
        const sessionID = input.sessionID
        const session = sessionID ? await ctx.session.get({ sessionID }) : undefined
        const model = input.model ?? (session?.model && { providerID: session.model.providerID, modelID: session.model.id })
        const agentID = session?.agent
        const [agentSystem, instructions, entries] = await Promise.all([
          agentID ? ctx.agent.get({ agentID }).then((result) => result.data.system) : undefined,
          localInstructions(ctx.location.directory, ctx.location.project.directory),
          sessionID ? ctx.session.instructions.entry.list({ sessionID }).catch(() => []) : [],
        ])
        // Without an identified agent, a matching file is a candidate, not necessarily the active system prompt.
        const prompt = model && await promptFor(model.modelID, agentSystem)
        const parts: Captured["parts"] = []
        if (agentSystem) parts.push({ source: "agent system", text: agentSystem })
        else if (prompt) parts.push({ source: `prompts/${prompt.file}${agentID ? "" : " (candidate)"}`, text: prompt.text })
        const items = [
          ...(instructions ? [{ key: coreInstructions, text: instructions }] : []),
          ...entries.filter((entry) => entry.key !== coreInstructions).map((entry) => ({
            key: entry.key,
            text: typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value),
          })),
        ]
        if (items.length) parts.push({ source: "instructions", text: items.map((item) => item.text).join("\n\n"), items })
        return { captured: false, kind: "partial", model: model ? `${model.providerID}/${model.modelID}` : "", parts }
      },
    })
  },
})
