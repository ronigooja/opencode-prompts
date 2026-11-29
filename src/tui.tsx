import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { Definition } from "./rpc.ts"

type Cursor = { part: number; item?: number }

const sourceKinds = ["override", "default", "identity", "instructions", "agent", "plugin", "tools"] as const

const sourceKind = (source: string) => {
  if (source.startsWith("built-in")) return "default"
  if (source === "model identity") return "identity"
  if (source === "instructions") return "instructions"
  if (source === "agent system") return "agent"
  if (source === "plugin") return "plugin"
  if (source === "tools") return "tools"
  return "override"
}

const idOf = (cursor: Cursor) => (cursor.item === undefined ? `${cursor.part}` : `${cursor.part}.${cursor.item}`)
const fmt = (value: number) => value.toLocaleString("en-US")
// A UTF-8 byte heuristic, not a model-specific tokenizer.
const encoder = new TextEncoder()
const estimateTokens = (text: string) => Math.ceil(encoder.encode(text).length / 4)
const tokenLabel = (tokens: number) => `≈ ${fmt(tokens)} ${tokens === 1 ? "token" : "tokens"}`
const verificationLabel = (verification?: string) => {
  switch (verification) {
    case "different": return "Differs from latest request"
    case "unverified": return "Not verified"
    case "from-request": return "From latest request"
    case "not-in-request": return "Not in latest request"
  }
}
const measure = (text: string) => {
  const lines = text === "" ? 0 : text.split("\n").length
  return `${tokenLabel(estimateTokens(text))} · ${fmt(lines)} ${lines === 1 ? "line" : "lines"}`
}

