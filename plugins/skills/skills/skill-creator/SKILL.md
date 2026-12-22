---

name: skill-creator
description: Create a Henira plugin pack or skill from a user request — plan slots, author package.json and content, verify in a fresh session, and report what to say next. Use when the user wants a plugin, a skill, hooks, commands, MCP wiring, or a UI extension built for them.
whenToUse: user asks to create/build a plugin or skill
license: MIT
vendor-note: extra frontmatter keys must pass through untouched
---

# Skill: create a Henira plugin

You are creating a **content pack** for the Henira agent harness. A pack is a version
directory on disk; installation = the directory exists (there is no installer and no
market). Everything below is the whole contract — you do not need other docs.

## Where packs live

- User packs: `~/.henira/plugins/<pack-id>/<version>/` — one directory per version,
  **versions are immutable** (fix forward: write a new version directory, never edit an
  old one). The highest version wins. **This is the only working location in v1** —
  project-level packs are planned but the loader does not scan them yet (do not create
  them until it does).
- Pack data (`plugins-data/<pack-id>/`) survives uninstall by default — never store
  anything into the pack directory at runtime.

## package.json (required)

Minimal npm-shaped manifest at the pack root (M7 / D-105). **`name` must equal the
pack directory id exactly** — the loader skips any version directory where `name`
differs from the directory id:

```json
{
  "name": "my-pack",
  "version": "1.0.0",
  "description": "one line"
}
```

`name` / `version` / `description` are the standard npm fields and double as the pack
id / version / description. Henira-specific fields live in two places: the engine
compatibility gate goes in the standard npm `engines` object as `engines.henira`
(e.g. `{ "engines": { "henira": "^0.2" } }`), and the `ui` / `engine` sections live
under the `"henira"` key (`"henira": { "ui": { ... }, "engine": { ... } }`). What the
pack ships is expressed by which directories exist (`skills/`, `commands/`, `hooks/`,
`mcp/`, `agents/`, `ui/`, `engine/`) — pure content packs need nothing beyond the
three fields above. `name` here is the pack id, not a display label.

## Content slots (any combination, none required)

| Directory                | Content                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skills/<name>/SKILL.md` | skill instructions     | frontmatter `name` **must equal** the directory name (kebab-case) and `description` non-empty ≤1024 chars; body non-empty; extra frontmatter keys are passed through. Flat `<name>.md` also allowed here                                                                                                                                                                                                                                                                                                                                                 |
| `commands/<name>.md`     | slash command          | frontmatter `description`; body with optional `$ARGUMENTS` placeholder. Shipped (plugin-commands): each session registers it as a slash command and replaces `$ARGUMENTS` with what the user typed after the command name; effective from the next session                                                                                                                                                                                                                                                                                               |
| `hooks/`                 | hook files             | `event` must be a known engine event, `matcher` a valid regex, `type` process/shell, `command` non-empty, `timeout` numeric. Shipped (plugin-hooks): the command runs with the event payload JSON on **stdin** (no env-var channel). To inject context, stdout must be a JSON object — plain text is ignored: `{"hookSpecificOutput":{"hookEventName":"<the firing event>","additionalContext":"…"}}`. The `hookEventName` discriminator is required and must match, and only SessionStart / UserPromptSubmit inject it (session opening / request tail) |
| `mcp/*.json`             | MCP server declaration | reference credentials by name — **never write API keys into pack files**; the reference syntax is `${credential:<name>}` in `env`/`url` values, resolved from the host `credentials.json` at load time (missing entry → that server is skipped, fail-closed)                                                                                                                                                                                                                                                                                             |
| `agents/`                | subagent kinds         | markdown kind files with frontmatter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ui/`                    | interface module       | built ESM; keep sources in `ui/src/` next to the build output so updates carry them                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `engine/`                | engine code            | ESM using the same public API as official plugins; may register tools/slots/events. **Official ids are reserved**: a pack whose `id` matches an official plugin is rejected at load (official keeps serving) — never ship one                                                                                                                                                                                                                                                                                                                            |

## Before you create: the three clarification levels

1. **Strong signal** — the request names the capability and it maps cleanly onto a slot
   (a "commit helper" → skill; "run this on save" → hook): create directly, ask nothing.
2. **Preference ambiguity** (naming, scope, which of two shapes): ask **one** combined
   question. Never split it into rounds; never dump a full options matrix.
3. **Private parameters** (server URL, token, endpoint): you must ask — never invent
   placeholder values.

## Engine packs (`engine/`) — extra disclosure duties

Before the confirmation card appears, the user must already know from your message:
what it registers (tools / slots / events), whether it **replaces an official plugin**
(and which one), and which third-party npm packages it depends on. Prefer official
services (`inject: ["fs", "shell", ...]`) over raw Node re-implementations — fences and
path rules come for free; a genuinely new capability may ship as its own service.

## The five-step flow

1. **Read the input** — restate the need in one line; classify into the three levels above.
2. **Plan slots + confirm shape** (only if level 2/3 requires it).
3. **Create** — write `package.json` + the slot files directly into
   `~/.henira/plugins/<id>/<version>/` (user level; project level is not scanned in v1).
4. **Self-check** — `package.json` parses; `name` equals the pack directory id (loader
   skips the version otherwise); every skill/command/hook file passes the
   validation rules above; engine packs declare dependencies and register nothing the
   user did not agree to.
5. **Self-test** — a pack with `ui/` must actually be seen in a browser (screenshot or a
   real page open); a pack with `engine/` must be exercised in a fresh session. Static
   checks alone are **not** delivery — claiming "works" without having run it is not a
   delivery. Packs that are pure content (skills/commands) state plainly that they take
   effect in the **next session**.

## Delivery message

End with 3–5 sentences of the form "you can now tell me: …" (examples of what to say to
use it). Do not paste the directory tree; point at the pack id and version.

## Safety notes you must state out loud (when creating hooks / mcp)

- hooks: which events, which commands will run, and that they run with session
  permissions (fail-open).
- mcp: the connection target and that credentials stay in `credentials.json`.
