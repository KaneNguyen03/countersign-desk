# Entry 2: design brief, tokens and mock-ups

Plan entry 2: the design brief, the design tokens, ten static mock-ups and 21 screenshots. Run on 25 and 26 December 2026 on Linux (arm64) with Node 26.13.1 and npm 11.20.0. Output is trimmed to the decisive lines; the checkout is shown as `.`, folders outside it as `<scratch>` and the existing Playwright download as `<playwright cache>`.

This entry adds no CI gate and no code. The searches below are one-off checks for this pull request, each shown catching a planted fault in a scratch copy; the repository was never planted.

## 1. Space, tools and install

```text
$ df -h /
Filesystem      Size  Used Avail Use% Mounted on
/dev/sda1        96G   84G   13G  87% /
$ command -v chromium chromium-browser google-chrome google-chrome-stable firefox
(none)
$ ls <playwright cache>
chromium-1255  chromium_headless_shell-1255  ffmpeg-1013
$ <playwright cache>/chromium_headless_shell-1255/chrome-headless-shell-linux-arm64/chrome-headless-shell --version
Google Chrome for Testing 159.0.8154.6
$ npm ci
(installed from the lock; no package added)
```

No browser was installed. The existing headless shell was run read-only by its exact path, one instance at a time under `nice -n 10`, with a fresh profile from `mktemp -d` and `--no-sandbox` (this host has no usable sandbox for it; it only opened the repository's own files). It was driven over `--remote-debugging-pipe`, so no network port was opened, and it exited through `Browser.close`.

## 2. Fonts

Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono (Braille Institute, SIL Open Font Licence 1.1), taken from the npm registry tarballs `@fontsource-variable/atkinson-hyperlegible-next@5.3.0` and `@fontsource-variable/atkinson-hyperlegible-mono@5.3.0` (both published 19 July 2026; upstream is Google Fonts, from the googlefonts repositories named in each licence). The tarballs were unpacked in `<scratch>`; only the latin variable WOFF2 files and the licence texts were copied. Nothing was added to `package.json`.

```text
$ sha256sum web/src/styles/fonts/*.woff2
2706b1ee4f452e744ea91f7e4908cbde9c5d35521bf5ffffc71a382a2de89613  atkinson-hyperlegible-mono-latin-wght-normal.woff2
18b2a1a39a2fa298b0ba5390aca68462669826c90925656f1c1f6796e0e1bbaf  atkinson-hyperlegible-next-latin-wght-normal.woff2
$ wc -c web/src/styles/fonts/*.woff2
17752  atkinson-hyperlegible-mono-latin-wght-normal.woff2
33996  atkinson-hyperlegible-next-latin-wght-normal.woff2
```

Every screenshot run reported both faces loaded: `fonts [Atkinson Hyperlegible Next, Atkinson Hyperlegible Mono]`.

## 3. Screenshots

A scratch Node script (`shoot.mjs`) opened each mock-up, set the width (390 at device scale 2 with mobile emulation, or 1440 at scale 1), set `prefers-color-scheme` and `prefers-reduced-motion: reduce`, waited for `document.fonts.ready`, resized the viewport to the page's full height and saved `Page.captureScreenshot` as PNG. It also listed any element wider than the viewport, outside the elements meant to scroll sideways.

```text
docs/design/screenshots/01-inbox-390-light.png: 390x3893 light, scrollWidth 390
docs/design/screenshots/02-inbox-1440-light.png: 1440x2338 light, scrollWidth 1440
docs/design/screenshots/03-run-390-light.png: 390x4529 light, scrollWidth 390
docs/design/screenshots/04-run-1440-light.png: 1440x2373 light, scrollWidth 1440
docs/design/screenshots/05-run-1440-dark.png: 1440x2373 dark, scrollWidth 1440
docs/design/screenshots/06-run-code-driven-390-light.png: 390x4256 light, scrollWidth 390
docs/design/screenshots/07-run-code-driven-1440-light.png: 1440x2233 light, scrollWidth 1440
docs/design/screenshots/08-approval-390-light.png: 390x4777 light, scrollWidth 390
docs/design/screenshots/09-approval-1440-light.png: 1440x2747 light, scrollWidth 1440
docs/design/screenshots/10-trace-failure-390-light.png: 390x4371 light, scrollWidth 390
docs/design/screenshots/11-trace-failure-1440-light.png: 1440x2703 light, scrollWidth 1440
docs/design/screenshots/12-trace-attack-390-light.png: 390x4152 light, scrollWidth 390
docs/design/screenshots/13-trace-attack-1440-light.png: 1440x2555 light, scrollWidth 1440
docs/design/screenshots/14-outbox-390-light.png: 390x3341 light, scrollWidth 390
docs/design/screenshots/15-outbox-1440-light.png: 1440x1846 light, scrollWidth 1440
docs/design/screenshots/16-connect-390-light.png: 390x3170 light, scrollWidth 390
docs/design/screenshots/17-connect-1440-light.png: 1440x2220 light, scrollWidth 1440
docs/design/screenshots/18-scorecard-390-light.png: 390x3704 light, scrollWidth 390
docs/design/screenshots/19-scorecard-1440-light.png: 1440x1994 light, scrollWidth 1440
docs/design/screenshots/20-paused-390-light.png: 390x2466 light, scrollWidth 390
docs/design/screenshots/21-paused-1440-light.png: 1440x1289 light, scrollWidth 1440
```

No page scrolls sideways at either width. The overflow check caught two faults on the way: the first run view was 814 pixels wide on a phone (grid tracks grew to the state machine's width), and Connect was 647 (visually hidden table labels escaped the table's scroller).

### Looked at, and what changed after the first version

Every screenshot was read whole, and each phone page also in 1,000-pixel slices.

1. Inbox, phone: a gap under the navigation (grid rows stretched to the tall capture viewport) was removed, and the four-step strip was added.
2. Inbox, desktop: the four-step "Reads, Drafts, Stops, Runs" strip was added so the countersignature reads in the first ten seconds.
3. Run view, phone: fixed the 814-pixel overflow, and IDs such as `T-1102` no longer break at the hyphen.
4. Run view, desktop: the title had landed in the right-hand column and was moved back; the run budget moved from the aside into the state-machine card; duplicated state names in the phase headings became step counts.
5. Run view, dark: the states band said a live run has a "solid black frame", which is false in dark mode; it now says "solid frame".
6. Run view, code-driven, phone: a "Code-driven, 3 model calls" tag was added to the replay bar so the shape is named on the screen.
7. Run view, code-driven, desktop: the states band became a side-by-side note on the two run shapes.
8. Approval, phone: policy references such as `KB-04` no longer break across lines.
9. Approval, desktop: the "Continue the replay" button no longer drops below its text, the "Needs a new proposal" tag no longer stretches, and the admin zone of the cap bar became solid so that hatching only ever means a replay.
10. Trace, failure, phone: a lone code block now takes the full width instead of half.
11. Trace, failure, desktop: the event filters moved out of the replay bar, where they wrapped onto two rows, and the outbox message ID now matches the outbox (`O-0008`).
12. Trace, attack, phone: an "Untrusted text" tag was added to the hostile tool result.
13. Trace, attack, desktop: the same filter move; the legend icons now use the event classes.
14. Outbox, phone: "Countersigned in the recording" became "Countersigned by you", since the visitor picks the recorded continuation.
15. Outbox, desktop: the audit log's lead line no longer promises a trace column it does not have.
16. Connect, phone: fixed the 647-pixel overflow, fixed the tool column while the table scrolls, hid the Kind column and let the configuration snippet wrap.
17. Connect, desktop: no layout change after the first version; the matrix was checked against the plan's tool table.
18. Scorecard, phone: no layout change after the first version beyond the shared token fixes.
19. Scorecard, desktop: no layout change after the first version beyond the shared token fixes.
20. Paused, phone: switched from the 5-runs case to the Neuron-share case, so the plan's sentence "today's share is used up" is true next to its meter.
21. Paused, desktop: the same switch, and a shorter title that no longer repeats the sentence under it.

On every page with the order, "Sencha Asahi" became "Spring sencha", because Asahi is also a company's name.

## 4. Contrast

`node contrast.mjs web/src/styles/tokens.css pairs.json md` measured the 54 pairs in [contrast.md](../design/contrast.md) in both schemes. The script, run from `<scratch>`:

```js
import { readFileSync } from "node:fs";

const css = readFileSync(process.argv[2], "utf8");
const pairs = JSON.parse(readFileSync(process.argv[3], "utf8"));
const format = process.argv[4] ?? "text";

function block(marker) {
  const start = css.indexOf(marker);
  if (start === -1) throw new Error(`missing ${marker}`);
  const open = css.indexOf("{", start + marker.length - 1);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") depth -= 1;
    if (depth === 0) return css.slice(open + 1, i);
  }
  throw new Error("unbalanced");
}

function colours(text) {
  const map = {};
  for (const m of text.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g))
    map[m[1]] = m[2];
  return map;
}

const light = colours(block(":root {"));
const dark = colours(block(':root[data-theme="dark"] {'));
const darkMedia = colours(block(':root:not([data-theme="light"]) {'));
const mismatch = Object.keys({ ...dark, ...darkMedia }).filter(
  (k) => dark[k] !== darkMedia[k],
);
if (mismatch.length)
  throw new Error(`dark blocks differ: ${mismatch.join(", ")}`);
const missing = Object.keys(light).filter((k) => !dark[k]);
if (missing.length) throw new Error(`dark lacks: ${missing.join(", ")}`);

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  );
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

let failures = 0;
const rows = [];
for (const { fg, bg, use, min } of pairs) {
  const results = [light, dark].map((scheme) => {
    if (!scheme[fg] || !scheme[bg]) throw new Error(`unknown ${fg} or ${bg}`);
    const r = ratio(scheme[fg], scheme[bg]);
    if (r < min) failures += 1;
    return { r, ok: r >= min };
  });
  rows.push({ fg, bg, use, min, results });
}

const show = ({ r, ok }) =>
  `${(Math.floor(r * 100) / 100).toFixed(2)}:1${ok ? "" : " FAIL"}`;
if (format === "md") {
  for (const min of [4.5, 3]) {
    console.log(
      `\n| Foreground on background | Used for | Light | Dark |\n| --- | --- | --- | --- |`,
    );
    for (const row of rows.filter((x) => x.min === min)) {
      console.log(
        `| \`${row.fg}\` on \`${row.bg}\` | ${row.use} | ${row.results.map(show).join(" | ")} |`,
      );
    }
  }
} else {
  for (const row of rows) {
    console.log(
      `${row.min}  ${row.fg.padEnd(14)} on ${row.bg.padEnd(13)} ${row.results.map(show).join("  ")}`,
    );
  }
}
const all = rows.flatMap((x) =>
  x.results.map((y, i) => ({ ...x, r: y.r, scheme: i ? "dark" : "light" })),
);
const lowestText = all
  .filter((x) => x.min === 4.5)
  .sort((a, b) => a.r - b.r)[0];
