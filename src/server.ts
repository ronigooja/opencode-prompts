import { Plugin } from "@opencode/plugin"
import type { Context } from "@opencode/plugin/promise/plugin"
import type { SessionHooks } from "@opencode/plugin/promise/session"
import { codeModeAvailable, isWorktreeGuidance, refreshCore, refreshSkills, refreshWorktreeGuidance } from "./core-refresh.ts"
import { captureInstructionSources, localInstructions, refreshInstructionFiles } from "./instructions.ts"
import { replayMcpGuidance } from "./mcp-guidance.ts"
import { promptFor } from "./prompt.ts"
import { Definition, type Preview } from "./rpc.ts"
import { inspectTools, previewTools } from "./tools.ts"
import { digest, inspectPrompt } from "./verify.ts"

type Parts = Preview["parts"]
type Item = NonNullable<Parts[number]["items"]>[number]
type Model = { providerID: string; modelID: string }
type History = Awaited<ReturnType<Context["session"]["context"]>>
const coreInstructions = "core/instructions"
const mcp = "core/mcp-guidance"
const catalog = "core/codemode"
const catalogReplacement = "The Code Mode tool catalog has changed. This catalog supersedes the previous Code Mode tool catalog.\n\n"
const machineKey = "core/machines"
const environmentKey = "core/environment"
const environmentReplacement = "The environment you are running in is now:\n"
const unavailable = { text: "", verification: "unverified" } as const
const status = (verification: Item["verification"]) => verification ? { verification } : {}

