import { Rpc } from "@opencode/plugin/rpc";

export const MystatusRpc = Rpc.define({
  id: "opencode-mystatus",
  methods: {
    openaiUsage: {
      input: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      errors: {},
      output: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: [
              "ready",
              "no-account",
              "unsupported-auth",
              "cli-unavailable",
            ],
          },
          windows: {
            type: "array",
            items: {
              type: "object",
              properties: {
                usedPercent: { type: "number" },
                limitWindowSeconds: { type: "number" },
                resetAfterSeconds: { type: "number" },
              },
              required: [
                "usedPercent",
                "limitWindowSeconds",
                "resetAfterSeconds",
              ],
              additionalProperties: false,
            },
          },
        },
        required: ["status", "windows"],
        additionalProperties: false,
      },
    },
  },
  events: {},
});