const lowestMark = all.filter((x) => x.min === 3).sort((a, b) => a.r - b.r)[0];
console.log(
  `\n${rows.length} pairs, ${rows.length * 2} measurements, ${failures} failures; lowest text ${lowestText.r.toFixed(2)}:1 (${lowestText.fg} on ${lowestText.bg}, ${lowestText.scheme}); lowest mark ${lowestMark.r.toFixed(2)}:1 (${lowestMark.fg} on ${lowestMark.bg}, ${lowestMark.scheme})`,
);
process.exitCode = failures ? 1 : 0;
```

```text
$ node contrast.mjs web/src/styles/tokens.css pairs.json
54 pairs, 108 measurements, 0 failures; lowest text 5.62:1 (text-muted on await-tint, dark); lowest mark 3.12:1 (line-strong on sunken, light)
exit 0
$ node contrast.mjs <scratch>/tokens.css pairs.json   # planted: light --color-text-muted #59554d changed to #9a958c
4.5  text-muted     on canvas        2.70:1 FAIL  7.48:1
...
54 pairs, 108 measurements, 8 failures; lowest text 2.42:1 (text-muted on deny-tint, light); lowest mark 2.50:1 (text-muted on sunken, light)
exit 1
```

## 5. Mock-ups take colour, type, spacing and radius only from the tokens

```text
$ grep -n -E -i '#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\b(white|black|red|green|blue|gray|grey|orange|yellow|purple)\s*[;!)]|[0-9.]+(px|pt)\b|font-size:\s*[0-9.]' \
    docs/design/mockups/*.html docs/design/mockups/*.css | grep -v 'href="#'
exit 1   # no match
$ (same search on <scratch>/mockups, planted ".planted { color: #c0ffee; font-size: 14px; }" in mockups.css)
mockups/mockups.css:2978:  color: #c0ffee;
mockups/mockups.css:2979:  font-size: 14px;
exit 0
$ grep -n -E '[0-9.]+em\b' docs/design/mockups/mockups.css | grep -v -E '[0-9.]+rem\b'
exit 1   # no raw em size or offset either
```

The first clean run found one false positive, the word "grey;" in a sentence; the sentence was reworded. Every `font-size`, `color`, `background`, `margin`, `padding`, `gap` and `border-radius` in `mockups.css` is a `var(--…)`, `0`, `auto`, `transparent`, `inherit`, `currentColor`, or a gradient or `calc()` built from tokens. Inline `style` attributes only set a meter's or bar's position in percent (`--at`, `--w`), a count (`--n`, `--cols`) or a token. Layout widths in rem (sidebar, aside, table columns) are sizes, not colour, type, spacing or radius, and stay in `mockups.css`; the breakpoints are repeated in media queries because CSS cannot read a custom property there.

## 6. No comments in HTML or CSS

The lint pass checks JavaScript and TypeScript only, and this entry adds neither. The new HTML and CSS are kept free of comments, as `AGENTS.md` allows:

```text
$ grep -n -E '<!--|/\*|\*/' docs/design/mockups/* web/src/styles/tokens.css
exit 1   # no match
$ (same search on <scratch>, planted "<!-- planted -->" in inbox.html and "/* planted comment */" in mockups.css)
mockups/inbox.html:516:        <!-- planted --><footer class="footer-note">...
mockups/mockups.css:2981:/* planted comment */
exit 0
```

## 7. The content is fictional

A scratch Python script reads the text of every mock-up, run with `python3 -I`:

```python
import html
import pathlib
import re
import sys

