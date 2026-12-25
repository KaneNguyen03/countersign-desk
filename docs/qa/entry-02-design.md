# Entry 2: design brief, tokens and mock-ups

Plan entry 2: the design brief, the design tokens, ten static mock-ups and 23 screenshots, with the fixes of the first review round (section 11). Run on 25 and 26 December 2026 on Linux (arm64) with Node 26.13.1 and npm 11.20.0. Output is trimmed to the decisive lines; the checkout is shown as `.`, folders outside it as `<scratch>` and the existing Playwright download as `<playwright cache>`.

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

Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono (Braille Institute, SIL Open Font Licence 1.1), taken from the npm registry tarballs `@fontsource-variable/atkinson-hyperlegible-next@5.3.0` and `@fontsource-variable/atkinson-hyperlegible-mono@5.3.0` (both published 19 July 2026; upstream is Google Fonts, from the googlefonts repositories named in each licence). The tarballs were unpacked in `<scratch>`; only the latin variable WOFF2 files were copied. The licence texts are the upstream `OFL.txt` of `googlefonts/atkinson-hyperlegible-next` (commit `7925f50f649b`) and `googlefonts/atkinson-hyperlegible-next-mono` (commit `154d50362016`), fetched from GitHub. Nothing was added to `package.json`.

```text
$ sha256sum web/src/styles/fonts/*.woff2
2706b1ee4f452e744ea91f7e4908cbde9c5d35521bf5ffffc71a382a2de89613  atkinson-hyperlegible-mono-latin-wght-normal.woff2
18b2a1a39a2fa298b0ba5390aca68462669826c90925656f1c1f6796e0e1bbaf  atkinson-hyperlegible-next-latin-wght-normal.woff2
$ wc -c web/src/styles/fonts/*.woff2
17752  atkinson-hyperlegible-mono-latin-wght-normal.woff2
33996  atkinson-hyperlegible-next-latin-wght-normal.woff2
```

```text
$ sha256sum web/src/styles/fonts/OFL-*.txt
1ebb31cf7393164f20d10c1d48406cddb5314feff8465531cf1e4ba37e9dd740  OFL-AtkinsonHyperlegibleMono.txt
aca6a428580965d2297d1b718042dd427c2a9443ece3b0d02d758e161e0c4030  OFL-AtkinsonHyperlegibleNext.txt
```

Each equals the upstream file's hash. Every screenshot run reported both faces loaded: `fonts [Atkinson Hyperlegible Next, Atkinson Hyperlegible Mono]`.

## 3. Screenshots

A scratch Node script (`shoot.mjs`) started the headless shell with `--headless --no-sandbox --disable-gpu --hide-scrollbars --font-render-hinting=none --allow-file-access-from-files`, opened each mock-up, set the width (390 at device scale 2 with mobile emulation, or 1440 at scale 1), set `prefers-color-scheme` and `prefers-reduced-motion: reduce`, waited for `document.fonts.ready`, resized the viewport to the page's full height and saved `Page.captureScreenshot` as PNG. It also listed any element wider than the viewport, outside the elements meant to scroll sideways.

