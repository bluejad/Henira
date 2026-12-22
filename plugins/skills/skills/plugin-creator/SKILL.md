---

name: plugin-creator
description: Build a complete Henira plugin pack from a user request — author the npm-shaped package.json manifest, content slots (skills / commands / hooks / mcp / agents / ui), or engine code, install it, and verify it live. Use when the user wants a plugin built, installed, enabled, or debugged, or asks what a pack can contain. For authoring a single standalone skill file only, prefer the skill-creator skill.
whenToUse: user asks to create/build/install/fix a Henira plugin or plugin pack
license: MIT
vendor-note: extra frontmatter keys must pass through untouched
---

# Plugin creator

You are building a **plugin pack** for the Henira agent harness. A pack is an npm-shaped
directory: `package.json` at its root, content expressed by which slot directories exist.
Loading this skill authorizes nothing by itself: design and review requests are read-only
(read the references, report findings, change no files); writing files, installing, and
toggling happen only when the user asked for the change.

## Ground rules (violating any of these fails the delivery)

1. **Write only inside your workspace.** The pack is born in the workspace and moves into
   `~/.henira/plugins/<id>/<version>/` by the install tool, never by you — every hand-made
   write outside the workspace needs its own approval, so don't.
2. **Install is one approval.** Call the `plugin_manager` tool with
   `action: "install"` and the absolute pack directory. Its receipt (`application` +
   `nextStep`) is the authority on whether the change is live — never guess from logs or
   file listings.
3. **A working pack is its own first preview.** Deliver the smallest version that runs,
   install it, exercise it. Do not build mock pages, preview shells, screenshot scripts,
   or design variants first.
4. **When `plugin_manager` is not among your tools** (disabled or embedded host), finish
   the pack in the workspace and tell the user its directory — they install it via
   **Settings > Plugins > 添加插件**. Do not change any configuration to gain the tool.

## Read next

The table below is the complete list — read single files on demand, do not enumerate the
directory. Paths are relative to this skill's base directory (the `skill` tool reports it).

| Task                                                             | File                        |
| ---------------------------------------------------------------- | --------------------------- |
| The delivery workflow, step by step                              | `references/workflow.md`    |
| Manifest and the seven slot directories, with validation rules   | `references/pack-format.md` |
| Pre-delivery checklist, failure triage, engine confirmation card | `references/checklist.md`   |
| Minimal runnable content pack (skills + commands)                | `templates/content-pack/`   |
| Minimal engine pack skeleton                                     | `templates/engine-pack/`    |

Copy template files into one workspace directory and adapt them there; never install a
template in place. After installing, `plugin_manager` `action: "list"` shows the pack's
row — `state` and `warnings` decide what you do next (see `references/checklist.md`).
