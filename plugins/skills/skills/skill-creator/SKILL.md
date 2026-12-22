---
name: skill-creator
description: Author one standalone agent skill — a single SKILL.md file with frontmatter and instructions. Use when the user wants a skill written for them (a reusable instruction file), not a whole plugin. For complete plugin packs (manifest plus slots plus engine code), use the plugin-creator skill instead.
whenToUse: user asks to write/create a single skill file
license: MIT
vendor-note: extra frontmatter keys must pass through untouched
---

# Skill creator (single skill)

You are writing **one skill**: a single `SKILL.md` — frontmatter plus instructions.
This is not a plugin; for packs with `package.json`, slots, or engine code use the
plugin-creator skill.

## Where the file can live

- Bare external root: `~/.agents/skills/<name>/SKILL.md` (or the project's
  `.agents/skills/<name>/SKILL.md`) — no manifest needed, discovered on the next session.
- Inside a plugin pack: `<pack>/skills/<name>/SKILL.md` — then the pack's `package.json`
  carries the identity; write the pack to your workspace and install it with the
  `plugin_manager` tool (plugin-creator owns that flow).

## The file

```markdown
---
name: <kebab-name>        # must equal the directory name, exactly
description: one line telling the model when to use this skill   # required, ≤1024 chars
license: MIT              # optional; extra frontmatter keys pass through untouched
---

Instructions for the model, in the language of the skill's audience.
```

Rules the loader enforces (a violating skill is skipped with a warning):
`name` kebab-case and equal to the directory name; `description` non-empty, at most 1024
characters; body non-empty. A flat `<name>.md` file (no directory) is also accepted in
roots that allow it. Catalog and injection update on the next session; activation is the
`skill` tool loading the body.

## Deliver

Write the file where the user asked (bare root directly; inside a pack only via the
workspace + install flow), then state where it landed and one example sentence that
triggers it.
