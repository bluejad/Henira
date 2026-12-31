# Pack format: manifest and slots

## Where packs live

- Installed packs: `~/.henira/plugins/<id>/` — one flat directory per pack, **one version
  on disk** (D-112): the manifest at the pack root holds the version, same-version content
  is immutable, and upgrading = install the new version (the install tool swaps the old
  directory out: verify the new pack first, then remove the old one). You never write here
  directly — the install tool copies your workspace pack into place.
- Pack data area (`plugins-data/<id>/`) survives uninstall by default — never store
  runtime state inside the pack directory.
- Project-level packs are not scanned in v1; do not create them.

## package.json (the only manifest)

Standard npm fields carry the identity — `name` doubles as the pack **id** and must
equal the install directory id (`name` required, `version` required at install time);
`description` is the human-readable line shown in the manager. Henira-specific fields:

- Engine compatibility gate: `engines.henira` inside the standard npm `engines` object
  (read the running version before writing a range; see `references/checklist.md`).
- UI / engine sections: under the `"henira"` key.

```json
{
  "name": "my-pack",
  "version": "1.0.0",
  "description": "one line, shown in Settings > Plugins",
  "engines": { "henira": "^0.4" },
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
directories exist — there is no slot registry in the manifest. **Shell-core ids are
reserved**: a pack whose `name` matches a shell-core plugin id (the six inner hosts +
the nine UI interface packs) is rejected at install (`[official-collision]`) and at
load. Outer official ids are not reserved — installing a pack with an outer official
id is the supported way to swap that official pack (one version per id on disk; the
install tool swaps it in place. To get the official pack back, install it again from npm —
`@henira/<id>` — or use restore-defaults in Settings > Plugins).

## Replacement declarations: `"henira".patches`

Beyond adding capabilities, a pack may **replace** existing implementations — one
named thing at a time. Claims live under the `"henira"` key and take effect only
after the engine confirmation card (see `references/checklist.md`). There is no
whole-pack replacement declaration: patches claim slots, never packs — swapping an
entire official pack is uninstall + install again (npm second source, settings page).

### `"henira".patches` — claim one named thing

An array; each item declares **exactly one** target kind, using one of three shorthand
keys (bad items are dropped with a warning — they never block the rest of the pack):

```json
"henira": {
  "engine": { "entry": "engine/main.js" },
  "patches": [
    { "tool": "web_search" },
    { "service": "llm" },
    { "event": "loop/user-prompt-gate", "name": "user-prompt-submit" }
  ]
}
```

- `{ "tool": "<工具名>" }` — replace a named tool's implementation.
- `{ "service": "<槽名>" }` — replace a named service slot (e.g. `llm`). Your engine
  must export a definition whose `name` **equals the target slot name** — that
  same-named definition is what takes over.
- `{ "event": "<缝类型名>", "name": "<监听名>" }` — replace a named event listener on a
  seam (e.g. `loop/user-prompt-gate`, `tools/pre-execute`). The `name` is the
  listener's registration name — official listeners are named, and yours must register
  with the same name via the third argument (`ctx.events.onWaterfall(type, fn,
  { name })`). **Anonymous listeners cannot be claimed** — the host cannot tell them
  apart and will treat yours as a third-party collision.

**A declaration must be honored.** The host verifies each claim at assembly: a
`service` claim needs the same-named definition, an `event` claim needs the
same-named listener, a `tool` claim needs the same-named registration. An unfulfilled
declaration marks the pack `failed` and the official implementation keeps serving.

**Contested claims**: first installed wins; the second pack for the same target is
marked `failed` wholesale and does not load. **Core slots** (session / tools / llm /
approval / loop / interaction / config / mcp) are replaceable but pass through a
hardened confirmation card that names the core component you are about to replace —
the user sees the warning before confirming, and if the replacement fails to start the
official implementation falls back automatically.

### UI replacement does not use this channel

`patches` is an **engine-face** declaration — a `ui.*` name (or any UI
slot key) written into it is rejected. Replacing a shared UI part goes through the
UI face instead: declare the slot under `henira.ui.slots` and call `ctx.replaceSlot`
in `ui/main.js` (see `references/ui-slots.md`, "Replacing" — and
`templates/ui-swap-pack/` for a runnable copy).

## Slot directories (any combination, none required)

| Directory                | Content                | Validation that matters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skills/<name>/SKILL.md` | skill instructions     | frontmatter `name` must equal the directory name (kebab-case), `description` non-empty ≤1024 chars, body non-empty; extra frontmatter keys pass through; flat `<name>.md` also allowed                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `commands/<name>.md`     | slash command          | frontmatter `description` required; body may contain `$ARGUMENTS` (replaced by what the user typed); stem must be kebab-case; file ≤64KB                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `hooks/*.json`           | hook files             | `event` in the known event list, `matcher` a valid regex (bad regex rejects the whole file), `type` `process`/`shell` (`command` synonym), `command` non-empty, `timeout` positive seconds, `statusMessage` optional one-line human phrase (shown as the hook's description line in Settings > Plugins — **write it for every hook**). Commands run with the event payload JSON on **stdin**; stdout must be a JSON object to inject context (`hookSpecificOutput` with matching `hookEventName`; only SessionStart / UserPromptSubmit inject). One file holds a single flat hook, a bare per-event table, or the aggregate wrapper (shapes below) |
| `mcp/*.json`             | MCP server declaration | `command` (+ optional `args`, `env`) for stdio, or `url` for remote, plus optional `description` one-liner (shown under the server name in Settings > Plugins — **write it**); reference credentials by name — **never write API keys into pack files**; syntax `${credential:<name>}`, resolved from the host `credentials.json` at load time (missing entry → that server skipped, fail-closed). Any change to these files re-arms the MCP confirmation                                                                                                                                                                                          |
| `agents/`                | subagent kinds         | markdown kind files with frontmatter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `ui/`                    | interface module       | built ESM at `henira.ui.entry` (default `ui/main.js`); `henira.ui.title` = human name shown in Settings > Plugins; `henira.ui.slots` items are the slot key as a string, or `{ "name": "<slot key>", "description": "one-liner ≤1024 chars" }` (**write the description** — the slot key itself is a developer address and is not shown to users); keep sources in `ui/src/` next to the build so updates carry them                                                                                                                                                                                                                               |
| `themes/*.css`           | theme file             | file name (without `.css`) is the theme id (`data-theme` value, SAFE_SEG-safe); the **first block comment's first sentence** is shown as its description in Settings > Plugins — start every theme file with a one-sentence `/* … */` header                                                                                                                                                                                                                                                                                                                                                                                                       |
| `locales/*.json`         | language dictionary    | file name (without `.json`) is the language tag (e.g. `zh-Hant`); the detail page renders the human language name automatically — no metadata needed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `engine/`                | engine code            | ESM at `henira.engine.entry` (default `engine/main.js`) exporting a plugin definition; may register tools / services / events. Deps live in `engine/node_modules`; the engine must **not** depend on `@henira/kernel` or `@henira/protocol` — the host injects its own single instance (`export const inject = [...]` declares slot dependencies)                                                                                                                                                                                                                                                                                                  |

### Hook file shapes (all three load identically)

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "shell",
            "command": "node \"${HENIRA_PLUGIN_ROOT}/scripts/log.js\" Stop",
            "timeout": 10,
            "statusMessage": "每轮结束记一行台账"
          }
        ]
      }
    ]
  }
}
```

- **Aggregate wrapper** (above) — what multi-hook packs and Claude-Code-style files use:
  `hooks` → event name → array of matcher groups, each holding a `hooks` array.
- **Bare per-event table** — the same groups without the outer `hooks` key.
- **One flat hook per file** — `{ "event": "Stop", "type": "shell", "command": … }`.
- `${HENIRA_PLUGIN_ROOT}` inside `command` / `args` expands to the installed pack
  directory at load time.

- Events (whitelist): `SessionStart` `UserPromptSubmit` `PreToolUse` `PostToolUse` `Stop` `SubagentStart` `SubagentStop`
- Canonical source: `HOOK_EVENTS` in `@henira/protocol`

Every slot item that fails its validation is skipped with a warning shown in
Settings > Plugins — a bad item never blocks the other items or the pack.

**Descriptions are user-facing.** Every row in Settings > Plugins shows a human-readable
second line when the pack provides one (`description` / `statusMessage` / theme header
comment). Slot keys, file paths, and event names alone are developer addresses — always
pair them with a plain-language line when authoring a pack.

## Custom content directories (outside the slot table)

If the pack ships content that lives in a directory **outside the slot table** (docs,
sample data, templates — anything the host has no reader for), declare it under
`"henira".sections` so it shows up in Settings > Plugins with a human name. **Never
leave a custom directory undeclared** — undeclared directories are silently ignored
and nobody can tell what they carry.

```json
"henira": {
  "sections": [
    { "dir": "prompts", "title": "提示词", "description": "场景化提示词模板" }
  ]
}
```

- `dir` is the directory name under the pack root (must not collide with a slot
  directory — declaring `skills` is rejected with a warning).
- `title` is the row heading in Settings > Plugins; `description` is the one-line
  explanation under it. That title + description **is the whole view** — the row is
  plain display, never clickable, and file names are never shown (file names mean
  nothing to consumers). Say what the directory is _for_ in the description; that
  is all the information a consumer gets, no matter how many files it holds.
- Declaring only controls **display**: the host never executes undeclared-slot content.
  The moment a kind needs to actually run or load, it must graduate into a real slot
  kind (platform work) — do not invent runtime behavior inside a declared directory.
