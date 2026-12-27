---

name: henira-doc
description: Answer questions about the Henira agent harness itself — features, settings, mechanisms, mount points (UI slots), and what a plugin pack can contain — and build, install, enable, or debug a complete Henira plugin pack from a user request. Use when the user asks how Henira works or where something mounts, wants a plugin built/installed/fixed, or asks what a pack can contain. For authoring a single standalone skill file only, prefer the skill-creator skill.
whenToUse: user asks a factual question about Henira, its UI mount points, or asks to create/build/install/fix a Henira plugin or plugin pack
license: MIT
vendor-note: extra frontmatter keys must pass through untouched
---

# Henira documentation

Answer questions about Henira from this skill's references and the mechanism documents of
the same checkout — not from memory — and extend Henira through plugin packs installed in
the current profile.

Loading this skill authorizes nothing by itself: questions, design, and review are
read-only (read the references, report findings, change no files); writing files,
installing, and toggling happen only when the user asked for the change.

## Find facts in this order

1. This skill's references — they are written for the task at hand and stay in lockstep
   with the shipped version (same repo, same release).
2. In a development checkout, `docs/20-architecture/*.md` hold the full mechanism design
   (one document per mechanism; `plugins.md` is the plugin system of record). Cite the
   document and the version you read.
3. When an answer depends on a live API you can neither read in the references nor verify
   in a checkout, state what remains unverified. Do not change a configuration to gain a
   tool.

## Read next

The files below live in this skill's base directory (the `skill` tool reports it), and
the table is the complete list: do not enumerate the directory. Read single files on
demand.

| Task                                                              | File                          |
| ----------------------------------------------------------------- | ----------------------------- |
| Which UI mount points exist, where each mounts, how to choose one | `references/ui-slots.md`      |
| Build, install, enable, or debug a plugin pack, step by step      | `references/workflow.md`      |
| Manifest and the seven slot directories, with validation rules    | `references/pack-format.md`   |
| Pre-delivery checklist, failure triage, engine confirmation card  | `references/checklist.md`     |
| Minimal runnable UI pack (mounts a right-sidebar tab)             | `templates/ui-pack/`          |
| Minimal runnable UI **replacement** pack (claims `ui.select`)     | `templates/ui-swap-pack/`     |
| Minimal runnable reply-fence pack (claims `ui.reply-fence.flow`)  | `templates/reply-fence-pack/` |
| Minimal runnable content pack (skills + commands)                 | `templates/content-pack/`     |
| Minimal engine pack skeleton                                      | `templates/engine-pack/`      |
| Minimal engine **replacement** pack (claims an event listener)    | `templates/engine-swap-pack/` |

Copy template files into one workspace directory and adapt them there; never install a
template in place. After installing, `plugin_manager` `action: "list"` shows the pack's
row — `state` and `warnings` decide what you do next (see `references/checklist.md`).
