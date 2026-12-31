# Delivery workflow

One page, six steps. The pack must reach "installed and exercised" — a pack that merely
exists on disk is not a delivery.

1. **Restate and classify.** Restate the need in one line. Ask at most one combined
   question, and only for real preference ambiguity (naming, scope, shape) or private
   parameters (URLs, tokens — never invent placeholder values). Strong signals
   ("a commit helper" → skill; "run this on save" → hook) need no questions.
   Replacement signals ("swap the official dropdown / right column / a tool / the LLM
   adapter") pick the replacement path: shared UI parts and region slots = ui-pack +
   `ctx.replaceSlot` (`references/ui-slots.md`); engine-face targets (named tools /
   services / event listeners) = engine pack + `henira.patches`
   (`references/pack-format.md`) — claim the slot, not the pack: a patch never removes
   the official pack. Swapping a whole official pack is not a declaration — it is
   uninstall + install again (npm second source, settings page). State plainly what is
   being replaced — a UI swap goes live the moment it installs, and an engine swap
   passes a confirmation card (a core-slot target gets a hardened warning).
2. **Plan the slots.** Pick the smallest set of slot directories that delivers the result
   (`references/pack-format.md` is the catalog). For anything that shows up in the UI,
   pick the mount point from `references/ui-slots.md` and copy `templates/ui-pack/`.
   Pure content packs cover most requests; `engine/` is for registering tools, services,
   or events and carries extra disclosure duties (`references/checklist.md`).
3. **Author in the workspace.** Copy the matching template from `templates/` into one
   workspace directory, or write `package.json` and the slot files fresh. Complete the
   manifest checklist in `references/pack-format.md` before installing.
4. **Install with the tool.** `plugin_manager` `action: "install"`, `source` = the
   absolute workspace directory (or `name` = an npm package name for a pack published to
   npm — exactly one of the two). Read the receipt:
   - `applied` — content slots are usable in this session right away; the skills catalog
     refreshes at the next turn, and the command menu refetches the next time you type `/`.
   - `awaiting-confirm` — engine code; tell the user the release card is up in the
     conversation (`references/checklist.md` explains what the card shows). You cannot
     confirm it yourself — that gate belongs to the user; saying the word again raises
     the card again.
   - `failed` — the reason names the class (`[invalid-manifest]`, `[official-collision]`,
     `[version-conflict]`, …). Fix the named cause and install again; bump the version when
     the class is `version-conflict`.
5. **Exercise the capability.** Use it as the installed pack: load the shipped skill via
   the `skill` tool, run the slash command, call the registered tool. The installed pack
   is the first preview — no mock shells, no preview pages, no screenshot tooling.
   For a replacement, "works" means three things: the behavior change is visible where
   the target lives, the pack's row in Settings > Plugins shows the override, and
   disabling the pack restores the official behavior.
6. **Finish on working.** Fix observed defects in the same pack (bump the version, install again).
   When it works, stop — no speculative variants, no unrelated extras. End with the
   delivery report: pack id and version, what you verified and how, and a plain reason
   for every checklist item you skipped.