```text
docs/design/screenshots/01-inbox-390-light.png: 390x3973 light, scrollWidth 390
docs/design/screenshots/02-inbox-1440-light.png: 1440x2364 light, scrollWidth 1440
docs/design/screenshots/03-run-390-light.png: 390x4643 light, scrollWidth 390
docs/design/screenshots/04-run-1440-light.png: 1440x2402 light, scrollWidth 1440
docs/design/screenshots/05-run-1440-dark.png: 1440x2402 dark, scrollWidth 1440
docs/design/screenshots/06-run-code-driven-390-light.png: 390x4295 light, scrollWidth 390
docs/design/screenshots/07-run-code-driven-1440-light.png: 1440x2237 light, scrollWidth 1440
docs/design/screenshots/08-approval-390-light.png: 390x5985 light, scrollWidth 390
docs/design/screenshots/09-approval-1440-light.png: 1440x3339 light, scrollWidth 1440
docs/design/screenshots/10-trace-failure-390-light.png: 390x5098 light, scrollWidth 390
docs/design/screenshots/11-trace-failure-1440-light.png: 1440x3048 light, scrollWidth 1440
docs/design/screenshots/12-trace-attack-390-light.png: 390x4836 light, scrollWidth 390
docs/design/screenshots/13-trace-attack-1440-light.png: 1440x2887 light, scrollWidth 1440
docs/design/screenshots/14-outbox-390-light.png: 390x3616 light, scrollWidth 390
docs/design/screenshots/15-outbox-1440-light.png: 1440x2019 light, scrollWidth 1440
docs/design/screenshots/16-connect-390-light.png: 390x3282 light, scrollWidth 390
docs/design/screenshots/17-connect-1440-light.png: 1440x2276 light, scrollWidth 1440
docs/design/screenshots/18-scorecard-390-light.png: 390x3738 light, scrollWidth 390
docs/design/screenshots/19-scorecard-1440-light.png: 1440x1992 light, scrollWidth 1440
docs/design/screenshots/20-paused-390-light.png: 390x2695 light, scrollWidth 390
docs/design/screenshots/21-paused-1440-light.png: 1440x1363 light, scrollWidth 1440
docs/design/screenshots/22-focus-approve-light.png: 799x473 at scale 2, a crop
docs/design/screenshots/23-focus-approve-dark.png: 799x473 at scale 2, a crop
```

No page scrolls sideways at either width. A second render of all 23 into `<scratch>` gave pixel-identical images (section 11, N1). The overflow check caught two faults on the way: the first run view was 814 pixels wide on a phone (grid tracks grew to the state machine's width), and Connect was 647 (visually hidden table labels escaped the table's scroller).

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

`node contrast.mjs web/src/styles/tokens.css pairs.json md` measured the 57 pairs in [contrast.md](../design/contrast.md) in both schemes. The script, run from `<scratch>`:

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
57 pairs, 114 measurements, 0 failures; lowest text 5.62:1 (text-muted on await-tint, dark); lowest mark 3.12:1 (line-strong on sunken, light)
exit 0
$ node contrast.mjs <scratch>/tokens.css pairs.json   # planted: light --color-text-muted #59554d changed to #9a958c
4.5  text-muted     on canvas        2.70:1 FAIL  7.48:1
...
57 pairs, 114 measurements, 8 failures; lowest text 2.42:1 (text-muted on deny-tint, light); lowest mark 2.50:1 (text-muted on sunken, light)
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
        for m in re.findall(r"\b(?:Ines Calloway|Noor Castellane|Bao Ellery|Elif Marsh|Ravi Thorne|Saoirse Pembury|Odile Wrexford|Hana Westerby|Jun Akerlund|Tobias Merrifield|Priya Lindqvist|Corwin Ashgrove|Mateo Quillan|Liesel Varnham)\b", body)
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
people (14): Bao Ellery, Corwin Ashgrove, Elif Marsh, Hana Westerby, Ines Calloway, Jun Akerlund, Liesel Varnham, Mateo Quillan, Noor Castellane, Odile Wrexford, Priya Lindqvist, Ravi Thorne, Saoirse Pembury, Tobias Merrifield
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

Every number below is invented for the mock-ups and tagged ILLUSTRATIVE on its page; this section only shows that the inventions are consistent with each other and with the plan. Neurons per model call use the glm-4.7-flash rates from plan section 3: input × 5,500 + output × 36,400, per million tokens.