export function previewParts(system: SessionHooks["context"]["system"], file?: string, agentSystem?: string): Parts {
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

const noticesFor = (history: History | undefined, key: string) => (history ?? []).flatMap((message) => {
  const metadata = message.metadata
  return message.type === "system" && metadata?.notice === "instructions"
    && Array.isArray(metadata.instructionSources) && metadata.instructionSources.includes(key) ? [message] : []
})

function latestFullNotice(history: History | undefined, key: string, prefix: string, removed?: string) {
  const notice = noticesFor(history, key).at(-1)
  if (!notice || !Array.isArray(notice.metadata?.instructionSources) || notice.metadata.instructionSources.length !== 1) return undefined
  if (notice.text === removed) return ""
  return notice.text.startsWith(prefix) ? notice.text.slice(prefix.length) : undefined
}

async function modelIdentity(ctx: Context, model: Model) {
  try {
    const { data } = await ctx.model.list()
    const match = data.find((entry) => entry.providerID === model.providerID && entry.id === model.modelID)
    return match && `# Your Model\n- Name: ${match.name}\n- Provider ID: ${model.providerID}\n- Model ID: ${model.modelID}`
  } catch {
    return undefined
  }
}

const modelLabel = (model?: Model) => model ? `${model.providerID}/${model.modelID}` : ""
const entryItem = (key: string, value: unknown): Item => ({
  key: `api/${key}`,
  text: `<context key="${key}">\n${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n</context>`,
})

type Entry = {
  kind: string
  agentID: string
  model: Model
  parts: Parts
  tools?: SessionHooks["context"]["tools"]
  historyStart?: string
  updatedKeys: ReadonlySet<string>
  historyKnown: boolean
  mcpNotices: { text: string }[]
  environmentNotice?: string
  instructionSources?: Awaited<ReturnType<typeof captureInstructionSources>>
}
type Outbound = {
  digests: Map<string, string>
  tools?: ReturnType<typeof previewTools>
  texts?: Map<string, string>
  extra?: string[]
  complete?: boolean
  uncertain?: ReadonlySet<string>
}

const itemKey = (key: string) => `instruction:${key}`
const pluginKey = (text: string) => `plugin:${digest(text)}`
const includesInOrder = (sent: readonly string[] | undefined, expected: string[]) => {
  let i = 0
  for (const hash of sent ?? []) if (hash === expected[i]) i++
  return i === expected.length
}

export default Plugin.define({
  id: "ronigooja.prompts",
  setup: async (ctx) => {
    const captured = new Map<string, Entry>()
    const outbound = new Map<string, Outbound | undefined>()
    let sendSequence = 0
    const pending = new Map<string, number>()

    const hook = (kind: string) => async (event: SessionHooks["context"]) => {
      const { system: agentSystem } = (await ctx.agent.get({ agentID: event.agent })).data
      const prompt = await promptFor(event.model.id, agentSystem)
      const first = event.system[0]
      if (prompt && first) event.system[0] = {
        ...first,
        text: prompt.text,
        metadata: {
          ...first.metadata,
          "ronigooja.prompts.file": { name: prompt.file, digest: digest(prompt.text) },
        },
      }
      if (kind !== "context") return
      const tools = event.tools && structuredClone(event.tools)
      const parts = previewParts(event.system, first && prompt ? prompt.file : undefined, agentSystem)
      const core = parts.flatMap((part) => part.items ?? []).find((item) => item.key === coreInstructions)
      const previous = captured.get(event.sessionID)
      const history = await ctx.session.context({ sessionID: event.sessionID }).catch(() => undefined)
      const updatedKeys = new Set<string>()
      for (const message of history ?? []) {
        if (message.type === "system" && message.metadata?.notice === "instructions" && Array.isArray(message.metadata.instructionSources)) {
          for (const key of message.metadata.instructionSources) if (typeof key === "string") updatedKeys.add(key)
        }
      }
      captured.set(event.sessionID, {
        kind,
        agentID: event.agent,
        model: { providerID: event.model.providerID, modelID: event.model.id },
        parts,
        tools,
        historyStart: history?.[0]?.id,
        historyKnown: history !== undefined,
        mcpNotices: noticesFor(history, mcp).map(({ text }) => ({ text })),
        environmentNotice: latestFullNotice(history, environmentKey, environmentReplacement),
        updatedKeys,
        instructionSources: core && (previous?.historyStart === history?.[0]?.id && previous?.parts.some((part) => part.items?.some((item) => item.key === coreInstructions && item.text === core.text))
          ? previous.instructionSources : await captureInstructionSources(core.text)),
      })
    }

    const observe = async (event: SessionHooks["http.request"] | SessionHooks["experimental.ws.send"]) => {
      if (event.kind !== "primary") return
      const seq = ++sendSequence
      const id = event.sessionID
      pending.set(id, seq)
      const baseline = captured.get(id)
      const model = `${event.model.providerID}/${event.model.id}`
      const toolBaseline = baseline && modelLabel(baseline.model) === model && baseline.agentID === event.agent ? baseline.tools : undefined
      // A primary send can be observed even when its payload cannot be compared.
      outbound.set(id, { digests: new Map(), tools: previewTools(toolBaseline, undefined) })
      try {
        const text = "frame" in event ? event.frame : await event.request.clone().text()
        if (pending.get(id) !== seq) return
        const payload = JSON.parse(text)
        const tools = previewTools(toolBaseline, inspectTools(payload))
        outbound.set(id, { digests: new Map(), tools })
        const parts = baseline && modelLabel(baseline.model) === model ? baseline.parts : []
        const inspected = inspectPrompt(payload, parts.map((part) => part.text))
        if (!inspected) return
        const { proof, extra, overlap, ambiguous, incomplete } = inspected
        const digests = new Map<string, string>()
        const texts = new Map<string, string>()
        const remember = (key: string, text: string) => {
          digests.set(key, digest(text))
          if (text) texts.set(key, text)
        }
        let complete = !!baseline?.historyKnown && !incomplete && !overlap && !ambiguous
          && extra.length === 0 && parts.length > 0 && !proof.blocks.includes("different")
        const uncertain = new Set([...baseline?.updatedKeys ?? []].map(itemKey))
        for (const [i, part] of parts.entries()) {
          if (i === 0 && proof.mapped[i]) digests.set("base", proof.mapped[i])
          if (part.source === "instructions" && proof.blocks[i] === "match"
            && part.text !== part.items?.map((item) => item.text).join("\n\n")) complete = false
          if (proof.blocks[i] !== "match") continue
          if (i === 0) digests.set("base", digest(part.text))
          if (part.source === "model identity") digests.set("identity", digest(part.text))
          if (part.source === "plugin" && isWorktreeGuidance(part.text)) remember("worktree", part.text)
          if (part.source === "plugin") digests.set(pluginKey(part.text), digest(part.text))
          if (part.text !== part.items?.map((item) => item.text).join("\n\n")) continue
          for (const item of part.items ?? []) {
            if (baseline?.historyKnown && !baseline.updatedKeys.has(item.key)) remember(itemKey(item.key), item.text)
            else if (item.key === mcp && baseline?.historyStart && baseline.mcpNotices.length
              && includesInOrder(proof.notices, baseline.mcpNotices.map(({ text }) => digest(text)))) {
              const sent = replayMcpGuidance(item.text, baseline.mcpNotices)
              if (sent !== undefined) remember(itemKey(item.key), sent)
            } else if (item.key === environmentKey && baseline?.environmentNotice
              && proof.notices?.includes(digest(environmentReplacement + baseline.environmentNotice))) {
              remember(itemKey(item.key), `Here is some useful information about the environment you are running in:\n${baseline.environmentNotice}`)
            }
          }
        }
        const attributableExtra = !incomplete && !overlap && parts.length > 0 && proof.blocks.every((block) => block === "match")
        outbound.set(id, { digests, tools, texts, extra: attributableExtra ? extra : [], complete, uncertain })
      } catch {
        // Unsupported transport payloads cannot verify the preview.
      } finally {
        if (pending.get(id) === seq) pending.delete(id)
      }
    }

    await ctx.session.hook("context", hook("context"))
    await ctx.session.hook("compaction", hook("compaction"))
    await ctx.session.hook("generate", hook("generate"))
    await ctx.session.hook("http.request", observe)
    await ctx.session.hook("experimental.ws.send", observe)
    await ctx.rpc.register(Definition, {
      preview: async ({ sessionID, model: selected }): Promise<Preview> => {
        const found = sessionID ? captured.get(sessionID) : undefined
        const latest = sessionID ? outbound.get(sessionID) : undefined
        if (!latest) return { captured: false, kind: "no-request", model: "", parts: [] }
        const [session, history, entries, core] = await Promise.all([
          sessionID ? ctx.session.get({ sessionID }).catch(() => undefined) : undefined,
          sessionID ? ctx.session.context({ sessionID }).catch(() => undefined) : undefined,
          sessionID ? ctx.session.instructions.entry.list({ sessionID }).catch(() => undefined) : [],
          refreshCore(ctx),
        ])
        const model = selected ?? (session?.model && { providerID: session.model.providerID, modelID: session.model.id }) ?? found?.model
        const agentID = session?.agent ?? found?.agentID
        const agent = agentID ? await ctx.agent.get({ agentID }).then((result) => result.data, () => undefined) : undefined
        const prompt = model && !agent?.system ? await promptFor(model.modelID) : undefined
        const sameSelection = Boolean(found && found.agentID === agentID && modelLabel(model) === modelLabel(found.model))
        const snapshot = found?.parts.flatMap((part) => part.items ?? []) ?? []
        const snapshotMap = new Map(snapshot.map((item) => [item.key, item.text]))

        const permissions = session && agent?.permissions && [...agent.permissions, ...(session.permissions ?? [])]
        const [knownFiles, skills, identity, worktree] = await Promise.all([
          found?.instructionSources && refreshInstructionFiles(found.instructionSources),
          permissions && refreshSkills(ctx, permissions),
          model && found?.parts.some((part) => part.source === "model identity") && modelIdentity(ctx, model),
          permissions && refreshWorktreeGuidance(ctx, permissions),
        ])
        if (skills !== undefined) core.set("core/skill-guidance", skills)
        const local = await localInstructions(ctx.location.directory, ctx.location.project.directory, knownFiles?.files)
        const files = [knownFiles?.text, local].filter(Boolean).join("\n\n")
        if (files || knownFiles?.complete) core.set(coreInstructions, files)

        const mcpNotices = noticesFor(history, mcp)
        // A hook's instruction items are the active epoch's initial values, not the latest deltas.
        const baseline = sameSelection && found?.historyStart && found.historyStart === history?.[0]?.id
          ? snapshotMap.get(mcp) ?? "" : undefined
        const mcpText = replayMcpGuidance(baseline, mcpNotices.map(({ text }) => ({ text })))
        if (mcpText !== undefined) core.set(mcp, mcpText)
        const catalogText = latestFullNotice(history, catalog, catalogReplacement,
          "The `execute` tool is no longer available. Permitted tools are now available as direct tool calls.")
        if (permissions && !codeModeAvailable(permissions)) core.set(catalog, "")
        const machineText = latestFullNotice(history, machineKey, "The available machines have changed. This list supersedes the previous available machines list.\n",
          "Other machines are no longer available. Do not use any previously listed machine.")
        if (machineText !== undefined) core.set(machineKey, machineText)

        const currentHash = (key: string, text: string, uncertain = false): Item["verification"] => {
          if (!text || uncertain) return "unverified"
          const hash = digest(text)
          const previous = latest.digests.get(key)
          if (previous === hash) return undefined
          if (previous) return "different"
          return latest.complete && !latest.uncertain?.has(key) ? "not-in-request" : "unverified"
        }
        const capturedFallback = (key: string, text?: string) => text
          ? { text, captured: true as const, ...status(currentHash(key, text)) }
          : unavailable

        const parts: Parts = []
        if (agent?.system) parts.push({ source: "agent system", text: agent.system, ...status(currentHash("base", agent.system)) })
        else if (prompt) parts.push({ source: `prompts/${prompt.file}`, text: prompt.text, ...status(currentHash("base", prompt.text, !agent)) })
        else {
          const base = found?.parts[0]
          parts.push({ source: base?.source ?? "built-in default", ...capturedFallback("base", base?.text) })
        }
        const instructionPart = found?.parts.find((part) => part.source === "instructions")
        const entryMap = new Map(entries?.map(({ key, value }) => {
          const item = entryItem(key, value)
          return [item.key, item.text]
        }))
        const items: Item[] = []
        const sentItems = [...latest.texts?.keys() ?? []].filter((key) => key.startsWith("instruction:")).map((key) => key.slice("instruction:".length))
        const candidates = new Set([...snapshotMap.keys(), ...core.keys(), ...entryMap.keys(), ...sentItems, ...(mcpNotices.length ? [mcp] : [])])
        for (const key of candidates) {
          const text = key.startsWith("api/") ? entries && (entryMap.get(key) ?? "") : core.get(key)
          if (text === "") {
            const sent = latest.texts?.get(itemKey(key))
            if (sent) items.push({ key, text: sent, verification: "from-request" })
            continue
          }
          const fallback = key === mcp ? undefined : (key === catalog ? catalogText : undefined) ?? snapshotMap.get(key)
          if (text === undefined) items.push({ key, ...capturedFallback(itemKey(key), fallback) })
          else items.push({ key, text, ...status(currentHash(itemKey(key), text, key === coreInstructions && !knownFiles?.complete)) })
        }
        const text = items.filter((item) => item.verification !== "from-request").map((item) => item.text).filter(Boolean).join("\n\n")
        if (items.length || instructionPart) parts.push({ source: "instructions", text, items, ...status(items.length ? undefined : "unverified") })
        let displayedWorktree = false
        const addWorktree = () => {
          if (worktree) parts.push({ source: "plugin", text: worktree, ...status(currentHash("worktree", worktree)) })
          else if (worktree === "") {
            const sent = latest.texts?.get("worktree")
            if (sent) parts.push({ source: "plugin", text: sent, verification: "from-request" })
          }
        }
        for (const part of found?.parts.slice(1) ?? []) {
          if (part.source === "instructions") continue
          if (part.source === "model identity" && identity) {
            parts.splice(1, 0, { source: part.source, text: identity, ...status(currentHash("identity", identity)) })
          } else if (part.source === "plugin" && isWorktreeGuidance(part.text) && worktree !== undefined) {
            if (!displayedWorktree) addWorktree()
            displayedWorktree = true
          } else parts.push({ source: part.source, ...capturedFallback(part.source === "model identity" ? "identity" : pluginKey(part.text), part.text) })
        }
        if (!displayedWorktree) addWorktree()
        for (const text of latest.extra ?? []) parts.push({ source: "outbound system", text, verification: "from-request" })
        if (latest.tools) parts.push(latest.tools)
        const result = { model: modelLabel(model), parts }
        return found ? { captured: true, kind: found.kind, ...result } : { captured: false, kind: "partial", ...result }
      },
    })
  },
})