export default Plugin.define({
  id: "ronigooja.prompts.tui",
  setup: (ctx) => {
    const rpc = ctx.client.rpc(Definition)
    const preview = async () => {
      const route = ctx.ui.router.current()
      const sessionID = route.type === "session" ? route.sessionID : undefined
      const location = (sessionID && ctx.data.session.get(sessionID)?.location) || ctx.data.location.default()
      const model = ctx.ui.model.current()
      const result = await rpc.preview({ ...(sessionID ? { sessionID } : {}), ...(model ? { model } : {}) }, { location }).catch(async () => {
        await ctx.ui.dialog.alert({ title: "System prompt", message: "Could not load the prompt preview." })
      })
      if (!result) return
      if (result.kind === "no-request") {
        await ctx.ui.dialog.alert({ title: "System prompt", message: "Send a message first, then run /prompt-preview." })
        return
      }
      ctx.ui.dialog.show(() => {
        let scroll: ScrollBoxRenderable | undefined
        const dimensions = useTerminalDimensions()
        const theme = ctx.theme.surface("dialog")
        const [cursor, setCursor] = createSignal<Cursor>({ part: 0 })
        const [opened, setOpened] = createSignal<ReadonlySet<string>>(new Set())
        const rows = createMemo(() =>
          result.parts.flatMap((part, index) => {
            const head: Cursor = { part: index }
            if (!opened().has(idOf(head))) return [head]
            return [head, ...(part.items ?? []).map((_, item) => ({ part: index, item }))]
          }),
        )
        const total = result.parts.reduce((sum, part) => sum + (part.verification === "from-request" || part.source === "tools" ? 0 : estimateTokens(part.text)), 0)
        const isSelected = (row: Cursor) => idOf(row) === idOf(cursor())
        const ink = (row: Cursor, color: string) => (isSelected(row) ? theme.text.action.primary.focused : color)
        const rowBg = (row: Cursor) => (isSelected(row) ? theme.background.action.primary.focused : undefined)
        const badge = (source: string, row: Cursor) => {
          if (isSelected(row)) return theme.text.action.primary.focused
          const index = sourceKinds.indexOf(sourceKind(source))
          return theme.categorical[index % theme.categorical.length][200]
        }
        const move = (delta: number) => {
          const list = rows()
          const index = list.findIndex((row) => isSelected(row))
          const next = list[Math.max(0, Math.min(list.length - 1, index + delta))]
          if (!next) return
          setCursor(next)
          scroll?.scrollChildIntoView(`prompt-row-${idOf(next)}`)
        }
        const toggle = (row: Cursor) => {
          if (!result.parts[row.part]) return
          setOpened((set) => {
            const next = new Set(set)
            if (next.has(idOf(row))) next.delete(idOf(row))
            else next.add(idOf(row))
            return next
          })
          scroll?.scrollChildIntoView(`prompt-row-${idOf(row)}`)
        }
        const pick = (row: Cursor) => {
          setCursor(row)
          toggle(row)
        }
        const expandAll = () =>
          setOpened(
            new Set(
              result.parts.flatMap((part, index) => [
                idOf({ part: index }),
                ...(part.items ?? []).map((_, item) => idOf({ part: index, item })),
              ]),
            ),
          )
        const collapseAll = () => {
          setOpened(new Set<string>())
          setCursor((current) => ({ part: current.part }))
        }
        const pageSize = () => Math.max(1, (scroll?.viewport.height || dimensions().height - 8) - 1)
        ctx.keymap.layer(() => ({
          mode: "modal",
          commands: [
            { bind: "up", run: () => move(-1) },
            { bind: "down", run: () => move(1) },
            { bind: "return", run: () => toggle(cursor()) },
            { bind: "space", run: () => toggle(cursor()) },
            { bind: "a", run: expandAll },
            { bind: "c", run: collapseAll },
            { bind: "pageup", run: () => scroll?.scrollBy(-pageSize()) },
            { bind: "pagedown", run: () => scroll?.scrollBy(pageSize()) },
            { bind: "home", run: () => scroll?.scrollTo(0) },
            { bind: "end", run: () => scroll?.scrollTo(scroll.scrollHeight) },
            { bind: "escape", run: () => ctx.ui.dialog.clear() },
          ],
        }))
        const keys = [
          ["↑↓", "move"],
          ["Enter", "toggle"],
          ["a", "all"],
          ["c", "none"],
          ["PgUp/Dn", "scroll"],
          ["Esc", "close"],
        ] as const
        return (
          <box padding={1} gap={1}>
            <box flexDirection="row" gap={1}>
              <text wrapMode="none" flexShrink={0}>
                <span style={{ fg: theme.background.base, bg: theme.hue.accent[500], attributes: TextAttributes.BOLD }}> {result.kind} </span>
              </text>
              <text fg={theme.text.base} wrapMode="none" truncate>{result.model}</text>
              <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>{result.parts.length} blocks · {tokenLabel(total)}</text>
            </box>
            <scrollbox
              ref={(element: ScrollBoxRenderable) => (scroll = element)}
              maxHeight={Math.max(6, dimensions().height - 8)}
              contentOptions={{ minHeight: 0 }}
            >
              <For each={result.parts}>
                {(part, partIndex) => {
                  const head = (): Cursor => ({ part: partIndex() })
                  const headOpen = () => opened().has(idOf(head()))
                  return (
                    <box flexDirection="column" paddingBottom={1}>
                      <box
                        id={`prompt-row-${partIndex()}`}
                        backgroundColor={rowBg(head())}
                        onMouseUp={(event) => {
                          event.stopPropagation()
                          pick(head())
                        }}
                      >
                        <text fg={ink(head(), theme.text.base)} wrapMode="none" truncate>
                          {headOpen() ? "▼" : "▶"} [{partIndex()}]{" "}
                          <span style={{ fg: badge(part.source, head()), attributes: TextAttributes.BOLD }}>{part.source}</span>{" "}
                          <span style={{ fg: ink(head(), theme.text.muted) }}>{part.source === "tools"
                            ? `${fmt(part.items?.length ?? 0)} tools`
                            : measure(part.text)}</span>
                          <Show when={verificationLabel(part.verification)}>
                            {(label) => <span style={{ fg: ink(head(), theme.text.muted) }}> · {label()}</span>}
                          </Show>
                        </text>
                      </box>
                      <Show when={headOpen()}>
                        <For each={part.items ?? []}>
                          {(item, itemIndex) => {
                            const row = (): Cursor => ({ part: partIndex(), item: itemIndex() })
                            const itemOpen = () => opened().has(idOf(row()))
                            return (
                              <>
                                <box
                                  id={`prompt-row-${partIndex()}.${itemIndex()}`}
                                  paddingLeft={2}
                                  backgroundColor={rowBg(row())}
                                  onMouseUp={(event) => {
                                    event.stopPropagation()
                                    pick(row())
                                  }}
                                >
                                  <text fg={ink(row(), theme.text.base)} wrapMode="none" truncate>
                                    {itemOpen() ? "▼" : "▶"} {item.key}{" "}
                                    <span style={{ fg: ink(row(), theme.text.muted) }}>{measure(item.text)}</span>
                                    <Show when={verificationLabel(item.verification)}>
                                      {(label) => <span style={{ fg: ink(row(), theme.text.muted) }}> · {label()}</span>}
                                    </Show>
                                  </text>
                                </box>
                                <Show when={itemOpen()}>
                                  <box paddingLeft={5}>
                                    <Show when={part.source === "tools" && item.captured}>
                                      <text fg={theme.text.base}>Prepared by OpenCode</text>
                                    </Show>
                                    <text fg={theme.text.muted} wrapMode="word">{item.text || "(empty)"}</text>
                                    <Show when={item.requestText}>
                                      {(text) => <>
                                        <text fg={theme.text.base}>From latest request</text>
                                        <text fg={theme.text.muted} wrapMode="word">{text()}</text>
                                      </>}
                                    </Show>
                                  </box>
                                </Show>
                              </>
                            )
                          }}
                        </For>
                        <Show when={!part.items?.length}>
                          <box paddingLeft={3}>
                            <text fg={theme.text.muted} wrapMode="word">{part.text || "(empty)"}</text>
                          </box>
                        </Show>
                      </Show>
                    </box>
                  )
                }}
              </For>
            </scrollbox>
            <text wrapMode="none" truncate>
              <span style={{ fg: theme.text.base, bg: theme.background.raised.high }}> ↑↓ </span>
              <span style={{ fg: theme.text.muted }}> move  </span>
              <span style={{ fg: theme.text.base, bg: theme.background.raised.high }}> Enter </span>
              <span style={{ fg: theme.text.muted }}> toggle  </span>
              <span style={{ fg: theme.text.base, bg: theme.background.raised.high }}> a </span>
              <span style={{ fg: theme.text.muted }}> all  </span>
              <span style={{ fg: theme.text.base, bg: theme.background.raised.high }}> c </span>
              <span style={{ fg: theme.text.muted }}> none  </span>
              <span style={{ fg: theme.text.base, bg: theme.background.raised.high }}> PgUp/Dn </span>
              <span style={{ fg: theme.text.muted }}> scroll  </span>
              <span style={{ fg: theme.text.base, bg: theme.background.raised.high }}> Esc </span>
              <span style={{ fg: theme.text.muted }}> close</span>
            </text>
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