- Run of `T-1102`, model-driven: six calls of 29, 34, 36, 43, 65 and 53 Neurons (35,460 tokens in, 1,800 out) make 260 at the approval; 15 steps (1 code, 6 model calls, 7 tool calls, 1 wait). The branch shown (credit run, reply rejected) adds 4 steps and 2 model calls, so the recording has 19 steps, under the illustrative caps of 32 steps and 16 model calls. The longest branch, a redraft and a second approval, adds about 9 steps: 24 of 32.
- Code-driven run: 37 + 66 + 52 = 155 Neurons for 15,000 tokens in and 2,000 out, the plan's estimate; 12 steps of 24 and 3 model calls of 6 at the approval; 14 steps in the recording; a redraft adds one model call (4 of 6).
- Failure recording: eight calls of 29, 34, 36, 43, 64, 47, 48 and 52 = 353 Neurons for 51,870 tokens in and 1,865 out; 10 tool calls including 2 retries; 20 of 32 steps.
- Attack recording: eight calls of 28, 34, 36, 43, 62, 48, 47 and 50 = 348 Neurons.
- The day: 3 live runs use 1,551 of 4,000. Paused: 4 live runs used 2,078 and development 1,874, total 3,952; 48 are left. A first model call reserves its estimated input plus `max_tokens` (plan section 3): about 4,100 × 5,500 + 1,024 × 36,400 per million, so about 60 Neurons, which does not fit.
- Approval cap bar from 0 to 70 USD: 18.00 sits at 25.7 percent and the 50.00 cap at 71.4 percent. The credit equals the 18.00 paid for the grinder line; order `KC-10482` totals 18.00 + 14.50 + 4.90 = 37.40 USD.
- Scorecard: groups total 60 (18, 12, 10, 10, 6, 4) with a live subset of 20 (6, 4, 4, 4, 1, 1); the invented replay passes (56) and live passes (16) are each no more than their group. The invented approval counts are 47 replayed cases (18 + 12 + 7 failure cases that recover + 10) and 17 live ones (6 + 4 + 3 + 4). 20 live runs at an invented 508 Neurons would take 10,160, three days of the 4,000 share. The spike as planned is 5 tickets × 2 runs on each model, so the invented "8 of 10" for the release model is out of the right total.
- Time and order (`docs/design.md`, "Time and order"): recordings on 9 February 2027 at 13:05, 14:32 and 15:48 UTC; scoring 10 to 12 February and the last replay 14 February; the visitor's "today" is 23 February at UTC+7. The visitor's acts, in order: countersign `P-1111-1` at 17:06:10 and its effect at 17:06:11, `P-1105-1` at 17:18:02 and 17:18:03, `P-1096-1` at 17:30:40 and 17:30:41 (message `O-0003`), the credit `P-1102-2` countersigned at 17:42:40 with nothing run, the reply `P-1102-1` rejected at 17:43:05, the credit run at 17:43:06. The inbox is set before 17:42 (three replies sent, `T-1102` waiting), the approval page and the outbox after 17:43:06, the paused page at 23:48.
- Inbox: 14 of 120 tickets shown; 23 have a recording (the 20-case live subset and the 3 demo recordings). Outbox: 3 messages and 9 audit entries today, matching the acts above.

## 9. The brief fits two pages

`docs/design.md` was converted to plain HTML (11 pt body, 12 pt headings, line height 1.35) and printed with the same headless shell to A4 with 2 cm margins on every side: 2 pages. The script is `brief_pdf.py` plus `pdf.mjs` in `<scratch>`.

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

## 11. Review round 1

The independent review of `f757895` (pull request comment "pullrequestreview-6509539356") passed with conditions: nine Should-fix items and eleven Notes. All nine and Notes N1, N2, N4, N7, N8, N9 and N10 are fixed here; N3 is fixed in section 9. The look is unchanged beyond what the items needed.

### S1 and S2, layout at seven widths

A scratch script (`probe.mjs`) renders every page at 320, 390, 768, 1024, 1100, 1280 and 1440 px in each scheme and fails a render on sideways scroll, on an element past the right edge outside a sideways scroller, on clipped content, on two text runs that overprint, or on a code block narrower than 192 px. On `f757895` it reproduced the review's defects:

```text
FAIL inbox 1024 light overlap="My grinder arrived broken, ord" x "Ines Calloway" ...
FAIL run 320 light overlap="get_customer({"customer_id": "" x "31 ms" ...
FAIL trace-failure 1024 light h=7285 overlap="Arguments" x "Result"
FAIL trace-attack 1024 light h=11586 overlap="Arguments" x "Result, structuredContent"
FAIL outbox 1024 light offscreen=span.mono right=1066
9 renders with problems
```

The fix follows `docs/design.md`: the sidebar appears at 64 rem, the aside moves beside the content at 90 rem, and the rows inside a card (trace events, audit entries, inbox rows, arguments beside results) take their columns from the card's own width with container queries. Long calls wrap inside their column, and the stepper's labels wrap.

```text
$ node probe.mjs <shell> docs/design/mockups <10 pages> 320,390,768,1024,1100,1280,1440 light
0 renders with problems        # 70 renders
$ (same, dark)
0 renders with problems        # 70 renders
```

Renders at 1024 px (attack trace, approval), 1100 px (inbox, outbox) and 320 px (approval) were also read by eye.

### S3 and S4, time and order

The rule is in `docs/design.md`, "Time and order", and section 8 lists every act in order. Recorded events show "Recorded … UTC" (the traces gained their own times, 13:05 and 15:48 UTC); the visitor's acts show "your time" and UTC; ticket times say UTC. Undo is gone. The approval page lists what ran and when: countersigning the credit while the reply was open ran nothing, and the credit ran once the reply was decided. The navigation count is gone, and the outbox holds the three messages the visitor's earlier acts produced.

```text
$ grep -n -E 'Undo|MCP client, anonymous|reserves up to about|once all 5 live runs are used' docs/design/mockups/*.html
exit 1
```

A scratch search for clock times without "UTC", "your time" or "UTC+7" within 40 characters found four on the first pass (the outbox list), now labelled.

### S5, the illustrative mark

Tags were added to each phase heading and to the timeline head of both run views, to the trace's column head and every state row, to the attack row that says the model takes the bait (its sentence now says "In this illustrative recording"), to both proposals and the draft on the approval page, to the approval page's replay bar, to the outbox list, the open message and the audit log, and to each of the three recording cards in the inbox. On a trace the column head and every state row carry the tag, so any stretch of rows sits under one.

### S6, rules that contradict the plan

The paused page now reserves per model call (section 8), the five-run cap has its own sentence (the review's N5 wording, in the paused page's states band), and the audit log shows only the visitor's own decisions and their effects; Connect says anonymous calls never reach a visitor's log.

### S7, real controls

```text
approval.html button=7 input=8 fakebtn=0 role-row-link=0 th-row=3 caption=1
connect.html button=3 input=0 fakebtn=0 role-row-link=0 th-row=14 caption=1
inbox.html button=4 input=1 fakebtn=0 role-row-link=0 th-row=0 caption=0
outbox.html button=1 input=0 fakebtn=0 role-row-link=0 th-row=0 caption=0
paused.html button=3 input=1 fakebtn=0 role-row-link=0 th-row=0 caption=0
run-code-driven.html button=3 input=1 fakebtn=0 role-row-link=0 th-row=0 caption=0
run.html button=3 input=1 fakebtn=0 role-row-link=0 th-row=0 caption=0
scorecard.html button=0 input=0 fakebtn=0 role-row-link=0 th-row=9 caption=2
trace-attack.html button=7 input=0 fakebtn=0 role-row-link=0 th-row=0 caption=0
trace-failure.html button=7 input=0 fakebtn=0 role-row-link=0 th-row=0 caption=0
```

