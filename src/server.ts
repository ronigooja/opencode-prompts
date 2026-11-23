import { Plugin } from "@opencode/plugin"
import type { SessionHooks } from "@opencode/plugin/promise/session"
import { Definition, type Preview } from "./rpc.ts"
import { fileFor, promptFor } from "./prompt.ts"

type Captured = { kind: string; model: string; parts: string[] }

export default Plugin.define({
  id: "ronigooja.prompts",
  setup: async (ctx) => {
    const captured = new Map<string, Captured>()

    const hook = (kind: string) =>
      async (event: SessionHooks["context"]) => {
        const file = fileFor(event.model.id)
        if (file) {
          const agent = await ctx.agent.get({ agentID: event.agent })
          const text = await promptFor(event.model.id, agent.data.system)
          const first = event.system[0]
          if (text && first) event.system[0] = { ...first, text }
        }
        captured.set(event.sessionID, {
          kind,
          model: `${event.model.providerID}/${event.model.id}`,
          parts: event.system.map((part) => part.text),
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
