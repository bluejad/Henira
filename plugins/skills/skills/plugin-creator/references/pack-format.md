# Pack format: manifest and slots

## Where packs live

- Installed packs: `~/.henira/plugins/<id>/<version>/` — one directory per version,
  **versions are immutable** (fix forward: write a new version directory; the highest
  version wins). You never write here directly — the install tool copies your workspace
  pack into place.
- Pack data area (`plugins-data/<id>/`) survives uninstall by default — never store
  runtime state inside the pack directory.
- Project-level packs are not scanned in v1; do not create them.

## package.json (the only manifest)

Standard npm fields carry the identity — `name` doubles as the pack **id** and must
equal the install directory id; `version` must match the version directory name;
`description` is the human-readable line shown in the manager. Henira-specific fields:

- Engine compatibility gate: `engines.henira` inside the standard npm `engines` object
  (read the running version before writing a range; see `references/checklist.md`).
- UI / engine sections: under the `"henira"` key.

```json
{
  "name": "my-pack",
  "version": "1.0.0",
  "description": "one line, shown in Settings > Plugins",
  "engines": { "henira": "^0.2" },
  "henira": {
    "engine": { "entry": "engine/main.js" },
    "ui": {
      "entry": "ui/main.js",
      "title": "My pack",
      "slots": [{ "name": "sidebar.right.tab", "description": "right-side pomodoro timer tab" }]
    }
  }
}
```

All of `engines`, `henira.engine`, `henira.ui` are optional. A pure content pack needs
only `name` / `version` / `description`. What the pack ships is expressed by which slot
directories exist — there is no slot registry in the manifest. **Official ids are
reserved**: a pack whose `name` matches an official plugin id is rejected at install
(`[official-collision]`) and at load.

## Slot directories (any combination, none required)

| Directory                | Content                | Validation that matters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skills/<name>/SKILL.md` | skill instructions     | frontmatter `name` must equal the directory name (kebab-case), `description` non-empty ≤1024 chars, body non-empty; extra frontmatter keys pass through; flat `<name>.md` also allowed                                                                                                                                                                                                                                                                                                                                                         |
| `commands/<name>.md`     | slash command          | frontmatter `description` required; body may contain `$ARGUMENTS` (replaced by what the user typed); stem must be kebab-case; file ≤64KB                                                                                                                                                                                                                                                                                                                                                                                                       |
| `hooks/*.json`           | hook files             | `event` in the known event list, `matcher` a valid regex (bad regex rejects the whole file), `type` `process`/`shell` (`command` synonym), `command` non-empty, `timeout` positive seconds, `statusMessage` optional one-line human phrase (shown as the hook's description line in Settings > Plugins — **write it for every hook**). Commands run with the event payload JSON on **stdin**; stdout must be a JSON object to inject context (`hookSpecificOutput` with matching `hookEventName`; only SessionStart / UserPromptSubmit inject) |
| `mcp/*.json`             | MCP server declaration | `command` (+ optional `args`, `env`) for stdio, or `url` for remote, plus optional `description` one-liner (shown under the server name in Settings > Plugins — **write it**); reference credentials by name — **never write API keys into pack files**; syntax `${credential:<name>}`, resolved from the host `credentials.json` at load time (missing entry → that server skipped, fail-closed). Any change to these files re-arms the MCP confirmation                                                                                      |
| `agents/`                | subagent kinds         | markdown kind files with frontmatter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `ui/`                    | interface module       | built ESM at `henira.ui.entry` (default `ui/main.js`); `henira.ui.title` = human name shown in Settings > Plugins; `henira.ui.slots` items are the slot key as a string, or `{ "name": "<slot key>", "description": "one-liner ≤1024 chars" }` (**write the description** — the slot key itself is a developer address and is not shown to users); keep sources in `ui/src/` next to the build so updates carry them                                                                                                                           |
| `themes/*.css`           | theme file             | file name (without `.css`) is the theme id (`data-theme` value, SAFE_SEG-safe); the **first block comment's first sentence** is shown as its description in Settings > Plugins — start every theme file with a one-sentence `/* … */` header                                                                                                                                                                                                                                                                                                   |
| `locales/*.json`         | language dictionary    | file name (without `.json`) is the language tag (e.g. `zh-Hant`); the detail page renders the human language name automatically — no metadata needed                                                                                                                                                                                                                                                                                                                                                                                           |
| `engine/`                | engine code            | ESM at `henira.engine.entry` (default `engine/main.js`) exporting a plugin definition; may register tools / services / events. Deps live in `engine/node_modules`; the engine must **not** depend on `@henira/kernel` or `@henira/protocol` — the host injects its own single instance (`export const inject = [...]` declares slot dependencies)                                                                                                                                                                                              |

Every slot item that fails its validation is skipped with a warning shown in
Settings > Plugins — a bad item never blocks the other items or the pack.

**Descriptions are user-facing.** Every row in Settings > Plugins shows a human-readable
second line when the pack provides one (`description` / `statusMessage` / theme header
comment). Slot keys, file paths, and event names alone are developer addresses — always
pair them with a plain-language line when authoring a pack.
