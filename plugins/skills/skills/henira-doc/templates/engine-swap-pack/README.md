# engine-swap-pack template

Minimal engine **replacement** pack: claims one named event listener on a seam via
`"henira".patches` and registers a same-named listener in `engine/main.js`.

- Copy this whole directory into one workspace directory and adapt it there; never
  install a template in place.
- The `name` declared in `patches` and the `{ name }` in the listener registration
  must be equal — that equality is the claim. Anonymous listeners cannot be claimed.
- Declaring without implementing = the pack turns `failed` and the official listener
  keeps serving. Two packs claiming the same listener = first installed wins, the
  second fails wholesale.
- Seams with named official listeners: `loop/pre-step`, `loop/user-prompt-gate`,
  `loop/turn-stopping`, `tools/pre-execute`, `tools/post-execute`.
- Other engine-face replacement shape: a named service = `patches: [{ "service":
  "<slot>" }]` plus a definition whose `name` equals the slot. There is no whole-pack
  replacement declaration — swapping an entire official pack is uninstall + install
  again (npm second source). See `../../references/pack-format.md`.
- Engine packs wait behind the release card in the conversation before taking
  effect; a core-slot target gets a hardened warning on that card, and a failed
  replacement falls back to the official implementation automatically.
- Keep `engine/main.js` dependency-free — the host injects its own kernel/protocol
  instances; `@henira/*` deps are forbidden.
