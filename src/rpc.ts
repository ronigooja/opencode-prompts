import { Rpc } from "@opencode/plugin"
import { z } from "zod"

const Preview = z.discriminatedUnion("captured", [
  z.object({ captured: z.literal(false) }),
  z.object({ captured: z.literal(true), kind: z.string(), model: z.string(), parts: z.array(z.string()) }),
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
