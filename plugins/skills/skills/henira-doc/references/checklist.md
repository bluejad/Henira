# Checklist, confirmation card, and failure triage

## Pre-delivery checklist

Verify every line before installing; each item you skip needs a one-line reason in the
delivery report (skipping silently = not a delivery):

- [ ] `package.json` parses; `name` is kebab-safe and equals the intended pack id; `version` is present (one version per pack on disk — bump it whenever the content changes).
- [ ] Every skill frontmatter: `name` equals its directory name, `description` present.
- [ ] Every command: `description` present, `$ARGUMENTS` spelled exactly, stem kebab-case.
- [ ] Hook files: events on the whitelist, matchers compile, commands non-empty.
- [ ] MCP declarations reference credentials by name — zero secrets in pack files.
- [ ] Engine packs: `henira.engine` present; the entry file exports a plugin definition
      (`export default { name, start(ctx) {...} }` with optional `export const inject`);
      `inject` names only slots that exist in a default assembly; `engine/package.json`
      lists no `@henira/*` dependency (the host forbids kernel copies).
- [ ] Engine packs: your message to the user already states what it registers, whether it
      replaces an official implementation, and which third-party npm packages it needs —
      before the confirmation card appears.
- [ ] Replacement packs (`henira.patches`): every declared item has a matching
      implementation in `start()` — a `service` claim needs a definition whose `name`
      equals the target slot; an `event` claim needs a listener registered with
      `{ name }` equal to the declared listener name (anonymous listeners cannot be
      claimed); a `tool` claim needs the same-named registration. Patches claim slots,
      never whole packs — swapping an entire official pack is uninstall +
      install again (npm second source), and a UI replacement (shared part / region slot) uses
      `henira.ui.slots` + `ctx.replaceSlot`, never `patches`
      (`references/pack-format.md`).
- [ ] Reply-fence packs (`ui.reply-fence.<语言>`, D-110): the slot suffix is the fence
      language word you teach the model to write; the pack ships a skill teaching that
      tag (without it the model never emits the fence and the renderer stays idle).
      State in the delivery report which language you claim — unclaimed languages are
      untouched, and disable/uninstall returns the plain code block automatically.
      Same language claimed by another pack = conflict (first installed wins).

## The engine confirmation card

Engine code takes effect only after the user confirms it once per version (the
release card appears in the conversation; the pack row shows `awaiting-confirm` until
then). If no card is up, the user just tells you — calling `plugin_manager` with
action `confirm` raises the card again. After the user approves, running sessions
rebuild their plugin assembly at the next turn boundary and the capability goes live.
You cannot and must not try to bypass this gate.

## Failure triage (read the receipt or the manager warnings, then fix the named cause)

| Symptom                                                 | Cause                                                                           | Fix                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `[invalid-manifest]`                                    | package.json missing/unreadable at the source root, or missing `name`/`version` | restore the npm shape; version is required at install time                                                         |
| `[official-collision]`                                  | pack id matches a **shell-core** plugin id (inner 6 + UI 9)                     | pick another id — shell-core ids are reserved; outer official ids are not (same id = swap)                         |
| `[version-conflict]`                                    | same id + version already installed with different content                      | same-version content is immutable — bump `version` and install again                                               |
| row `failed`: name ≠ directory id                       | manifest `name` disagrees with the pack directory id                            | make them equal                                                                                                    |
| row `failed`: 引擎版本不兼容                            | `engines.henira` rejects the running host version                               | read the running version, fix the range (widen it; never ask for an exemption)                                     |
| row `failed`: 注入的服务无提供者                        | `inject` names a slot nobody provides                                           | drop the slot or provide it; optional services should not be injected                                              |
| row `failed`: 装载失败                                  | entry file missing / syntax error / forbidden `@henira/*` dep                   | fix the engine entry                                                                                               |
| row `failed`: slot conflict / 争盖                      | another pack already holds this target (first installed wins)                   | pick a different target, or coordinate — only one pack may hold a seat                                             |
| row `failed`: 声明未兑现                                | `patches` declared a name `start()` never registered                            | add the same-named definition / named listener, or drop the declaration                                            |
| confirmation card names a core component (`core` badge) | the target is a system core slot — hardened gate                                | normal flow: read the warning to the user; a failed replacement falls back to the official part automatically      |
| row `awaiting-confirm`                                  | engine code not yet confirmed by the user                                       | tell the user; approving on the release card in the conversation (or asking you to raise it again) is all it takes |
| warnings about skipped items                            | slot items failing validation                                                   | the rest of the pack still works; fix or explain each skipped item                                                 |

## Version gate methodology

Read the running host version before writing `engines.henira` (ask `plugin_manager`
`action:"list"` — official rows show the host version). A pack without the gate loads on
any version; a wrong gate is the most common self-inflicted failure. Fix the range, never
look for a bypass.
