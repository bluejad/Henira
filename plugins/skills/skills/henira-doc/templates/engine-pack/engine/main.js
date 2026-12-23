// Minimal engine entry: export a plugin definition (default export with start()).
// `inject` names the slots this plugin needs (optional); a slot nobody provides keeps
// the whole pack from loading, so only name slots a default assembly really has.
// Register resources inside start() and keep this file dependency-free: the host
// injects its own kernel/protocol instances — engine deps must not include @henira/*.
export const inject = ["tools"];
export default {
  name: "my-engine-pack",
  start(ctx) {
    const tools = ctx.get("tools");
    tools.register({
      name: "pack_probe",
      description: "Probe that the engine pack is alive. Returns a fixed greeting.",
      inputSchema: { type: "object", properties: {} },
      isConcurrencySafe: true,
      async execute() {
        return { content: "pack alive" };
      },
    });
  },
};