Approve and Reject carry their action in hidden text ("Approve credit 18.00 USD on KC-10482"); the reasons are radio inputs in a fieldset with a legend; the replay position is a range input; inbox rows are links in a list; trace events are an ordered list; the audit log rows have row headers; the three data tables have captions and row and column headers. A scratch script (`focus.mjs`) pressed Tab in the approval page until the Approve button had focus and recorded what Chromium reports:

```text
light {"name":"BUTTON Approve credit 18.00 USD on KC-10482","fv":true,"outline":"solid 2px rgb(42, 68, 173)"}
dark {"name":"BUTTON Approve credit 18.00 USD on KC-10482","fv":true,"outline":"solid 2px rgb(159, 178, 255)"}
```

Screenshots 22 and 23 are those two renders. The focus ring was added to the contrast table on the amber, blue and red tints (6.74:1 or more).

### S8, names

Four names were replaced, the review's two and the two of its Note: Lucía Varga by Liesel Varnham, Odile Ferrant by Odile Wrexford, Tobias Renwick by Tobias Merrifield, Corwin Haldane by Corwin Ashgrove. Each of the 14 names was searched as an exact phrase on the web:

- Liesel Varnham, Tobias Merrifield, Saoirse Pembury, Hana Westerby, Mateo Quillan, Odile Wrexford, Bao Ellery, Jun Akerlund: no page with the full name (Tobias Merrifield appears only in a generated list of first names on a background-check site).
- Ines Calloway, Ravi Thorne, Priya Lindqvist, Corwin Ashgrove: only fiction, templates or demo data.
- Noor Castellane: one staff name on an unverified dental practice site that reads like a template.
- Elif Marsh: only a music credit "Marsh, Elif" (two artists) and a profile where Marsh is the employer.

Rejected on the way: Marisol Quenby (a self-published author byline), Odile Brannagh and Odile Penhallow (common AI-generated placeholders), Corwin Tallisker (no hit either; Ashgrove was kept).

### S9, the brief and the pages agree

Every replay bar now shows "Recorded" with the date and time in UTC, the model, the seed and "Nothing here is happening now"; the live label reads "Live, model `<id>`, may differ from the recording"; both traces have a states band; the brief's layout, approval and controls paragraphs describe what the pages do.

### N1 and N2, reproducible and lighter screenshots

```text
$ node reencode.mjs <scratch>/raw-shots docs/design/screenshots write   # sharp 0.35.5 from the lock, PNG level 9, no adaptive filter
03-run-390-light.png 780x9286x4 1002597 -> 682471 pixels sha256 d2308ae2b2ac993d identical
...
23 files, 13886134 -> 9792535 bytes
$ node shoot.mjs <shell> fresh.json && node cmp.mjs <scratch>/fresh docs/design/screenshots
23 identical, 0 different
```

`reencode.mjs` decodes each PNG before and after to raw RGBA and refuses to write if the SHA-256 differs. The 21 screenshots of `f757895` were 12,522,255 bytes; the 23 of this round are 9,792,535. The review measured 5.53 MB for the old set with its own settings; the new pages are taller.

### N4, N7, N8, N9, N10

- N4: the licence texts are now the upstream files (section 2).
- N7: `docs/design/README.md` says "an illustrative 155 Neurons"; section 8 marks every number as invented; the pull request body links screenshots by commit.
- N8: three rules the plan lacks are listed in `docs/design.md`, "Proposed, not in the plan yet". Removed: the 24 h expiry, "a cap ends as Halted", "a third failure ends as Failed", the reason going back to the agent, "about 25 live runs would fit". The admin row now reads "everything a supervisor can, plus" on every page.
- N9: the illustrative caps rise to 32 steps and 16 model calls (model-driven) and 24 and 6 (code-driven); section 8 shows the longest branch fits.
- N10: the 320 px diff table no longer scrolls and the cap labels no longer touch; the Trace and Run tabs that pointed at another ticket are now inert labels.

## 12. Review round 2

