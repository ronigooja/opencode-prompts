import { Rpc } from "@opencode/plugin"
import { z } from "zod"

const PreviewPart = z.object({
  text: z.string(),
  source: z.string(),
  items: z.array(z.object({ key: z.string(), text: z.string() })).optional(),
})

const Preview = z.discriminatedUnion("captured", [
  z.object({ captured: z.literal(false) }),
  z.object({ captured: z.literal(true), kind: z.string(), model: z.string(), parts: z.array(PreviewPart) }),
])
export type Preview = z.infer<typeof Preview>

export const Definition = Rpc.define({
  id: "ronigooja.prompts",
  methods: {
    preview: {
      input: z.object({ sessionID: z.string() }),
      output: Preview,
    },
  },
  events: {},
})
