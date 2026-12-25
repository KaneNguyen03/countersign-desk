# Contrast of the design tokens

Measured for [the design brief](../design.md) on the hex values in [`web/src/styles/tokens.css`](../../web/src/styles/tokens.css), in both schemes, with the WCAG 2.2 relative-luminance formula. A short Node script, kept in the [entry 2 test log](../qa/entry-02-design.md#4-contrast), reads both colour blocks, checks that the two dark blocks are identical, and measures every pair below. Ratios are rounded down. Text and interactive labels need 4.5:1; borders, meter fills, icons and focus rings need 3:1 (WCAG 2.2, 1.4.3 and 1.4.11).

Every pair the mock-ups use for text or for a mark that carries meaning is listed. The hairline `line` colour is decorative (card edges, row dividers, empty meter tracks) and always sits beside a label or a stronger edge, so it is not held to 3:1. Disabled controls are exempt under WCAG but still measure 6.22:1 (`text-muted` on `sunken`).

## Text and interactive labels, 4.5:1

| Foreground on background       | Used for                                                                  | Light   | Dark    |
| ------------------------------ | ------------------------------------------------------------------------- | ------- | ------- |
| `text` on `canvas`             | body text and headings on the page                                        | 15.65:1 | 15.44:1 |
| `text-muted` on `canvas`       | secondary text on the page                                                | 6.74:1  | 7.48:1  |
| `accent` on `canvas`           | links, selected tab, countersignatures on the page                        | 7.55:1  | 9.08:1  |
| `canvas` on `text`             | inverse text: selected filter, Live chip, brand mark, model-call icon     | 15.65:1 | 15.44:1 |
| `accent-strong` on `canvas`    | link hover on page                                                        | 10.28:1 | 11.98:1 |
| `accent-strong` on `surface`   | link hover on cards                                                       | 11.20:1 | 11.00:1 |
| `text` on `surface`            | body text and headings on cards and panels                                | 17.06:1 | 14.17:1 |
| `text-muted` on `surface`      | secondary text on cards and panels                                        | 7.35:1  | 6.87:1  |
| `accent` on `surface`          | links, selected tab, countersignatures on cards and panels                | 8.23:1  | 8.34:1  |
| `text` on `sunken`             | body text and headings on code blocks, wells, table heads                 | 14.45:1 | 16.16:1 |
| `text-muted` on `sunken`       | secondary text on code blocks, wells, table heads                         | 6.22:1  | 7.83:1  |
| `accent` on `sunken`           | links, selected tab, countersignatures on code blocks, wells, table heads | 6.97:1  | 9.51:1  |
| `text` on `accent-tint`        | text inside accent chips and panels                                       | 14.35:1 | 12.16:1 |
| `text-muted` on `accent-tint`  | secondary text inside accent panels                                       | 6.18:1  | 5.89:1  |
| `text` on `await-tint`         | text inside await chips and panels                                        | 15.11:1 | 11.60:1 |
| `text-muted` on `await-tint`   | secondary text inside await panels                                        | 6.51:1  | 5.62:1  |
| `text` on `done-tint`          | text inside done chips and panels                                         | 14.47:1 | 12.78:1 |
| `text-muted` on `done-tint`    | secondary text inside done panels                                         | 6.24:1  | 6.19:1  |
| `text` on `deny-tint`          | text inside deny chips and panels                                         | 13.96:1 | 13.22:1 |
| `text-muted` on `deny-tint`    | secondary text inside deny panels                                         | 6.01:1  | 6.41:1  |
| `accent` on `accent-tint`      | selected nav item, person chips                                           | 6.92:1  | 7.15:1  |
| `on-accent` on `accent`        | primary button label                                                      | 8.30:1  | 8.58:1  |
| `on-accent` on `accent-strong` | primary button label, hover                                               | 11.30:1 | 11.32:1 |
| `await` on `canvas`            | amber 'needs a person' label on canvas                                    | 5.97:1  | 10.10:1 |
| `await` on `surface`           | amber 'needs a person' label on surface                                   | 6.50:1  | 9.27:1  |
| `await` on `await-tint`        | amber 'needs a person' label on await-tint                                | 5.76:1  | 7.58:1  |
| `done` on `canvas`             | green 'executed' label on canvas                                          | 6.44:1  | 9.71:1  |
| `done` on `surface`            | green 'executed' label on surface                                         | 7.02:1  | 8.91:1  |
| `done` on `done-tint`          | green 'executed' label on done-tint                                       | 5.96:1  | 8.03:1  |
| `deny` on `canvas`             | red 'denied' label on canvas                                              | 6.33:1  | 8.40:1  |
| `deny` on `surface`            | red 'denied' label on surface                                             | 6.90:1  | 7.71:1  |
| `deny` on `deny-tint`          | red 'denied' label on deny-tint                                           | 5.65:1  | 7.20:1  |
| `deny` on `sunken`             | injected text flagged inside a code block                                 | 5.85:1  | 8.79:1  |

## Borders, fills, icons and focus, 3:1

| Foreground on background     | Used for                                             | Light  | Dark   |
| ---------------------------- | ---------------------------------------------------- | ------ | ------ |
| `line-strong` on `canvas`    | input, button and table-control borders              | 3.38:1 | 4.05:1 |
| `focus` on `canvas`          | focus ring                                           | 7.55:1 | 9.08:1 |
| `await-mark` on `canvas`     | amber bars, borders and dots                         | 3.89:1 | 7.18:1 |
| `done-mark` on `canvas`      | green bars and dots                                  | 3.87:1 | 6.31:1 |
| `deny-mark` on `canvas`      | red bars and dots                                    | 4.48:1 | 5.04:1 |
| `accent` on `canvas`         | meter fill, step rail, signature line                | 7.55:1 | 9.08:1 |
| `line-strong` on `surface`   | input, button and table-control borders              | 3.68:1 | 3.71:1 |
| `focus` on `surface`         | focus ring                                           | 8.23:1 | 8.34:1 |
| `await-mark` on `surface`    | amber bars, borders and dots                         | 4.24:1 | 6.59:1 |
| `done-mark` on `surface`     | green bars and dots                                  | 4.22:1 | 5.79:1 |
| `deny-mark` on `surface`     | red bars and dots                                    | 4.88:1 | 4.62:1 |
| `accent` on `surface`        | meter fill, step rail, signature line                | 8.23:1 | 8.34:1 |
| `focus` on `sunken`          | focus ring on wells                                  | 6.97:1 | 9.51:1 |
| `accent` on `sunken`         | meter fill on its track                              | 6.97:1 | 9.51:1 |
| `await-mark` on `sunken`     | amber meter fill on its track                        | 3.59:1 | 7.52:1 |
| `done-mark` on `sunken`      | green fill on its track                              | 3.57:1 | 6.61:1 |
| `text-muted` on `sunken`     | neutral meter fill on its track                      | 6.22:1 | 7.83:1 |
| `await-mark` on `await-tint` | amber border of the approval card                    | 3.75:1 | 5.39:1 |
| `deny-mark` on `deny-tint`   | red border of a denied event                         | 3.99:1 | 4.31:1 |
| `done-mark` on `done-tint`   | green border of an executed step                     | 3.58:1 | 5.23:1 |
| `line-strong` on `sunken`    | borders of controls inside wells                     | 3.12:1 | 4.23:1 |
| `focus` on `await-tint`      | focus ring inside the amber waiting panel            | 7.29:1 | 6.82:1 |
| `focus` on `accent-tint`     | focus ring on the selected nav item and open message | 6.92:1 | 7.15:1 |
| `focus` on `deny-tint`       | focus ring on a radio in the picked reason           | 6.74:1 | 7.78:1 |

Result: 57 pairs, 114 measurements, 0 failures; lowest text 5.62:1 (text-muted on await-tint, dark); lowest mark 3.12:1 (line-strong on sunken, light).