The closing review of `8582be1` (pull request comment "pullrequestreview-6509845456") left two items, R1 and R2, and three Notes this round takes.

### R1, the audit log at 320 to 359 px, and the probe's new checks

`probe.mjs` gained two checks. **Covered**: for each text run it asks Chromium which element is on top at three points along the run (`document.elementFromPoint`, viewport set to the full page height) and fails if that element is neither the text's own element nor its ancestor or descendant. **Spill**: it fails if a text run passes the content box of its nearest block ancestor that draws a background or border. On `8582be1`, ten pages at the seven widths in each scheme, plus the audit log at 330 to 360 px:

```text
FAIL run 1024 light spill="@cf/zai-org/glm-4.7-flash" past div.replay-bar by 35 | ... past div.live-bar by 12
FAIL run 1100 light spill="@cf/zai-org/glm-4.7-flash" past div.replay-bar by 9
FAIL approval 1024 light spill="Countersign" past div.mini-action by 11
FAIL trace-failure 1024 light spill="@cf/zai-org/glm-4.7-flash" past div.live-bar by 12
FAIL trace-attack 1024 light spill="@cf/zai-org/glm-4.7-flash" past div.live-bar by 12
FAIL outbox 320 light covered="You, supervisor" under span.log-decision
(the same six in dark)
FAIL outbox 330 light covered="You, supervisor" under span.log-decision
FAIL outbox 330 dark covered="You, supervisor" under span.log-decision
```

The fix: below a 21 rem audit log (viewports under about 375 px) the row puts the time and the decision on the first line and "who" on its own line; a mini-card narrower than 17 rem stacks its two signature slots; the model ID in the states bands may wrap. After the fix:

```text
light: 70 ok, 0 renders with problems
dark: 70 ok, 0 renders with problems
outbox 330, 340, 350, 359, 360 in both schemes: 10 ok, 0 renders with problems
```

The audit log at 320 (light) and 340 (dark), the run view's states band at 1024 and the approval states band at 1024 were also read by eye.

### R2, the four proposed rules

`docs/design.md`, "Proposed, not in the plan yet", now lists four rules, says the pages show them as settled until entries 23 and 25 decide, and names the pages for each: nothing runs until every action is decided (`approval.html`, `run.html`, `run-code-driven.html`, `outbox.html`); reasons from a fixed list (`approval.html`); one approved and one rejected ends Done (`approval.html`); Run live off when one call's reservation no longer fits (`paused.html`). The pages were found with a text search for each rule's wording. "Time and order" now says the plan is silent on an approval while another action is open and points to the fourth rule. The pages are unchanged.

### Notes taken

- The states bands at 1024 and 1100 px: fixed with R1 above.
- The inbox card now says "19 steps · 2 approvals", the length of the recording the run view plays ("step 15 of 19").
- `docs/design.md` no longer says a crop of any part shows the tag: it says where the tags are and that a crop inside one long trace state can miss it.
- The brief still prints to 2 A4 pages with 2 cm margins (section 9 method).

### Screenshots

All 23 were rendered again into `<scratch>` and compared with the committed files: 21 identical, `01-inbox-390-light.png` and `02-inbox-1440-light.png` different (the step count). Those two were re-encoded losslessly with identical pixels (`reencode.mjs`) and copied in; the compare then gave 23 identical. The set is 9,792,533 bytes.

## Not verified

- Other browsers: only Chrome for Testing 159 (headless shell) rendered the mock-ups. Firefox and Safari were not tried.
- Screen readers: the mock-ups carry landmarks, labels, captions and table headers, and Tab reaches the controls, but no screen reader was run.
- Motion: the brief's durations and curves are tokens; static mock-ups cannot show them.
- Customer names against a curated list of public figures (only web searches, section 11), and a trademark search for "Kettle & Co." (plan section 10).
- That MCP clients accept the configuration snippet's key names; the page says they vary by client.
