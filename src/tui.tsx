import { Plugin } from "@opencode/plugin/tui"
import { Definition } from "./rpc.ts"

export default Plugin.define({
  id: "ronigooja.prompts.tui",
  setup: (ctx) => {
    const rpc = ctx.client.rpc(Definition)
    const preview = async () => {
      const route = ctx.ui.router.current()
      if (route.type !== "session") {
        await ctx.ui.dialog.alert({ title: "System prompt", message: "Open a session first." })
        return
      }
      const result = await rpc.preview(
        { sessionID: route.sessionID },
        { location: ctx.data.location.default() },
      )
      if (!result.captured) {
        await ctx.ui.dialog.alert({
          title: "System prompt",
          message: "No request has been captured for this session yet. Send a message first.",
        })
        return
      }
      const body = result.parts.map((text, index) => `[${index}]\n${text}`).join("\n\n")
      await ctx.ui.dialog.alert({ title: `System prompt (${result.kind}, ${result.model})`, message: body })
    }
    return ctx.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "ronigooja.prompts.preview",
          title: "Preview system prompt",
          group: "Prompts",
          palette: true,
          slash: { name: "prompt-preview" },
          run: preview,
        },
      ],
    }))
  },
})
