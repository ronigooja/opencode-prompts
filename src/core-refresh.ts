import type { Context } from "@opencode/plugin/promise/plugin"

// Render current snapshots using the OpenCode 2.4.1 initial renderers. A missing
// key means its current value could not be verified; an empty value is removal.
export async function refreshCore(ctx: Context): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  result.set("core/date", `Today's date: ${new Date().toDateString()}`)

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

type Permissions = NonNullable<Awaited<ReturnType<Context["session"]["get"]>>["permissions"]>

const matches = (value: string, pattern: string) => {
  const regex = pattern.replaceAll("\\", "/").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")
  return new RegExp(`^${regex.endsWith(" .*") ? `${regex.slice(0, -3)}( .*)?` : regex}$`, "s").test(value.replaceAll("\\", "/"))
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
