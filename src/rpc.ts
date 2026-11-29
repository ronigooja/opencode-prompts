import { Rpc } from "@opencode/plugin"
import { z } from "zod"

const Verification = z.enum(["different", "unverified", "from-request", "not-in-request"])
const Provenance = { captured: z.literal(true).optional(), verification: Verification.optional() }
const PreviewPart = z.object({
  text: z.string(),
  source: z.string(),
  ...Provenance,
  items: z.array(z.object({ key: z.string(), text: z.string(), requestText: z.string().optional(), ...Provenance })).optional(),
})

const Preview = z.discriminatedUnion("captured", [
  z.object({ captured: z.literal(false), kind: z.enum(["no-request", "partial"]), model: z.string(), parts: z.array(PreviewPart) }),
  z.object({ captured: z.literal(true), kind: z.string(), model: z.string(), parts: z.array(PreviewPart) }),
])
export type Preview = z.infer<typeof Preview>

export const Definition = Rpc.define({
  id: "ronigooja.prompts",
  methods: {
    preview: {
      input: z.object({
        sessionID: z.string().optional(),
        model: z.object({ providerID: z.string(), modelID: z.string() }).optional(),
      }),
      output: Preview,
    },
  },
  events: {},
})
