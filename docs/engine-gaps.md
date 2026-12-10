# Engine gaps found while building Riposte

A record of the TermDOM bugs riposte ran into, with small reproductions,
the spec each one breaks and what it did to riposte. It started against
`@b9g/termdom` 0.1.9. Every gap marked fixed below, on whichever branch, has
since shipped in a TermDOM release.

| Gap | Status |
| --- | --- |
| 1. Scrolling flex or grid item keeps its content height | Fixed on TermDOM's `maintenance-3` branch |
| 2. `renderANSI` stops at the body's height | Fixed on `maintenance-3` |
| 3. Horizontal padding on inline boxes is ignored | Fixed on `maintenance-3` |
| 4. A document printed to a pipe comes out twice | Fixed on `maintenance-3` |
| 5. Scroll height ignores content that overflows a child | Fixed on `maintenance-3` |
| 6. An inline-block's shrink-to-fit width ignores the available width | Fixed on `maintenance-3` |
| 7. A nested auto table's cell grows past its table | Fixed on `cell-size` (a layout cache bug) |
| 8. `<center>` centers text inside tables | Fixed on `maintenance-3` |
| 9. A table row doesn't make room for its cells' bottom border | Fixed on `maintenance-3` |
| 10. Table cells default to `vertical-align: baseline`, not `middle` | Fixed on `maintenance-3`. First-line baselines line up across a row in 0.2.8 (`scratch/small.ts`) |
| 11. The UA stylesheet has no default margins or padding (`p`, `blockquote`, lists, headings) | Decided: none in any mode. Riposte adds HTML's defaults for message content |
| 12. `direction: rtl` doesn't reverse inline-blocks (MJML columns) | Fixed on `maintenance-5` |
| 13. `max-width` in % on an inline-block resolves against its own width | Fixed on `maintenance-5` |
| 14. `color: #000000` paints as the terminal's default foreground | Fixed on `maintenance-6` |
| 15. The caret lands inside a new line's `<br>` after Enter | Fixed on `maintenance-6` |
| 16. css-tree loads JSON with `createRequire`, so compiled binaries fail | Fixed on `maintenance-6` |
| 17. `overflow: auto` doesn't clip `position: relative` descendants | Fixed on `maintenance-6` |
| 18. `getBoundingClientRect` ignores `scrollLeft` when the scroller is a `<span>` flex item | Fixed on `maintenance-6` |
| 19. `scrollWidth` leaves out content that overflows an `overflow: hidden` box | Fixed on `maintenance-6` |
| 20. Table layout time roughly doubles with each level of nesting | Fixed on `maintenance-6` |
| 21. CrankEditable restores the last edit's span on any re-render, replacing the caret (crankeditable, not TermDOM) | Fixed in crankeditable 0.1.1 |
| 22. A newsletter's `<style>` blocks take 4–5× longer inside a shadow root | Fixed on `maintenance-6` |
| 23. MJML section wrappers collapse to their content (regression from `a4681da2`) | Fixed on `maintenance-6` |
| 24. Inline-block columns summing to exactly 100% wrap, because each width rounds up to whole cells | Fixed on `cell-size` (edges round to the grid) |
| 25. Content in an inline-block that holds blocks disappears once anything scrolls (every MJML email) | Fixed on `maintenance-7` |
| 26. `getBoundingClientRect` ignores `text-align` when placing an inline-block (paint is right) | Fixed on `maintenance-7` |
| 27. A `width: 100%` cell resolves against the table's container, not the table | Fixed on `maintenance-7` |
| 28. Table cells keep a one-cell inset with padding 0 and no border | Fixed on `maintenance-7` |
| 30. Spaces between inline-blocks take width even when `font-size` is 0 (MJML column rows wrap) | Fixed on `maintenance-7` |
| 31. Mouse selection selects nothing inside a shadow root (no email text can be selected) | Fixed on `maintenance-7` |
| 32. Clicking an empty line in a contenteditable places no caret | Fixed on `maintenance-7` |
| 33. Arrow keys move the caret out of a scroller's view without scrolling it | Fixed on `maintenance-7` |
| 34. The terminal cursor stays visible when the caret is outside its scroller after keyboard moves | Gone with 33; not reproducible alone |
| 35. Inline event handlers run in documents with no window (DOMParser results), so `<details open ontoggle>` executes while parsing | Fixed in 0.1.10 |
| 36. Rows that held an emoji whose width terminals disagree on leave leftovers through tmux when rewritten | Fixed on `emoji-row-erase` (row erased first); verified in Apple Terminal under tmux |
| 37. Translucent backgrounds paint opaque, so `<code>`'s UA tint `rgba(0,0,0,0.1)` turns solid black | Fixed on `translucent-backgrounds` |
| 38. A `<td>` with `display: block` lays out 0 wide (no anonymous cell), so a whole article disappears | Fixed on `maintenance-8` |
| 39. An outside list bullet has no space after it, and a small `padding-left` on the item rounds to zero, so text touches the bullet | Fixed on `maintenance-8` |
| 40. A `width: 100%` divider table in a newsletter's paywall comes out 196 of 602 px, centered (reduced repro only) | Fixed on `maintenance-8` (a regression from the anonymous-cell fix) |
| 41. An inline-block button's shrink-to-fit width is a cell narrower than its contents, so labels break mid-word ("LIK / E") | Fixed on `maintenance-8` (line fitting now rounds like drawing) |
| 42. A `white-space: nowrap` span stops its whole paragraph from wrapping (every Substack @mention) | Fixed on `maintenance-8` |
| 43. A cell background inside a `display: inline-block` table is painted over by its parent cell's background (white button text on white) | Fixed on `maintenance-8` (fractional padding put the table off the grid) |
| 44. With the caret at the top of an overflowing editor, the terminal cursor is drawn on row 0 (the title bar) | Fixed on `maintenance-8` (fullscreen caret ignored the document scroll) |
| 45. A `width: 100%` cell beside other cells takes the table's full width on top of them, so the row overflows (Substack's "7d") | Fixed on `maintenance-8` |
| 46. A table cell doesn't grow to fit a taller inline-block, so a button's background paints over the cell's bottom border | Fixed on `maintenance-8` (line heights are whole rows) |
| 47. `&zwnj;` (U+200C) is written to the terminal; Apple Terminal gives it a cell, so "M&zwnj;a&zwnj;r&zwnj;k" shows as "M a r k" | Fixed on `maintenance-8` (invisible characters are stripped from a cluster) |
| 48. Enhanced key reports (kitty CSI u, xterm modifyOtherKeys) are parsed but never requested, so Ctrl+Enter arrives as Enter even in terminals that could tell them apart | Fixed, checked on 0.2.8: TermDOM asks, turns the kitty protocol on for a terminal that answers (modifyOtherKeys under tmux and xterm), and reads Ctrl+Enter (`scratch/keys.ts`) |
| 49. A newsletter with 24 tables nested 8 deep takes about 2.5 s to lay out, twice a typical newsletter (`scratch/fixtures/slow-nested-newsletter.html`) | Fixed on `maintenance-8` (a box keeps its last four size answers) |
| 50. A one-line button with under a row of vertical padding gets its spare row above the text, so the label sits low (Substack's Like/Comment/Restack: 9px padding makes a 4-row box, and the top padding rounds to a row while the bottom rounds to none) | Fixed on `maintenance-8` (equal opposite paddings each round to whole cells) |
| 51. A removed element with a shadow root is never freed, so every email read stays in memory and scrolling slows until restart (`scratch/leak3.ts`) | Fixed on `maintenance-8` (the cascade and the document's observer let go of removed roots) |
| 52. A removed `<a href>` is never freed, in or out of a shadow root, so emails with many links still leak about 3 MB each (`scratch/leak4.ts`) | Fixed on `maintenance-8` (the cascade lets go of elements it gave pseudo-elements) |
| 53. Mounting and removing real emails still grows memory about 26 MB per pass over the fixtures, with no plateau in 12 passes (`scratch/leak2.ts scratch/fixtures`) | Fixed on `maintenance-8` (a shadow tree's shared style tables live on the tree). The smaller growth left after that came from the test's FakeTerminal keeping every write; cleared between emails, memory is flat |
| 54. A `display: table-cell` directly inside a `display: table` (no row) is 0×0 with everything in it, so Klaviyo emails (Bookshop.org) render blank | Fixed on `maintenance-11` (stray cells get an anonymous row); in riposte's preview by cherry-pick |
| 55. A scroll container that has been scrolled (by scrollBy, or by focus scrolling a link into view) is never freed after removal, so every long email scrolled through stays in memory (`scratch/leak8.ts`) | Fixed on `maintenance-11` (removed boxes leave the scrolled set and the scrollend wait) |
| 56. Typing one character runs 4 full layouts in a bare contenteditable (7 in the composer), so the cost per key grows with the editor: 4 ms at 100 lines, 45 ms at 20,000 (`scratch/edit-cost.ts`) | Fixed. Measured again on 0.2.6 and 0.2.8, key to frame: 3 ms at 100 lines, 4 ms at 2,000, 6 ms at 20,000, the same on both |
| 57. One `:has()` rule anywhere (even in an email that has been closed) makes typing in the composer 8–9× slower, so after reading a Substack newsletter replies stay slow until restart (`scratch/composer-replay.ts crank emailcss`) | Fixed on `maintenance-11` (:has() changes restyle only possible anchors, and removed roots turn it off) |
| 58. Adding one line element to an editable box re-lays out every line: 96 ms per key at 2,000 lines against 10 for typing, so Enter and the first key in a reply cost 130–340 ms (`scratch/edit-cost.ts 2000 newline`) | Fixed. Enter at 2,000 lines in a bare editable box takes 7–11 ms on 0.2.6 and 0.2.8. What is left is riposte's own: in the composer a key takes 7 ms at 100 lines and 21 ms at 2,000, and Enter 22 ms and 57 ms, the same on both versions (`scratch/composer-cost.ts`) |
| 59. The focus fix-up run on every frame (`dropUnfocusableFocus`) costs about 3 ms per keystroke in the composer | Withdrawn (0.7% on a later profile; Bun's profiler misattributed inlined work) |
| 60. The rows of a `<table style="display:block">` sit side by side instead of stacking (The Intercept's sections show as three columns) (`scratch/blocktable.ts`) | Fixed on `maintenance-11` (stray row groups get the anonymous table of §17.2.1 rule 3) |
| 61. Text line height is rounded from pixels against the cell height, so 20px text at line-height 1.5 is double-spaced at 15px cells and single at 16px. Proposed: rows = max(1, floor(line-height / font-size)) | Fixed on `maintenance-11` (rows = max(1, floor(line-height / font-size)), approved by the user) |
| 62. Opening a `<details>` below the caret in an editable box scrolls the box though the caret stays in view (the composer's Ctrl+O on short screens) (`scratch/details-scroll.ts`) | Fixed on `maintenance-11` (toggling a details never scrolls; the marker is now `summary::marker`) |
| 63. In an editable box, the arrow keys stop on a `<details>` around a non-editable `<summary>` and then skip the next line, so moving into the composer's folded quote with the arrows misbehaves (`scratch/summary-caret.ts`) | Fixed on `maintenance-11` (line moves consider only editable text) |
| 64. In an auto table, a column with a declared width (`<td width="96">` or `width: 96px`) gets less than that width when another column's text is long: 48px of 96 in a 540px table. Browsers keep the declared width as the column's minimum and shrink the auto column. A picture styled `width: auto; max-width: 100%` in such a column, as newsletters do, is squeezed to a sliver (`scratch/table-column-width.ts`, the same on 0.2.8 and on `main` at 462134b9) | Fixed on `main` as 71947daf, for 0.2.9 (96px kept, checked at 8×16 cells) |
| 65. A `box-sizing: border-box` table cell takes its padding off twice: a 96px cell with 16px left padding gives its content 64px, so the newsletter's 80px avatars are 64×80 (`scratchpad tableprobe3.ts`) | Open, reported |
| 66. An empty `width: 0; padding: 0` table cell is two cells (16px) wide at 8×16 cells, and the row overflows its table by that much; 0 with unit cells | Open, reported |
| 29. An `<img>` with no `src` paints nothing instead of its alt text | Fixed, checked on 0.2.8 (`<img alt="LOGO">` paints LOGO) |

Riposte's tests pass against `@b9g/termdom` 0.2.8, and no gap in this table
is open there. The `scratch` scripts named above are not in the
repository. On 0.1.9, the three pager scrolling tests fail because of gap 1.

## 1. A scrolling flex or grid item keeps its content height

```html
<div style="display: flex; flex-direction: column; height: 10px">
  <div style="flex: 1; overflow: auto">
    <div style="height: 100px"></div>
  </div>
</div>
```

**Browser:** the inner item is 10 tall and scrolls. **TermDOM:** it is 100
tall and does not scroll. The same thing happens with
`display: grid; grid-template-rows: 1fr`. Adding `min-height: 0` fixes it.

**Spec:** CSS Flexbox 1, §4.5 "Automatic Minimum Size of Flex Items": the
content-based minimum applies only to a flex item that is *not* a scroll
container. CSS Grid 2, §6.6 has the same rule for grid items.

**Where:** `getAutoMinimumMainSize` in `src/internal/layoutsolver.ts` does
not check `overflow`.

**Effect on Riposte:** the pager's message pane (`.scroller`, `flex: 1;
overflow: auto`) grows to the message's full height, so `j`, `k`, `G` and
the rest cannot scroll it. Three tests in `tests/pager.test.ts` are marked
`test.todo` until this is fixed.

## 2. `renderANSI` stops at the body's height

```html
<style>html, body { height: 100%; margin: 0 }</style>
<div>row 1</div> … <div>row 40</div>
```

**Browser:** all 40 rows are there; the content overflows the body and the
page scrolls to show it. **TermDOM:** a live document also scrolls to all
40 rows, but `renderANSI` returns only the first 24, the transport's row
count.

**Spec:** CSS Overflow 3, §2 "Scrollable Overflow": the viewport's scrollable
overflow area includes content that overflows the root and body boxes.

**Where:** `renderStatic` in `src/index.ts` sizes the output with
`documentPaintHeight()`, which seems to stop at the body box rather than the
scrollable overflow.

**Effect on Riposte:** `html, body { height: 100% }` is a common email reset
(Cerberus uses it), so rendering those messages to text cut them off after
24 lines.

## 3. Horizontal padding on inline boxes is ignored

```html
<p>[<span style="padding: 0 3px">x</span>]</p>
```

**Browser:** `[   x   ]`. **TermDOM:** `[x]`. With `display: inline-block`
the padding does appear. Horizontal margins and borders on inline boxes are
probably affected too.

**Spec:** CSS 2.1, §10.8 and §8.4, and CSS Box Model 3, §4: padding applies
to all elements except some table parts. On a non-replaced inline box,
left and right padding take space on the line.

**Where:** `src/internal/layout.ts:938` zeroes `margin` and `padding` for
every inline box.

**Effect on Riposte:** email buttons are often an `<a>` with
`padding: 12px 24px` and a background. Here they shrink to their text.

## 4. A document printed to a pipe comes out twice

```ts
const term = new TermDOM();
await term.attach();
term.document.body.innerHTML = /* <p>row 1</p> … <p>row 40</p> */;
// wait two animation frames
term.window.close();
```

`node flow.ts | grep -c row` counts 63, not 40. The first frame writes
rows 1–24 with cursor controls, and closing writes rows 1–40. In a terminal
the cursor moves hide the repeat; in a pipe the text is doubled.

**Expected:** piped output is the document once, with no cursor or mode
escapes, the same as `renderANSI`. `examples/markdown.ts` says a piped run
"just prints and exits".

**Where:** `transportFromProcess` sets `interactive` to
`proc.stdout.isTTY !== false`, but a piped `process.stdout` has `isTTY`
undefined, so a pipe counts as interactive. Even with `isTTY: false`,
attach, one frame and `dispose()` write the document twice.

**Effect on Riposte:** none now. Riposte no longer prints documents to a
pipe.

## 5. Scroll height ignores content that overflows a child

```html
<div style="height: 10px; overflow: auto">
  <div style="height: 5px"><div style="height: 50px"></div></div>
</div>
```

**Browser:** `scrollHeight` is 50 and the box scrolls. **TermDOM:** 10, and
it doesn't scroll. With `height: 100%` on the middle box, the result is the same.

**Spec:** CSS Overflow 3, §2.2 "Scrollable Overflow": a box's scrollable
overflow includes the scrollable overflow of the boxes inside it that are
not scroll containers themselves.

**Where:** `Layout.getScrollExtent` in `src/internal/layout.ts` counts
only each direct child's border box.

**Effect on Riposte:** mail with `html, body { height: 100% }`, like the
Postmark receipt, can't be scrolled in the message pane.

## Checked and not a gap

- Revise's `<content-area>` works on TermDOM: typing, Enter, Backspace,
  `setSelectionRange` and a controlled re-render all behave as in a
  browser. `selectionchange` is queued on a timer, as browsers do, so a
  test has to let timers run before reading Revise's cached selection.
- `DOMParser` documents do not run scripts.
- CSSOM `selectorText` can be set, which the shadow-root path relies on.

## 6. An inline-block's shrink-to-fit width ignores the available width

```html
<div style="width: 60ch">
  <div style="display: inline-block">This purchase will appear on your
  credit card statement for your card ending in four and so on.</div>
</div>
```

**Browser:** the inline-block is 60 wide and its text wraps. **TermDOM:**
95 wide, the text's length on one line.

**Spec:** CSS 2.1, §10.3.9 and §10.3.5: shrink-to-fit width is
min(max(preferred minimum width, available width), preferred width).

## 7. A nested auto table's cell grows past its table

```html
<table><tr><td><table><tr><td>
  <div><p>This purchase will appear on your credit card statement for
  your card ending in four and so on.</p>
  <table width="100%"><tr><td></td></tr></table></div>
</td></tr></table></td></tr></table>
```

**Browser:** every cell fits a 60-column viewport. **TermDOM:** the outer
table is 60 wide but the inner cell is 95. With one level of table, or
with the `<p>` directly in the cell, it fits.

**Spec:** CSS 2.1, §17.5.2.2, and CSS Tables 3, §3.9: a percent-width
table inside a cell adds only its min-content width to the cell's
max-content width.

**Effect on Riposte:** the Postmark templates nest tables this way, so
they come out 136 to 211 columns wide in a 100-column pane.

## 8. `<center>` centers text inside tables

```html
<center><table width="300"><tr><td>text</td></tr></table></center>
```

**Browser:** Chrome computes `-webkit-center` on `center`, `start` on the
table and the cell, so the text is left-aligned. Firefox does the same
with `-moz-center`. **TermDOM:** `center` everywhere, so the text is
centered.

**Spec:** HTML Rendering, §15.3.3: `center` aligns its descendants to the
center, which browsers implement as `-webkit-center`/`-moz-center`, a value
tables reset.

**Effect on Riposte:** Cerberus wraps the whole message in `<center>`, so
its paragraphs and lists are centered.

## 14. Pure black paints as the terminal's default color

The cell grid stores colors as packed RGB, and uses 0 to mean "no color,
use the terminal's default". Black is also 0.

```js
term.renderANSI('<div style="background-color:#ffffff;color:#000000">x</div>')
// "\e[48;2;255;255;255mx ..." with no foreground color
```

`#010101` paints as `\e[38;2;1;1;1m`. In a browser, `color: #000000` is
black no matter what the default text color is (CSS Color 4 §4). On a dark
terminal, mail that draws a white card with black text shows light gray on
white.

## 17. A scroller doesn't clip relatively positioned children

```html
<div>HEADER</div>
<div id=s style="height:3lh;overflow:auto">
  <div>one</div><div>two</div><div style="position:relative">three</div>
  <div>four</div><div>five</div><div>six</div>
</div>
```

With `s.scrollTop` at three lines, the first line reads `threeR`, where
it should read `HEADER`. A static `three` is clipped. CSS Overflow 3 §3: a
scroller clips every descendant whose containing block is inside it. Google's
job-alert emails put each card in a `position: relative` table, so the cards
draw over the message headers while scrolling.

## 20. Nested tables take exponential time

```js
let html = "x";
for (let i = 0; i < depth; i++) html = `<table><tr><td>${html}</td></tr></table>`;
term.renderANSI(html);
```

Depth 14 takes 1.6 s, depth 17 takes 9.5 s. A spam email nested 63 tables
deep never finishes, and the loop is synchronous, so the process ignores
SIGTERM. Browsers compute each table's content widths once per layout.

## Design questions, not bugs

These are deliberate TermDOM choices that differ from a browser. They
matter a lot for HTML email, and the decision belongs to TermDOM and its
owner.

- **Pixels are cells.** `1px` is one cell, so `padding: 10px` is ten
  blank rows and `width="600"` is 600 columns. Email uses px for almost
  every size. The proposal sent to TermDOM (#118) is to convert px using
  the cell size the terminal reports, keep borders one cell wide, and
  compare media queries in px. **Decided:** the whole document uses real
  pixels (`cellSize: "auto"`), and riposte's interface is written in `ch`
  and `lh`. Later, messages may move to a nested document of their own.
- **Table cells are ruled by default.** TermDOM's UA sheet gives every
  `td` a 1px solid border. In a browser, cells have no border unless the
  table has a `border` attribute other than 0 (HTML §15.3.10). Email
  lays out with nested `border="0"` tables, so every message renders as
  boxes inside boxes. **Decided:** TermDOM keeps its default, and riposte
  removes cell borders for borderless tables in the stylesheet it puts in
  front of every message (`MESSAGE_BASE_STYLE`).

Presentational hints (`bgcolor`, `cellpadding`, `<center>` and the rest)
are implemented on `maintenance-3`, and riposte's tests pass against it.