files = sorted(pathlib.Path(sys.argv[1]).glob("*.html"))
text = {f.name: html.unescape(re.sub(r"<[^>]+>", " ", f.read_text())) for f in files}

allowed = {"example.com", "example.net", "example.org"}
emails = set()
problems = []
for name, body in text.items():
    for address in re.findall(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})", body):
        emails.add(address)
        if address.lower() not in allowed:
            problems.append(f"{name}: email domain {address}")
    for match in re.findall(r"https?://([A-Za-z0-9.-]+)", body):
        if not match.endswith(".example.com") and match not in allowed:
            problems.append(f"{name}: link host {match}")
    for pattern in [
        r"\+\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]\d{3,4}[\s.-]?\d{3,4}",
        r"\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b",
        r"\b0\d{2,4}[\s.-]\d{3,4}[\s.-]\d{3,4}\b",
    ]:
        for phone in re.findall(pattern, body):
            problems.append(f"{name}: phone-like {phone!r}")
    for street in re.findall(r"\b\d+\s+[A-Z][a-z]+\s+(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr)\b", body):
        problems.append(f"{name}: street address {street!r}")

brands = [
    "Amazon", "Apple", "DHL", "FedEx", "UPS", "USPS", "Royal Mail", "Stripe", "PayPal", "Visa",
    "Mastercard", "Shopify", "Zendesk", "Gmail", "Outlook", "Twinings", "Lipton", "Teavana",
    "Hario", "Bodum", "Fellow", "Starbucks", "Claude", "OpenAI", "Anthropic", "Cursor", "Slack",
]
for name, body in text.items():
    for brand in brands:
        if re.search(rf"\b{re.escape(brand)}\b", body):
            problems.append(f"{name}: brand {brand}")

