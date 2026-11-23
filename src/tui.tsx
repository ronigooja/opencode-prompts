import { Plugin } from "@opencode/plugin/tui"
import type { ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { createSignal, For, Show } from "solid-js"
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
      ctx.ui.dialog.show(() => {
        let scroll: ScrollBoxRenderable | undefined
        const dimensions = useTerminalDimensions()
        const [selected, setSelected] = createSignal(0)
        const [expanded, setExpanded] = createSignal(result.parts.map((_, index) => index === 0))
        const move = (delta: number) => {
          const next = Math.max(0, Math.min(result.parts.length - 1, selected() + delta))
          setSelected(next)
          scroll?.scrollChildIntoView(`prompt-part-${next}`)
        }
        const toggle = () => setExpanded((items) => items.map((open, index) => index === selected() ? !open : open))
        ctx.keymap.layer(() => ({
          mode: "modal",
          commands: [
            { bind: "up", run: () => move(-1) },
            { bind: "down", run: () => move(1) },
            { bind: "return", run: toggle },
            { bind: "space", run: toggle },
            { bind: "a", run: () => setExpanded(result.parts.map(() => true)) },
            { bind: "c", run: () => setExpanded(result.parts.map(() => false)) },
            { bind: "pageup", run: () => scroll?.scrollBy(-Math.max(1, (scroll.viewport.height || dimensions().height - 8) - 1)) },
            { bind: "pagedown", run: () => scroll?.scrollBy(Math.max(1, (scroll.viewport.height || dimensions().height - 8) - 1)) },
            { bind: "home", run: () => scroll?.scrollTo(0) },
            { bind: "end", run: () => scroll?.scrollTo(scroll.scrollHeight) },
            { bind: "escape", run: () => ctx.ui.dialog.clear() },
          ],
        }))
        return (
          <box padding={1} gap={1}>
            <text>System prompt ({result.kind}, {result.model})</text>
            <text>{result.parts.length} parts · {result.parts.reduce((sum, part) => sum + part.length, 0).toLocaleString()} chars</text>
            <scrollbox ref={(element: ScrollBoxRenderable) => (scroll = element)} maxHeight={Math.max(10, dimensions().height - 10)} contentOptions={{ minHeight: 0 }}>
              <For each={result.parts}>{(part, index) => <>
                <text id={`prompt-part-${index()}`} bg={selected() === index() ? "#555555" : undefined}>{expanded()[index()] ? "▼" : "▶"} [{index()}] {part.length.toLocaleString()} chars · {part.split("\n").length.toLocaleString()} lines</text>
                <Show when={expanded()[index()]}><box paddingLeft={2}><text wrapMode="word">{part}</text></box></Show>
              </>}</For>
            </scrollbox>
            <text>↑/↓ select · Enter/Space toggle · a expand · c collapse · PgUp/PgDn scroll · Home/End · Esc close</text>
          </box>
        )
      })
      ctx.ui.dialog.set({ size: "xlarge", centered: true })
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
