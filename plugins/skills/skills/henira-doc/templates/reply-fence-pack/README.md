# reply-fence-pack template

Minimal runnable UI pack: claims the `ui.reply-fence.flow` reply-fence slot — every
` ```flow ` code block inside an assistant reply renders as a step list instead of
plain code.

- Copy this whole directory into one workspace directory and adapt it there; never
  install a template in place.
- The claim key's suffix is the fence **language word** (lowercased, e.g. `mermaid`,
  `json`, or your own invented tag). One language, one claimant: a second third-party
  claim on the same language throws and that pack fails to load (first installed wins).
  No official default part exists on this seam — an unclaimed language renders the
  plain code block, and disable/uninstall returns it automatically (no page reload).
- The component receives `lang` / `code` / `streaming` / `meta` / `ctx` / `children`
  (contract `ReplyFenceProps` in `@henira/ui-foundation`):
  - render `children` = **wrap** the official code block (keep the code, add a shell);
  - skip `children` = **replace** the block entirely (draw a chart / interactive UI);
  - during streaming (`streaming === true`) the body may be partial — render what you
    have; it fills in as the reply streams.
- Interactions that need the model (not local state like sorting/grading) go through
  `props.ctx.client.prompt(props.ctx.sessionId, "[界面动作] …")` — prefix the message
  with the `[界面动作]` marker so the model knows it came from the UI.
- The manifest `henira.ui.slots` must list every key you claim; write a skill teaching
  the model WHEN and HOW to emit your fence tag (see the sibling packs) — that skill
  is what makes the model actually use your renderer.
- No build step: `ui/main.js` ships as plain ESM; React resolves through the host's
  import map.
