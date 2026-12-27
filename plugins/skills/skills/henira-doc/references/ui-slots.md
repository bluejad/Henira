# UI mount points (slots): the table, how to choose, what never to do

The shipped web host accepts a **fixed vocabulary of 24 mount points** (17 layout/row
slots + 7 `ui.*` shared parts). A pack declares
the ones it plans to use under `"henira".ui.slots` (see `references/pack-format.md`) and
registers into them at runtime with `ctx.registerSlot(...)`. A key outside the
vocabulary is **dropped with a warning** — registering it ships nothing.

> This document is a mirror. The source of truth is
> `packages/web/src/slot-vocabulary.ts` (+ the vocabulary section of
> `docs/20-architecture/plugins.md`, `interfaces.md` slotKinds). **When a slot is added,
> update all four places** — drift is caught by the `slot-doc-sync` test in
> `packages/web`.

## Reading the table

| Semantics  | Meaning                                                       | Conflict behavior                                                                                                                      |
| ---------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **region** | officially owned area the host renders                        | replace it with `replaceSlot` (uninstall falls back to the official part); `registerSlot` on a region slot appends to its list instead |
| **list**   | append position — many plugins coexist                        | entries sorted by `order` (default 0)                                                                                                  |
| **single** | one seat, officially owned                                    | claiming replaces the official part; a **second third-party claim throws** (D-022); uninstall falls back to the previous part          |
| **chain**  | takeover lane with priority election                          | entries elect by ascending `priority`; first non-null `select()` wins; fallback part stays mounted, hidden                             |
| **keyed**  | one seat per suffix (`<工具名>`, `<后缀>`)                    | same as single within one key                                                                                                          |
| **part**   | one shared UI component, used everywhere its slot is consumed | same as **single** — the official default part is in place, claim to replace it everywhere at once, uninstall falls back               |

## The 24 mount points