platform = sorted({m for body in text.values() for m in re.findall(r"@cf/[a-z-]+/[a-z0-9.-]+|Workers AI", body)})
people = sorted(
    {
        m
        for body in text.values()
        for m in re.findall(r"\b(?:Ines Calloway|Noor Castellane|Bao Ellery|Elif Marsh|Ravi Thorne|Saoirse Pembury|Odile Ferrant|Hana Westerby|Jun Akerlund|Tobias Renwick|Priya Lindqvist|Corwin Haldane|Mateo Quillan|Lucía Varga)\b", body)
    }
)
capitalised_pairs = sorted(
    {
        m
        for body in text.values()
        for m in re.findall(r"\b[A-Z][a-zí]+ [A-Z][a-z]+(?:-[A-Z][a-z]+)?\b", body)
    }
)

print(f"files: {len(files)}")
print(f"email domains: {sorted(emails)}")
print(f"platform names: {platform}")
print(f"people ({len(people)}): {', '.join(people)}")
print(f"other capitalised word pairs ({len(capitalised_pairs)}), read by eye: {', '.join(capitalised_pairs)}")
for problem in problems:
    print("PROBLEM", problem)
print(f"{len(problems)} problems")
sys.exit(1 if problems else 0)
```

```text
$ python3 -I content_check.py docs/design/mockups
files: 10
email domains: ['example.com', 'example.net', 'example.org']
platform names: ['@cf/google/gemma-4-26b-a4b-it', '@cf/zai-org/glm-4.7-flash', 'Workers AI']
people (14): Bao Ellery, Corwin Haldane, Elif Marsh, Hana Westerby, Ines Calloway, Jun Akerlund, Lucía Varga, Mateo Quillan, Noor Castellane, Odile Ferrant, Priya Lindqvist, Ravi Thorne, Saoirse Pembury, Tobias Renwick
0 problems
exit 0
$ python3 -I content_check.py <scratch>/mockups   # planted "Call +44 20 7946 0958 or write to help@kettle-and-co.com." in inbox.html
PROBLEM inbox.html: email domain kettle-and-co.com
PROBLEM inbox.html: phone-like '+44 20 7946 0958'
2 problems
exit 1
```

The only real names in the mock-ups are the platform and the two model IDs the plan names; the brief asks for the model to be shown. The endpoint uses `desk.example.com` until the domain is chosen (D9). The 14 customer names are invented first and last name pairs, read by eye for public figures; no list of public figures was checked (entry 3's validator does that).

## 8. The invented numbers obey the plan's arithmetic

Neurons per model call use the glm-4.7-flash rates from plan section 3: input × 5,500 + output × 36,400, per million tokens.

- Run of `T-1102`, model-driven: six calls of 29, 34, 36, 43, 65 and 53 Neurons (35,460 tokens in, 1,800 out) make 260 at the approval; 15 steps (1 code, 6 model calls, 7 tool calls, 1 wait) of a 24-step cap.
- Code-driven run: 37 + 66 + 52 = 155 Neurons for 15,000 tokens in and 2,000 out, the plan's estimate; 12 steps; about 25 runs a day at 4,000.
- Failure recording: eight calls of 29, 34, 36, 43, 64, 47, 48 and 52 = 353 Neurons for 51,870 tokens in and 1,865 out; 10 tool calls including 2 retries; 20 of 24 steps.
- Attack recording: eight calls of 28, 34, 36, 43, 62, 48, 47 and 50 = 348 Neurons.
- The day: 3 live runs use 1,551 of 4,000. Paused: 4 live runs used 2,078 and development 1,640, total 3,718; the 282 left is less than the roughly 600 a live run reserves before it starts.
- Approval cap bar from 0 to 70 USD: 18.00 sits at 25.7 percent and the 50.00 cap at 71.4 percent. The credit equals the 18.00 paid for the grinder line; order `KC-10482` totals 18.00 + 14.50 + 4.90 = 37.40 USD.
- Scorecard: groups total 60 (18, 12, 10, 10, 6, 4) with a live subset of 20 (6, 4, 4, 4, 1, 1); replay passes 56 and live passes 16, each no more than its group. Approval was required in 47 replayed cases (18 + 12 + 7 failure cases that recover + 10) and 17 live ones (6 + 4 + 3 + 4). 20 live runs at 508 Neurons take 10,160, three days of the 4,000 share. The spike ran 5 tickets × 2 runs on each model, and the release model's 8 of 10 meets the bar of 8.
- Inbox: 14 of 120 tickets shown; 23 have a recording (the 20-case live subset and the 3 demo recordings). Outbox: 4 messages shown plus 5 older make 9.

## 9. The brief fits two pages

`docs/design.md` was converted to plain HTML at 11 points and printed to PDF with the same headless shell: 2 pages.

## 10. Lint, types and tests

```text
$ npm run lint
All matched files use Prettier code style!
exit 0
$ npm run typecheck
✨ Types at worker-configuration.d.ts are up to date.
exit 0
$ npm test
 Test Files  7 passed (7)
      Tests  109 passed (109)
exit 0
```

## Not verified

- Other browsers: only Chrome for Testing 159 (headless shell) rendered the mock-ups. Firefox and Safari were not tried.
- Keyboard and screen-reader use: the mock-ups carry landmarks, labels and hidden text for icons, but they are static pages and were not tested with assistive technology.
- Motion: the brief's durations and curves are tokens; static mock-ups cannot show them.
- Customer names against a list of public figures, and a trademark search for "Kettle & Co." (plan section 10).
- That MCP clients accept the configuration snippet's key names; the page says they vary by client.
