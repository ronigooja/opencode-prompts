import { Plugin } from "@opencode/plugin/tui"
import type { ScrollBoxRenderable } from "@opentui/core"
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
        { location: ctx.data.session.get(route.sessionID)?.location ?? ctx.data.location.default() },
      )
      if (!result.captured) {
        await ctx.ui.dialog.alert({
          title: "System prompt",
          message: "No request has been captured for this session yet. Send a message first.",
        })
        return
      }
      const body = result.parts.map((text, index) => `[${index}]\n${text}`).join("\n\n")
      ctx.ui.dialog.show(() => {
        let scroll: ScrollBoxRenderable | undefined
        ctx.keymap.layer(() => ({
          mode: "modal",
          commands: [
            { bind: "up", run: () => scroll?.scrollBy(-1) },
            { bind: "down", run: () => scroll?.scrollBy(1) },
            { bind: "pageup", run: () => scroll?.scrollBy(-20) },
            { bind: "pagedown", run: () => scroll?.scrollBy(20) },
            { bind: "home", run: () => scroll?.scrollTo(0) },
            { bind: "end", run: () => scroll?.scrollTo(scroll.scrollHeight) },
            { bind: "escape", run: () => ctx.ui.dialog.clear() },
          ],
        }))
        return (
          <box padding={1} gap={1}>
            <text>System prompt ({result.kind}, {result.model})</text>
            <scrollbox ref={(element: ScrollBoxRenderable) => (scroll = element)} maxHeight={20} contentOptions={{ minHeight: 0 }}>
              <text wrapMode="word">{body}</text>
            </scrollbox>
            <text>↑/↓ scroll · PageUp/PageDown page · End bottom · Esc close</text>
          </box>
        )
      })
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
