# ui-pack template

Minimal runnable UI pack: one tab panel in the right sidebar (`sidebar.right.tab`).

- Copy this whole directory into one workspace directory and adapt it there; never
  install a template in place.
- Keep `package.json` `name` (pack id), `henira.ui.title`, and every `slots[].description`
  in human words — those are the lines users see in Settings > Plugins.
- The tab label is the component function's name in `ui/main.js`; rename it to your
  feature.
- Mount a different slot? Pick from `../../references/ui-slots.md` and change the key in
  both the manifest `henira.ui.slots` and the `ctx.registerSlot` call — the two must
  agree (mismatches are warned in the manager and unregistered keys ship nothing).
- No build step: `ui/main.js` ships as plain ESM; React imports resolve through the
  host's import map. Keep files under `ui/` (built artifacts at `henira.ui.entry`).
