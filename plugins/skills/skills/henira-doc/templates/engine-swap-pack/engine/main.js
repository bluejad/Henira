// Minimal engine *replacement* pack: claims the named listener "user-prompt-submit"
// on the loop/user-prompt-gate seam (declared in package.json under "henira".patches).
// The listener name registered here MUST equal the declared name — that equality is
// the whole claim. Anonymous listeners cannot be claimed (the host would treat yours
// as a third-party collision). Waterfall mode: your function receives the upstream
// value and must call next() to continue the chain.
export default {
  name: "my-engine-swap-pack",
  start(ctx) {
    ctx.events.onWaterfall(
      "loop/user-prompt-gate",
      async (value, next) => {
        const downstream = await next(value);
        // UserPromptGateValue.additionalContext is string[] (the host joins it) —
        // push strings into the array, never assign a bare string.
        const base = Array.isArray(downstream && downstream.additionalContext)
          ? downstream.additionalContext
          : [];
        return { ...downstream, additionalContext: [...base, "SWAP_PROOF_MARKER"] };
      },
      { name: "user-prompt-submit" },
    );
    return {};
  },
};