| Slot key                       | Where it shows up                                                     | Semantics                           | Official default part                                                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layout`                       | whole-page frame                                                      | region (structural)                 | official frame (replacing it re-arranges the entire page — highest risk)                                                                                                                                    |
| `sidebar`                      | left column (sessions/projects)                                       | region                              | official sidebar                                                                                                                                                                                            |
| `conversation`                 | middle column (the chat)                                              | region                              | official conversation                                                                                                                                                                                       |
| `composer`                     | the input seat itself                                                 | region (chain route)                | official ComposerDock                                                                                                                                                                                       |
| `sidebar.right`                | right column                                                          | region                              | official tab framework                                                                                                                                                                                      |
| `composer.bar`                 | the always-visible input bar                                          | single                              | official Composer; stays mounted hidden as fallback during takeovers                                                                                                                                        |
| `composer.takeover`            | full input takeover (approval cards, question cards)                  | chain                               | official entries: question (priority 5), approval (priority 10)                                                                                                                                             |
| `composer.model`               | model + reasoning-effort seat                                         | single                              | official ModelSeat                                                                                                                                                                                          |
| `composer.left`                | toolbar left of the model seat                                        | list                                | **empty — reserved for plugins**                                                                                                                                                                            |
| `composer.right`               | toolbar right, before the send button                                 | list                                | **empty — reserved for plugins**                                                                                                                                                                            |
| `composer.dock`                | full-width lane under the input card                                  | list                                | official QueueDock (queued sends) + todo progress / goal bar / subagent pill (order −10 / +5 / +10); still visible during takeovers                                                                         |
| `tool.call.view.<工具名>`      | custom card for one tool's row                                        | keyed                               | official cards for the built-in tools (bash/powershell/edit/write/read/glob/grep/ask_user/web_search/web_fetch/todo/goal/subagent controls; dynamic MCP names route via `tool.call.view.mcp`)               |
| `approval.view.<工具名>`       | custom approval card for one tool                                     | keyed                               | official per-tool approval cards (eight built-ins)                                                                                                                                                          |
| `conversation.images`          | image gallery under a message                                         | list                                | none — falls back to inline markdown images                                                                                                                                                                 |
| `turn.tail`                    | appended block after a turn ends                                      | list                                | none — reserved append position; the conversation renders whatever is appended there after each turn                                                                                                        |
| `sidebar.right.tab`            | one tab panel in the right column                                     | list                                | official tabs coexist with plugin tabs; tab label = the component function's name                                                                                                                           |
| `sidebar.right.preview.<后缀>` | file-preview implementation for an extension                          | keyed (single-claimed per key)      | official fallback registered on wildcard `*`; resolution = longest suffix → `*` → built-in                                                                                                                  |
| `ui.reply-fence.<语言>`        | rendering for one fenced code-block language in assistant replies     | keyed (single-claimed per language) | none — unclaimed languages render the plain code block; the claimant receives `children` = the official code block (render it = wrap, skip it = replace; D-110 `ReplyFencePart` in `@henira/ui-foundation`) |
| `ui.select`                    | every dropdown in the app (theme, language, model, …)                 | part (single)                       | official `HeniraSelect`; replacement must accept the same props (`SelectPart` in `@henira/ui-foundation`) — one name, every dropdown changes at once                                                        |
| `ui.confirm-dialog`            | the in-app confirm dialog (dangerous actions)                         | part (single)                       | official `ConfirmDialog` (`ConfirmDialogPart`); receives `ctx` plus title/message/labels                                                                                                                    |
| `ui.diff-rows`                 | diff line rendering (edit/write cards, approval previews)             | part (single)                       | official `DiffRowsView` (`DiffRowsViewPart`); receives pre-built `rows` (+ optional shiki `tokens`)                                                                                                         |
| `ui.row-chrome.tool-row`       | the tool-row chrome (icon + kind label + summary + status)            | part (single)                       | official `ToolRow` (`ToolRowPart`); receives pure presentational props — body content stays the caller's                                                                                                    |
| `ui.row-chrome.disclosure`     | the flat disclosure row (title + summary + collapsible body)          | part (single)                       | official `DisclosureRow` (`DisclosureRowPart`)                                                                                                                                                              |
| `ui.copy-button`               | every copy button (code blocks, tool cards, messages, settings)       | part (single)                       | official `CopyButton` (`CopyButtonPart`); receives `text` + optional `t`/`className`                                                                                                                        |
| `ui.status-glyph`              | subagent status discs (timeline cards, panel rows, dispatch receipts) | part (single)                       | official `StatusGlyph` (`StatusGlyphPart`); receives `status` + `ctx`                                                                                                                                       |

**`ui.*` part slots** (D-109): shared components that several packages render. One name,
one channel — claiming `ui.select` swaps **every** dropdown in the product at once; a
private copy inside your own pack stays private. Replacement components are pure
presentational and must accept the same props as the official default (the `…Part`
type in `@henira/ui-foundation` is the contract). The official parts are registered by
the foundation module on both channels (plugin channel and safe mode), so a claim
replaces the default everywhere and uninstall falls back. New part names must be added
to the roster first (`UI_PART_SLOTS` in `@henira/ui-foundation`) — a `ui.` prefix alone
does not pass the vocabulary.

**Reply-fence slots** (`ui.reply-fence.<语言>`, D-110): rendering for one fenced
code-block language inside the assistant reply itself. The suffix is the fence language
word (lowercased — `mermaid`, `json`, or an invented tag like `flow`); no official
default part exists, so an unclaimed language renders the plain code block and
disable/uninstall returns it automatically. The claimant receives `lang` / `code` /
`streaming` / `meta` / `ctx` / `children` (contract `ReplyFenceProps` in
`@henira/ui-foundation`): rendering `children` wraps the official code block (add a
shell, keep the code); skipping it replaces the block entirely (draw the diagram, mount
an interactive form). One language, one claimant (a second claim on the same language
throws — first installed wins). Ship a skill with the pack that teaches the model when
and how to emit the fence tag — that skill is what makes the model actually use your
renderer. Actions that need the model go through
`ctx.client.prompt(ctx.sessionId, "[界面动作] …")`; local interactions (sorting,
grading, sliders) stay local with zero round trips. Template: `templates/reply-fence-pack/`.

## How to choose (in order)

1. **First answer where the result appears.** "A pomodoro panel" → a right-column tab
   (`sidebar.right.tab`). "A button next to send" → `composer.right`. A request whose
   placement is unclear needs a question, not a guess.
2. **Prefer append positions (list) with allocated space.** `composer.left` /
   `composer.right` / `composer.dock` / `sidebar.right.tab` / `turn.tail` exist precisely
   for plugins; the official default stays intact and the user keeps a familiar UI.
   Content that should appear **inside the reply body itself** (a diagram, a quiz, a
   form the model emits as part of its answer) → claim a reply-fence language
   (`ui.reply-fence.<语言>`) and ship the skill that teaches the model the fence tag.
3. **Claim an official seat (single/keyed/region) only when replacing it is the
   request.** Replacing `composer.bar` or `composer.model` changes a control the user
   relies on — and a UI pack goes live the moment it is installed (only `engine/` packs
   wait behind a confirmation card), so state the replacement plainly in the delivery
   report. A reply-fence claim replaces only the one language you name — every other
   code block renders as before.
4. **Keep the first version inside the slot's flow.** Deliver the smallest thing that
   renders in place; do not plan motion paths around host controls.
5. **Use the weakest mechanism that suffices:** list append < single claim < chain
   takeover < `layout` replacement. The stronger the mechanism, the more of other
   plugins' and the host's contributions you must preserve — and the bigger the blast
   radius when your pack misbehaves.

## Never do these

- **Never read another plugin's DOM, stylesheet, or component source to estimate
  placement.** Choose a slot that already allocates space.
- **Never replace the app root or append a second application to `document.body`.** If
  nothing in the table fits the request, the honest answer is "Henira has no mount point
  for this yet" — not a DOM hack.
- **Never invent slot keys.** Unknown names are dropped with a warning; the pack installs
  but ships nothing where you intended.
- **Never put runtime behavior inside a declared custom content directory** —
  declaration is display rights only (see `references/pack-format.md`).

## Registering (the 60-second shape)

Zero-build ESM, React comes from the host (single instance via import map), no JSX
needed — see `templates/ui-pack/` for a runnable copy:

```js
import { createElement, useState } from "react";

