import { realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Context } from "@opencode/plugin/promise/plugin"

// Render current snapshots using the OpenCode 2.4.1 initial renderers. A missing
// key means its current value could not be verified; an empty value is removal.
export async function refreshCore(ctx: Context): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  result.set("core/date", `Today's date: ${new Date().toDateString()}`)
  const environment = await refreshEnvironment(ctx)
  if (environment !== undefined) result.set("core/environment", environment)

  try {
    const { data } = await ctx.reference.list()
    const references = data
      .filter((reference) => reference.description !== undefined)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
    result.set("core/reference-guidance", references.length === 0 ? "" : [
      "Project references provide additional directories that can be accessed when relevant.",
      "<available_references>",
      ...references.flatMap((reference) => [
        "  <reference>",
        `    <name>${reference.name}</name>`,
        `    <path>${reference.path}</path>`,
        `    <description>${reference.description}</description>`,
        "  </reference>",
      ]),
      "</available_references>",
    ].join("\n"))
  } catch {
    // A failed list is not evidence that references were removed.
  }

  return result
}

async function refreshEnvironment(ctx: Context) {
  try {
    const [{ data: vcs }, tmp] = await Promise.all([ctx.vcs.get(), realpath(join(tmpdir(), "opencode"))])
    if (vcs.provider !== undefined && vcs.provider !== "git" && vcs.provider !== "hg") return undefined
    return renderEnvironment(ctx.location, vcs.provider === "git", tmp)
  } catch {
    return undefined
  }
}

export function renderEnvironment(location: { directory: string; project: { directory: string } }, git: boolean, tmp: string) {
  return [
    "Here is some useful information about the environment you are running in:",
    "<env>",
    `  Working directory: ${location.directory}`,
    `  Workspace root folder: ${location.project.directory}`,
    `  Is directory a git repo: ${git ? "yes" : "no"}`,
    `  Platform: ${process.platform}`,
    `  Prefer ${tmp} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`,
    "</env>",
  ].join("\n")
}

type Permissions = NonNullable<Awaited<ReturnType<Context["session"]["get"]>>["permissions"]>

const matches = (value: string, pattern: string) => {
  const regex = pattern.replaceAll("\\", "/").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")
  return new RegExp(`^${regex.endsWith(" .*") ? `${regex.slice(0, -3)}( .*)?` : regex}$`, "s").test(value.replaceAll("\\", "/"))
}

// OpenCode's snapshot hides a tool only when its last action rule denies all resources.
const disabled = (action: string, permissions: Permissions) => {
  const rule = permissions.findLast((rule) => matches(action, rule.action))
  return rule?.resource === "*" && rule.effect === "deny"
}

export const codeModeAvailable = (permissions: Permissions) => !disabled("execute", permissions)

const worktreePrefix = "When you create a worktree outside the current working directory and intend to use it as your primary working directory, consider "
const worktreeCode = `${worktreePrefix}using \`execute\` to call \`tools.opencode.session.move\` and make the worktree the session's working directory.`
const worktreeDirect = `${worktreePrefix}calling \`opencode_session_move\` to make the worktree the session's working directory.`
export const isWorktreeGuidance = (text: string) => text === worktreeCode || text === worktreeDirect

export async function refreshWorktreeGuidance(ctx: Context, permissions: Permissions) {
  if (codeModeAvailable(permissions)) return worktreeCode
  try {
    const tools = await ctx.tool.list()
    const move = tools.find(({ id }) => id === "opencode_session_move")
    return move && !disabled(move.options?.permission ?? move.id, permissions) ? worktreeDirect : ""
  } catch {
    return undefined
  }
}

export async function refreshSkills(ctx: Context, permissions: Permissions) {
  try {
    const { data } = await ctx.skill.list()
    const skills = data.filter(({ id, description, autoinvoke }) => description !== undefined && autoinvoke !== false
      && permissions.findLast(({ action, resource }) => matches("skill", action) && matches(id, resource))?.effect !== "deny")
      .sort((a, b) => a.id.localeCompare(b.id))
    return skills.length ? [
      "Skills provide specialized instructions and workflows for specific tasks.",
      "Use the skill tool to load a skill when a task matches its description.",
      "The user may also invoke a skill directly. When that happens, its instructions appear in the conversation as a <skill_content> block, the same shape the skill tool returns. A skill that is already present this way does not need to be invoked again.",
      "<available_skills>",
      ...skills.flatMap(({ id, name, description }) => ["  <skill>", `    <id>${id}</id>`, `    <name>${name}</name>`, `    <description>${description}</description>`, "  </skill>"]),
      "</available_skills>",
    ].join("\n") : ""
  } catch {
    return undefined
  }
}
