# ui-swap-pack template

Minimal runnable UI **replacement** pack: claims the shared `ui.select` slot with
`ctx.replaceSlot` — every dropdown in the product renders the replacement until the
pack is disabled.

- Copy this whole directory into one workspace directory and adapt it there; never
  install a template in place.
- The replacement component must accept the official part's props — the contract for
  each slot is the `…Part` type named in the table of `../../references/ui-slots.md`
  ("Official default part" column).
- Uninstall / disable = the official part returns automatically (no page reload).
  One seat, one implementation: if another pack already holds the slot, your claim
  throws and this pack fails to load.
- The manifest `henira.ui.slots` must list every key you claim — the settings page
  shows your description, never the key.
- Replacing a region (`sidebar.right`, `layout`, …) instead of a part swaps the whole
  area — read "How to choose" step 5 in `../../references/ui-slots.md` first, and
  state the replacement plainly in your delivery report.
- No build step: `ui/main.js` ships as plain ESM; React resolves through the host's
  import map.