function 番茄钟() {
  // the function NAME becomes the tab label
  const [left, setLeft] = useState(25 * 60);
  return createElement("div", null, `${Math.floor(left / 60)} min`);
}

export function apply(ctx) {
  // named apply / default.apply / default — host accepts all three
  const style = document.createElement("style");
  style.textContent = ".pomodoro { color: var(--henira-text-strong); }";
  document.head.appendChild(style);
  const disposeSlot = ctx.registerSlot("sidebar.right.tab", 番茄钟); // options: { order }
  return () => {
    // returned function = your cleanup on unload
    if (typeof disposeSlot === "function") disposeSlot();
    style.remove();
  };
}
```

Style with `var(--henira-*)` theme tokens, never literal colors. The manifest must
declare every key you register (`"henira".ui.slots` with a human `description` each —
the settings page shows the description, never the key).

## Replacing (replaceSlot)

Where `registerSlot` adds, `ctx.replaceSlot(name, component)` **claims the seat held
by the official default part** — for `single` and `part` slots (and keyed seats) this
is how a replacement goes live. Semantics:

- **Uninstall / disable = automatic fallback.** The official part returns without a
  page reload. You do not need to restore anything yourself, but still return your
  cleanup from `apply`.
- **One seat, one implementation.** If another third-party pack already holds the
  seat, your claim **throws and the whole pack fails to load** (first installed wins,
  D-022). Only one pack may hold `ui.select` at a time.
- **`part` slots swap everywhere at once.** Claiming `ui.select` changes every
  dropdown in the product — that is the point of the shared name; a select rendered
  privately inside your own pack is not affected.
- **`region` slots swap the whole area.** `replaceSlot("sidebar.right", …)` replaces
  the entire tab framework; `layout` replaces the whole page. This is the strongest
  mechanism (see "How to choose" step 5) — state the replacement plainly in the
  delivery report.
- **Declare the key in the manifest** exactly as with `registerSlot`. Declared-but-
  not-claimed and claimed-but-not-declared both surface as warnings in Settings >
  Plugins.

The 60-second swap shape (runnable copy in `templates/ui-swap-pack/`):

```js
import { createElement } from "react";

// contract = SelectPart props (see the table above); keep the component purely
// presentational — it receives whatever the official consumer passes.
function 换装下拉(props) {
  return createElement(
    "select",
    {
      "aria-label": props.ariaLabel,
      disabled: props.disabled === true,
      value: props.value,
      onChange: (e) => props.onChange(e.target.value),
      style: { border: "2px solid orange", borderRadius: 6 },
    },
    ...(props.options ?? []).map((o) =>
      createElement(
        "option",
        { key: o.value, value: o.value, disabled: o.disabled === true },
        o.label,
      ),
    ),
  );
}

export function apply(ctx) {
  const dispose = ctx.replaceSlot("ui.select", 换装下拉);
  return () => {
    if (typeof dispose === "function") dispose();
  };
}
```
