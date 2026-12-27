# TUI design specification

Read this guide before adding or changing dialogs, selectors or input fields. Check the result against the list at the end. The reference implementation for list dialogs is `components/dialogs/model-selector.ts` (`/model`). Follow its header, hints, search and selection behavior.

## 1. Visual states

| State | Appearance | Constant or token |
|---|---|---|
| Selection pointer | `❯ ` in `primary` | `SELECT_POINTER` in `constant/symbols.ts` |
| Selected text | Bold primary | `chalk.hex(colors.primary).bold` |
| Currently active value | Trailing ` ← current` in `success` | `CURRENT_MARK` in `constant/symbols.ts` |
| Dangerous item or action | Error color, bold when selected | `chalk.hex(colors.error)` |
| Destructive confirmation | Bold `[y/N]` | `chalk.hex(colors.warning)` |
| Enabled toggle | Two spaces after the name, then `enabled` | `success` |
| Disabled toggle | Two spaces after the name, then `disabled` | `textDim` |
| List or selector border | One flat `─` line at the top and bottom | `primary` |
| Input field border | Rounded `╭ ╮ ╰ ╯` corners | `primary` |

Use the shared markers. Do not substitute arrows, bullets or parenthesized labels. The current value is already active. The selected value is under the cursor. The same row may have both markers.

## 2. Colors

Use semantic tokens from `ColorPalette` through `chalk.hex(colors.<token>)` or `ThemeStyles` (`state.theme.styles.*()`). The `chalk-named-color-guard` forbids named colors such as `chalk.red` and `chalk.gray`.

See `theme/colors.ts` for `primary`, `accent`, `text`, `textStrong`, `textDim`, `textMuted`, `border`, `borderFocus`, `success`, `warning`, `error` and `status`. Use `textMuted` for the entire hint, including key names.

## 3. List dialog layout

```text
──────────────────────────────────────────
 Select a model  (type to search)
 ↑↓ navigate · Enter select · Esc cancel

  ❯ GPT-5            openai
    Wukong K2        Wukong ← current

 ▼ 3 more
──────────────────────────────────────────
```

- Render only two full-width primary rules, one at the top and one at the bottom.
- Place the bold primary title immediately above the hint. Append a muted `(type to search)` only when the list supports search and the query is empty. Do not repeat it in the hint.
- Leave one blank line between the hint and body. For an active query, put ` Search: ` in primary and the query in text color immediately above the list.
- Align the names on the left and muted secondary values on the right. After a blank line, show the scroll indicator `▼ N more` or the filtered count `x / y`.
- Apply `truncateToWidth(line, width)` to every final line, including wide characters on narrow terminals.

## 4. Hint vocabulary

Use a capitalized key token and a lowercase action. Separate segments with ` · `.

| Action | Hint |
|---|---|
| Navigate | `↑↓ navigate` |
| Page | `←→ page` or `PgUp/PgDn page` |
| Confirm | `Enter select` |
| Cancel | `Esc cancel` |
| Delete | `D delete` |
| Clear the query | `Backspace clear` |
| Change provider | `Tab toggle provider` |

Use arrows for navigation. Use `cancel` consistently when leaving the dialog unless a domain-specific action such as rejecting an approval applies. Show `Backspace clear` only for a nonempty query.

## 5. Provider tabs in /model

The `tabbed-model-selector` wraps the flat selector. Follow the AskUserQuestion tab style. Place the tab bar below the hint with one blank line above and below. Begin the hint with `Tab toggle provider`.

- Render the active tab with `chalk.bgHex(colors.primary).hex(colors.text).bold` and one space on either side of the label. Inactive tabs use `chalk.hex(colors.textMuted)`. Preserve visible width when switching.
- Start on `All` unless an explicit `initialTabId` selects a provider, for example after adding one with `/provider`.
- Cycle with Tab and Shift+Tab. Preserve selection and the current marker across tabs.

## 6. Key handling

Use `matchesKey(data, Key.*)` for function keys. Use `printableChar(data)` for printable input, including Kitty protocol input. The `printable-key-guard` enforces the latter.

| Input | Handler |
|---|---|
| Up and down | `Key.up`, `Key.down` |
| Page up and down | `Key.pageUp`, `Key.pageDown` |
| Enter | `Key.enter` |
| Escape | `Key.escape` |
| Delete | Accept `D` or `d` from `printableChar(data)` |
| Search | Use printable input |

Escape clears a nonempty query with `list.clearQuery()` first. A second Escape calls `onCancel()`. Left and right can switch a value such as thinking mode, or page through choices in a picker with no horizontal value. Never assign both actions to the same keys.

Use `D` for deletion in non-searchable lists such as providers and plugins. A list with type-to-search needs a nonprinting key for deletion.

## 7. Toggle lists and multiple selection

Use Space to toggle the highlighted row immediately and keep the dialog open. Enter can open details. In a single-selection list, Enter selects and closes the dialog.

```text
 Space toggle · Enter details · D remove

  ❯ Example plugin  enabled
    id example · 14 skills · via example.com · curated
    Other plugin  disabled
```

Show all independent actions in the hint. Put the status two spaces after the name. Use `success` for enabled or installed and `textDim` for disabled. Keep other statuses consistent with `statusStyle`, including `primary` for installation actions. One optional muted detail line may list ID, count, origin and trust level, separated by middle dots.

## 8. Thinking control in /model

Display the selected model's thinking control below the list.

- For `toggle`, use `Thinking  (←→ to switch)` and either `[ On ]  Off` or `On  [ Off ]`. The active segment is bold primary.
- For `always-on`, show `Thinking` and `[ Always on ]`.
- For `unsupported`, show `Thinking`, `[ Off ]` and a muted `unsupported` label.

Left and right change the draft. Normalize with `effectiveThinking()` on submission. Always-on resolves to true and unsupported to false.

## 9. Multiple input fields

Use a rounded primary border. Navigate with Tab, Shift+Tab, Up or Down. Enter advances to the next field until it submits on the final field. Change the footer between `Enter next` and `Enter submit` accordingly. Escape, Ctrl+C and Ctrl+D cancel.

Validate required fields in order. In a custom registry form, focus an empty URL before an empty token. Show the error at the relevant field.

## 10. Shared components

| Purpose | Implementation |
|---|---|
| Cursor, search and paging state | `SearchableList` in `utils/searchable-list.ts` |
| Page view | `pageView` in `utils/paging.ts` |
| Kitty printable keys | `printableChar` and `isPrintableChar` in `utils/printable-key.ts` |
| Selection and current markers | `SELECT_POINTER` and `CURRENT_MARK` in `constant/symbols.ts` |

Reuse `SearchableList` for new list components. Follow sections 3–8 for visual layout, keys and wording.

## 11. Dialog checklist

- [ ] Use only top and bottom rules, then title, hint, spacing, optional search and list in the prescribed order.
- [ ] Use a single muted hint line with consistent key casing and middle dots.
- [ ] Use both shared markers without inventing replacements.
- [ ] Use semantic color tokens throughout.
- [ ] Verify navigation, paging, Enter, two-stage Escape and printable key handling.
- [ ] Use `cancel` consistently.
- [ ] Toggle in place with Space and keep status labels aligned.
- [ ] Show scrolling, filtered counts and explicit empty states such as `No matches`.
- [ ] Truncate every line correctly in narrow terminals and with wide characters.
- [ ] Reuse list state and check rounded fields, focus movement and final submission.
- [ ] Cover both rendering snapshots and `handleInput` behavior in component tests.
