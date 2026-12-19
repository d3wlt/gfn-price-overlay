# Exiled Exchange 2 price check window: UI spec

Source: Exiled Exchange 2 (EE2), MIT license, commit a025aeb. Read on 2026-12-19.

Scope: the layout and the interactions of the price check window. How the trade queries are built is in a separate note.

Paths are relative to `renderer/src/web/` unless they start with `main/`, `renderer/` or `public/`. A file name alone (for example `FilterModifier.vue:55`) means the file named in the same section. Line numbers are for commit a025aeb.

EE2 uses Vue 3 and Tailwind. The root font size is 16px (`Config.ts:212`, applied at `Config.ts:27`). So 1rem is 16px, and every px value below assumes that root.

## 0. Theme

Fonts:

- Body text is FontinSmallCaps (the game font) at 14px. The app root has the classes `font-poe-sc text-sm` (`App.vue:2`).
- Rolled numbers in mod text use Exo2 semibold in white (`ui/ItemModifierText.vue:1-42`).
- Listing ages use the system sans font at 12px (`price-check/trade/TradeItem.vue:51-78`).

Colors (Tailwind gray scale, from `renderer/tailwind.config.js`):

| Name | Hex | Used for |
|---|---|---|
| gray-900 | #1a202c | title bar, filter buttons, inputs, name bar |
| gray-800 | #2d3748 | window body, sticky table headers |
| gray-700 | #4a5568 | `.btn` background, row borders, hover background |
| gray-600 | #718096 | quiet text, icons |
| gray-500 | #a0aec0 | labels, active filter border |
| gray-400 | #cbd5e0 | `.btn` text, "× N" pill |
| gray-200 | #edf2f7 | main text |
| (custom) | #353f52 | odd table rows (`App.vue:19-21`) |

Accents: red-500 #f56565 (corrupted, close button hover), yellow-500 #ecc94b (tier 1), green-500 #48bb78 (price up), red-600 #e53e3e (price down), blue-600 #3182ce (crafted tag, slider popup), pink-400 #f687b3 (seller online), orange-500 #ed8936 (seller afk, filter warning). Divine prices are drawn in #e4c29a (`ui/ItemQuickPrice.vue:150-154`).

Shared classes in `App.vue`:

- `.btn` (59-65): gray-700 background, 8px by 4px padding, gray-400 text, line-height 1, rounded corners.
- `.table-stripped` (19-21): odd rows #353f52.
- Scroll bars are 14px wide (42-52).
- Number inputs have no spin buttons (54-57).

Icons come from Font Awesome. Popovers use tippy.js with the "light" theme. The price trend uses an ApexCharts sparkline.

## 1. Window structure

### Placement

- The overlay covers the whole screen (`price-check/PriceCheckWindow.vue:1-9`).
- A spacer has the width of the game's stash or inventory panel (`PriceCheckWindow.vue:10-14`). That width is the window height × 986 / 1600 (`overlay/OverlayWindow.vue:327-331`). At 1440p the spacer is about 887px.
- The price window sits next to the spacer. If you checked an item in the stash (left half), the window is on the right of the stash panel. If you checked it in the inventory (right half), the order reverses (`flex-row-reverse`).
- The window is 460px wide (`28.75rem`) and has the full screen height (`PriceCheckWindow.vue:15-19`).
- A 5rem (80px) translucent white circle marks the point where you pressed the key (`price-check/CheckPositionCircle.vue`, used at `PriceCheckWindow.vue:58-62`).
- Related items and the rate-limit tab are outside the 460px window (`PriceCheckWindow.vue:110-126`).

### Sketch (rare item, before you press Search)

```
+--------------------------------------------------+  460px
| [⇄ 135]        Standard league            [x]    |  title bar, 24px, gray-900
+--------------------------------------------------+
| +----------------------------------------------+ |  body gray-800, padding 16px
| | (Sapphire Ring)                  Not Corrupted| |  name bar, gray-900
| +----------------------------------------------+ |
|  [icon] ~ 3 ~ 5 × (div)   ^ 12 %  /\/\_ Last 7d  |  price trend (only if poe.ninja knows it)
|                                                  |
| [Item Level: 82] [Quality: 20] [ 4 of 6, stats v ] [#]
|                                                  |
| [ Pseudo ][ Base item ]                          |  preset tabs, "Pseudo" active
| [x] +50% total Elemental Resistance  [ 45][max]  |  mod row
|     pseudo x 2                                   |    second line: tag pill
| [x] +45 to maximum Life              [ 41][max]  |
|     explicit  Tier 1                             |    tag + tier pill
| [ ] +18 to Strength                  [min][max]  |
|     explicit                                     |    tier 4: no pill, row off
| [^ Collapse]   (o) Hidden          (o) Mods      |  bottom row of the filter block
|                                                  |
|   [ Search ]                        [Trade ↗]    |  shown until you search
|                                                  |
|                                                  |
| [wiki] [poedb] [filter] [CoE]                    |  links at the bottom (mt-auto)
+--------------------------------------------------+
```

### Sketch (after the search)

```
| Matched: 1,284   [⟲ Online]               [Trade ↗] |
| Price                 iLvl  Listed                   |  sticky header
| 3 divine          ×4   82   • 5 min. ago             |  striped rows
| 140 exalted (0.7 div)   81  • 12 min. ago            |
| 3.5 divine    ?         84  • 1 hr. ago              |
| ... 20 rows in total, empty rows padded              |
```

### Blocks from top to bottom

1. Title bar (`ui/AppTitlebar.vue`, used at `PriceCheckWindow.vue:20-55`):
   - 24px high, gray-900 background, gray-600 text.
   - The left slot is a button with `fa-exchange-alt` and the divine price in exalted orbs. Its popover lists "0.1 div ⇒ N ex" for 0.1 to 0.9.
   - While data loads, a spinning `fa-dna` icon shows.
   - The title is the league name. Clicking it opens league configuration.
   - The close button (`fa-window-close`) turns red-500 on hover.
2. Body: gray-800 background (`PriceCheckWindow.vue:56`). The checked item area has 16px padding and is a flex column (`price-check/CheckedItem.vue:2`).
3. Background notices (`price-check/BackgroundInfo.vue`): "Loading leagues…" with `fa-info-circle`, an update notice, or a league error box with Retry and Browser buttons.
4. Parse error (`PriceCheckWindow.vue:63-82`): a red error box with a reload button, then the raw item text in a gray-900 `pre` block.
5. Name bar (`price-check/filters/FilterName.vue`):
   - gray-900 background, rounded, 8px margin below, line-height 20px, space-between (100-107).
   - Left: a rounded, bordered button with the item name (3-12). The border is gray-500 when the search uses the exact name and gray-900 when it is relaxed. Clicking switches between the name and the base type or "Category: X" (47-80).
   - Right: a corrupted toggle (13-21). It shows "Not Corrupted" in gray-600, "Corrupted" in red-500, or "Twice Corrupted".
6. Price trend (`price-check/trends/PriceTrend.vue`, details in section 4).
7. Filter block (`price-check/filters/FiltersBlock.vue`, details in section 1.1 and section 2).
8. Results (`price-check/trade/TradeListing.vue` or `TradeBulk.vue`, section 3). Before a search, a Search button and a Trade link take this place (`CheckedItem.vue:29-38`).
9. Stack value (`price-check/stack-value/StackValue.vue`, `CheckedItem.vue:39`): a dashed gray-600 box, "You have × N → price | Stack × N → price".
10. Support links (`CheckedItem.vue:40-58`): a dashed box that shows every 13 checks.
11. Item links (`item-check/ItemCheckLinks.vue`, `CheckedItem.vue:61-66`): wiki, poedb, filter, CoE buttons pushed to the bottom with `mt-auto`.

There is no footer. There is no timing line and no key hint line.

### 1.1 Filter buttons

The first row of the filter block is `flex flex-wrap items-center gap-2 pb-3` (8px gap, 12px below) (`FiltersBlock.vue:4`).

Numeric filter buttons (`price-check/filters/FilterBtnNumeric.vue`):

- Wrapper: rounded, gray-900 background, transparent border, line-height 20px (128-137). The border turns gray-500 when the filter is on.
- A name button such as "Item Level: ", "Quality: ", "Stock: " or "Level: " toggles the filter (3-5).
- An inline input follows. Its width is `1.2 + max(length, 2)` ch. It gets a gray-700 background and gray-500 top and bottom borders on hover or focus (6-30, 139-158).
- Some filters have a "–" and a max input with the placeholder "…".
- The order in the row: sockets, linked, map tier, ascendancy, area level, heist, sentinel, item level (`FiltersBlock.vue:62-66`), required level, stack size, white sockets, augment sockets, gem level, quality (`FiltersBlock.vue:92-96`).

Logical filter buttons (`price-check/filters/FilterBtnLogical.vue`):

- rounded, gray-900, 4px left and 8px right padding, gray-500 border when on (46-57).
- An optional 20px image, then the text, then an optional chevron (2-16).
- Used for rarity (Magic, Normal), influences, unidentified, veiled, foil, mirrored, sanctified, ultimatum.

Last in the row:

- The stats toggle (`FiltersBlock.vue:153-163`) shows "{n} of {total}, stats" or "Stats ignored" with a chevron. Clicking it collapses or expands the mod list.
- A 32px square item editor button with a gray-500 border (`FiltersBlock.vue:165-190`). It opens a popover for augments and catalysts (`price-check/item-editor/ItemEditorV2.vue`).

## 2. One mod row

Main file: `price-check/filters/FilterModifier.vue`.

Row container: `.filter` has 8px top and bottom padding, a gray-700 bottom border, flex, position relative (402-407). Mod text is left-aligned.

### First line

1. Checkbox (10-21):
   - The checkbox and the mod text form one button.
   - The icon column is 20px wide. Off: `far fa-square` in gray-500. On: `fas fa-check-square`.
2. Mod text (22-34):
   - Line-height 16px, cut to one line with an ellipsis.
   - On hover, a `.search-text-full` layer shows the full wrapped text on a gray-700 background (583-598).
   - The text is the stat template split on `#`. Each value is Exo2 semibold white. The rest is gray-200 (`ui/ItemModifierText.vue:1-42`).
3. Right side (36-84):
   - An optional augment icon.
   - A "Q 20%" label for armour, evasion, energy shield and DPS when the item can take quality (51-53, 216-228). Style: gray-500 text, gray-700 border, rounded, 8px horizontal padding (437-443).
   - Two inputs, min and max (55-82). Both are `type=number` with placeholders "min" and "max". The step is 0.01 for decimal stats, else 1.

Input style (`.rollInput`, 409-435):

- 48px wide (`w-12`), gray-900 background, gray-300 text, centered, 4px horizontal padding.
- The min input has rounded left corners and the max input has rounded right corners. A 1px gap joins them.
- The placeholder is gray-700 at 13px.
- Focus gives a gray-500 border and hides the mouse cursor.

### Input behavior

- Focus (254-269): if the input is empty, EE2 fills in the default value and selects it. If it has a value, EE2 selects all of it. Focus always turns the row on.
- Right mouse button down (271-281): clears the input and focuses it. The context menu is suppressed.
- Mouse wheel: the input has `@mousewheel.stop` (67, 81). This only stops the event from bubbling. EE2 has no wheel handler anywhere in the price check code (the other `@mousewheel.stop` is in `FilterBtnNumeric.vue:14,26`). So any wheel change comes from the browser's default for a focused number input.
- UNVERIFIED: that Electron changes a focused number input by one step per wheel notch. Basis: general Chromium behavior, not read from EE2 source.
- Typing: a normal number input. Enter submits the form, which runs the search.
- Checkbox click (283-289): a mouse click toggles the row. Enter on the focused button (`e.detail === 0`) submits the search instead.

### Default values

- When the window opens, EE2 fills only one side (`price-check/filters/create-stat-filters.ts:631-648`, called at 381 and 595):
  - For a stat where higher is better, the min box gets a value. The max box shows its placeholder.
  - For a stat where lower is better, the max box gets a value.
  - For a stat that cannot be compared, both boxes get a value.
- The default is the rolled value minus 10% for non-unique items (`searchStatRange = 10`, `create-stat-filters.ts:559-564`). For uniques it is a percentage of the roll range (543-558). The default stays inside the roll bounds.
- Which rows start on (`create-stat-filters.ts:166-180`):
  - Explicit mods start on only if their tier is 1 or 2.
  - Desecrated and crafted mods start off.
  - Other mods (implicit, fractured, rune and so on) start on.

### Second line

1. A 20px column. If the mod is hidden, it holds `fa-eye-slash` (12px, gray-600). Its popover explains the reason, max width 296px (86-110). The icon rings when the hidden row is on.
2. Tag pill (111-116): 12px text, 4px padding, rounded, line-height 1. The text is the tag name ("explicit", "implicit", "pseudo", "fractured", "crafted", "Augment", "Desecrated"). It gets " x N" when the value comes from several mods. EE2 hides the tag for property stats, and for explicit and pseudo tags on uniques (195-207).
3. Tier pills (`price-check/filters/FilterModifierTiers.vue`, used at 117):
   - "Tier 1": yellow-500 background, black text.
   - "Tier 2": yellow-500 border and yellow-500 text.
   - "Tier 3" and higher: gray-700 background, black text. These show only if `alwaysShowTier` is on (default off).
   - For other tags, a "not tier 1" marker shows when the tier is 2 or higher.
   - Maps and tablets show no tier (35-70, styles 78-97).
4. Roll slider (`ui/StatRollSlider.vue`, used at 129-137): 200px wide, 20px high, gray-700 bar, bounds at both ends, a gray-400 fill, a tick at the rolled value. Dragging shows a blue-600 value popup (136-216). It appears only when the stat has roll bounds, which in practice means uniques with variable rolls (`create-stat-filters.ts:572-577`). Dragging works only when one side (min or max) is in use (122-128).
5. A spacer the width of the two inputs (`calc(2*3rem+1px)`, 138).

There is no roll percentage text anywhere in EE2.

Tag colors (465-579):

| Tag | Style |
|---|---|
| fractured | yellow-400 background, black text |
| crafted, rune | blue-600 background, blue-100 text |
| corrupted | red-700 background, red-100 text |
| enchant | purple-600 background |
| desecrated | green-900 background |
| pseudo | gray-700 background, black text |
| implicit, explicit, skill | gray-600 text, no background |
| not | black background, orange-400 text |

### Hidden mods

- Some stats are hidden by default, for example unique mods whose roll never changes (`create-stat-filters.ts:622-628`).
- The "Hidden" toggle in the bottom row (`FiltersBlock.vue:264-283`) shows only when the item has hidden stats. For maps and waystones its label is "Explicit".
- Turning it on replaces the list with only the hidden stats. It does not add them to the visible ones (`FiltersBlock.vue:425-431`).
- A new item resets the toggle to off (`FiltersBlock.vue:354-360`).

### Source info (where a pseudo total comes from)

- The "Mods" toggle sits at the right end of the bottom row (`FiltersBlock.vue:264-283`).
- When it is on, hovering over a row opens a dropdown below that row (`FilterModifier.vue:3-7`, 368-381). Style: gray-800 to gray-900 gradient, 4px gray-500 bottom border, z-index 10 (445-463).
- The content comes from `price-check/filters/SourceInfo.vue`:
  - Each source mod has a gray-500 italic line such as `Explicit "Name" (Tier: N) (Rank: N)` (1-17, 37-51).
  - Each stat line shows its value in a 48px rounded box at the right (97-104).
  - Stat lines that do not count toward the total are struck through.

### Rest of the filter block

- Preset tabs (`FiltersBlock.vue:198-212`) show only if there is more than one preset, for example "Pseudo" and "Base item" (`price-check/filters/create-presets.ts:75-110`). Style: gray-700 border, gray-800 background, min width 48px. The active tab has a gray-900 to gray-800 gradient (497-514).
- Empty state: "No relevant stats were found".
- Unknown mods follow the list as orange rows, "Not recognized modifier" (`price-check/filters/UnknownModifier.vue`).
- Bottom row (`FiltersBlock.vue:264-283`): a "Collapse" button (160px, `fa-chevron-up`, rounded bottom corners), the "Hidden" toggle, and the "Mods" toggle at the right. Toggles use `fa-toggle-on` (gray-300) or `fa-toggle-off` (gray-600) with a label (`ui/UiToggle.vue`).

## 3. Results

### Search button or automatic search

- EE2 searches at once only for these items (`CheckedItem.vue:183-198`):
  - uniques, heist blueprints, sanctum relics, charms
  - categories that the trade site does not know
  - unidentified or veiled items
- For all other items (rares, magic items) EE2 waits until you press Search.
- The Search button is a `.btn` with min width 80px, inside a 160px area (`CheckedItem.vue:29-38`). A "Trade" link button sits at the right of the same row.
- Moving the mouse from the filter block onto the Search area starts the search. You do not have to click (`CheckedItem.vue:276-288`).
- If you change a filter or a stat after a search, the results go away and the Search button comes back (`CheckedItem.vue:235-249`).
- If you change the online filter, league or currency, EE2 searches again at once (`CheckedItem.vue:251-266`).

### Header row

`TradeListing.vue:3-12`, `mb-2 flex pl-2`:

1. "Matched: " in gray-500, then the total. A "+" follows the total when the count is not exact. While the search runs, "..." shows in gray-600.
2. The online filter button (`price-check/trade/OnlineFilter.vue:2-34`):
   - rounded, 8px horizontal padding, `fa-history` icon.
   - Text: "Instant", "Online" or "Offline". ", league" is added when the league is not the default.
   - The text is gray-500. It turns orange-500 when the "listed within" filter is 1 day, 3 days or 1 week, or when any currency filter is set (the code compares with `chaos_divine`, which none of the radio buttons uses) (class at line 10, rule in `showWarning` at 68-74).
   - Clicking opens a popover with two columns of radio buttons (`price-check/trade/OnlineFilterCore.vue:1-102`):
     - Left: Instant or Online, Instant, Online, Offline & Online. Below that, Listed: Any Time, 1 Day, 3 Days, 1 Week, 2 Weeks, 1 Month, 2 Months.
     - Right: the leagues. Below that, Any Currency, Exalted Orbs, Chaos Orb, Divine Orb, Ex/Div Orbs.
3. A flexible spacer.
4. The Trade button (`price-check/trade/TradeLinks.vue:17-23`): `rounded bg-gray-700 px-2 text-gray-400`, the word "Trade" and a 12px `fa-external-link-alt` icon. It opens `https://{endpoint}/trade2/search/poe2/{league}?q={json}` in the browser (`CheckedItem.vue:357-359`).

### Listing table

- `table-stripped w-full` inside a scrolling column. Headers are sticky with a gray-800 background and a gray-700 bottom border (`TradeListing.vue:14-70`, 307-317).
- Columns, in order:
  - Price (always)
  - Stock (stackable items)
  - iLvl (when the item level filter is on)
  - Level and Gem Sockets (gems)
  - Quality (when the quality filter is on, or gems)
  - Listed (takes the remaining width, 16px left padding)
  - Seller (only if `showSeller` is on, default off)
- Exactly 20 rows (`SHOW_RESULTS`, `TradeListing.vue:156`). If there are fewer listings, EE2 pads the table with invisible "***" rows, so the height never changes (233-244).
- On a new item, the table stays blank for 900ms (`price-check/trade/artificial-slowdown.ts`, used at `TradeListing.vue:154`, 185-191).

### One listing row

`price-check/trade/TradeItem.vue`:

- Price (8-28): plain text "{amount} {currency}". There is no currency icon. If the currency is not divine and a converted price exists, " ({n} {short name})" follows.
- After the price, one of these:
  - A "× N" pill (rounded, gray-400 background, gray-800 text) when the same seller has more than 2 listings in this group.
  - A `fa-question` icon when the listing has no price note.
- Stock, iLvl (right-aligned), gem level, gem sockets, quality in blue-400 (29-50).
- Listed (51-78): a 6px status dot, then the age in 12px sans. The age is luxon `toRelative` with the short style, for example "5 min. ago" or "2 days ago" (`price-check/trade/pathofexile-trade.ts:1430-1433`). Dot colors (319-347): online pink-400, offline red-600, afk orange-500, instant buyout no dot.
- Badges in the Listed cell: "You" (gray-400), "in demand" (yellow-500), "Gone" (red-500 border).
- Hover tooltip (100-103, 158-217): the full item tooltip opens to the left. With the default configuration it shows only while you hold Shift.

### Grouping

- EE2 asks the trade API to collapse listings (`collapse: "true"`, `price-check/trade/pathofexile-trade.ts:610-616`).
- It then merges rows by seller account (`price-check/trade/trade-api.ts:23-49`). Two listings merge if they have the same account and the same price, or the same account within the last 2 groups. For stackable items it adds the stack sizes instead of counting.
- It fetches IDs 0 to 10 and 10 to 20 in parallel. Then it fetches 10 more at a time until there are at least 7 single listings and at least 10 groups, up to 100 (`price-check/trade/trade-api.ts:74-125`).

### Price summary

- EE2 has no summary of the listings. There is no median, no range and no confidence line.
- The only summary numbers are "Matched: N" and the poe.ninja price in the trend line (section 4).
- If more than 15 groups exist and fewer than 5 are in common currency, a box shows "Mostly non-standard currency: " with a "Filter by Exalt/Divine" button (`TradeListing.vue:72-88`, 274-296). Style: 8px padding, 2px gray-600 border, rounded.

### Loading, errors, rate limits

- Loading: the "Matched" count shows "..." and the title bar shows a spinning `fa-dna`.
- Error box (`TradeListing.vue:111-121`, style in `ui/UiErrorBox.vue`):
  - red-400 border, rounded, 16px by 8px padding, red-400 title.
  - Title: "Trade site request failed". Body: "Error: {message}". For "Query is too complex", a hint follows.
  - Retry and Browser buttons at the right, min width 64px.
- Rate limits (`price-check/trade/RateLimiterState.vue`):
  - A "Rate limiting" tab sits at the bottom of the screen, outside the price window (1-8, 97-115). Style: gray-900 background, gray-600 text, rounded top corners.
  - When EE2 must wait, the tab turns red-700 with red-200 text and shakes.
  - Clicking the tab shows each policy rule as "active / max over N s (queue: n)" (9-28).
  - Short waits queue without a message. If the wait is 1.5 seconds or more, the request fails with "Retry after N seconds" (`price-check/trade/common.ts:168`) and the error box shows it.

## 4. Other item types

### Uniques

- Search starts at once.
- The name bar shows the unique name. You can relax it to the base type.
- Rows whose roll never changes are hidden (the eye icon).
- Rows with variable rolls get the roll slider.
- Default min and max use a percentage of the roll range, not ±10% of the value.
- No tag pills for explicit mods.
- For an unidentified unique, EE2 shows a 2-column grid of possible uniques to pick from (`price-check/unidentified-resolver/UnidentifiedResolver.vue`).

### Currency and other bulk items

`price-check/trade/TradeBulk.vue`:

- The bulk exchange API is used. The online filter is forced to "online" (`CheckedItem.vue:206-208`).
- Header (4-51): "Matched:", then three currency buttons (exalted, chaos, divine icons at 28px, grayscale). Each shows its listing count. The selected one has the `.btn` background. EE2 picks the currency with more listings (226-247). The online filter and Trade button follow.
- Columns (52-146):
  - Price: exchange per item, 4 decimals
  - "exalt / bulk": amount per item amount
  - Stock
  - Fulfill: a warning icon if the stock is lower than the amount
  - Listed
  - Seller
- 8 rows (217-224). Same 900ms blank start and same error box (149-156).
- The online filter popover has 3 choices: Online in League, Online, Offline & Online.

### poe.ninja price and trend

`price-check/trends/PriceTrend.vue`, placed under the name bar (`CheckedItem.vue:6`):

- Container: flex, 16px below, min height 48px (2).
- Loading: "Getting price from poe.ninja …" with a spinning dna icon, shown for at least 800ms (3-11, 157).
- Volume column (13-40): trade volume per hour, for currency and items. Click opens poe.ninja.
- Quick price (`ui/ItemQuickPrice.vue`, used at 41-51):
  - 16px text.
  - The item image (32px), a gray-600 arrow, then the value.
  - The value is "a ~ b" for a range, "~ " for an estimate, then "×" and a 32px currency icon.
  - Under 10 the value has 1 decimal. Small values show as fractions like "1 / 8". Large values use k and m (`background/Prices.ts:524-551`).
- Trend (52-111):
  - `fa-angle-double-up` in green-500, a down icon in red-600, or "±" when flat.
  - "N %", and "Last 7 days" below in 12px gray-500.
  - A 48 × 32px area sparkline (stroke #a0aec0, fill #4a5568).
  - Click opens poe.ninja.
- "Highest volume:" with a currency icon (112-120).
- No poe.ninja data: a "?" with the currency name (124-135). Rares usually have no poe.ninja data, so this line is often empty for them.

## 5. Keyboard and mouse

Global keys (defaults, `PriceCheckWindow.vue:175-211`):

- Ctrl+D: open the window at the cursor (`hotkey: "D"` with `hotkeyHold: "Ctrl"`, `PriceCheckWindow.vue:193-195`).
- Hold Ctrl after the check: the window stays open while you move the mouse.
- Ctrl+Alt+D: open a locked window.
- Shift+Space toggles focus between the overlay and the game (`main/src/windowing/OverlayWindow.ts:15`, case at 162).
- Escape or Ctrl+W returns focus to the game (`main/src/windowing/OverlayWindow.ts:155-160`).

Mouse and closing (`main/src/windowing/WidgetAreaTracker.ts:71-94`):

- If you move the mouse more than 40px (2.5rem, `PriceCheckWindow.vue:266-291`) from the check point without holding Ctrl, the window closes.
- If you move the mouse into the window or click it, the overlay takes focus.
- If the mouse leaves the window area, focus returns to the game.

Inside the window:

- Click a mod row: turn the row on or off.
- Focus a min or max input: the default fills in, the text is selected, the row turns on.
- Right-click an input: clear it.
- Enter in an input or on a row: search.
- Move the mouse onto the Search area: search.
- Hold Shift over a listing: show the full item tooltip.
- Hover a mod row with "Mods" on: show the source mods.
- Click the name: switch between exact and relaxed search.
- Click the corrupted label: cycle the corrupted filter.

## 6. Mapping to our extension

Our panel: `extension/content.js` draws one popover in plain DOM (`renderResult`, `editBlock`, `editRow`). It sits at top 12px, left 12px, 392px wide, with a gold serif theme (`ensurePanel`, lines 90-121). F9 checks, Shift+F9 hides, Alt or Option+F9 opens the edit view (`extension/keys.js:3-5`). The edit view opens after each check by default (`editAfterCheck`).

Labels:

- have: we already do this.
- easy: we have the data. It is DOM and CSS work.
- data: needs data we do not have. Item text comes from a Gemini screenshot read, so tiers exist only if the tooltip shows them.
- skip: not worth it in a GeForce NOW overlay.

Ordered by visible impact:

| # | EE2 element | Ours today | Label |
|---|---|---|---|
| 1 | Gray Tailwind theme, game font, left-aligned rows | Gold serif theme, centered mods | easy |
| 2 | 460px column, full screen height | 392px popover, height fits content | easy (width, height). Docking next to the stash panel: skip, because we cannot see where the game panel is |
| 3 | Mod rows: checkbox icon, roll value white and semibold, two inputs (min and max) side by side | 12px checkbox, one input with a "min" or "max" label | easy (we know the kind from `extension/lib/item.js:121-124`) |
| 4 | Min pre-filled at value - 10%, max empty | One bound pre-filled at value - 15% (or + 15% for lower-is-better stats), placeholder "any" when cleared (`extension/lib/item.js:109-124`) | have. Only the percentage differs |
| 5 | Focus selects and turns the row on, right-click clears | Click toggles row, wheel nudges ±1 or ±0.1 | easy. Keep our wheel nudge, because EE2 has none |
| 6 | 20-row striped table, fixed height, sticky header | 10 rows (`extension/background.js:7`) | easy |
| 7 | "× N" same-seller pill and online dot | Not fetched (`summarizeListings` keeps amount, currency, indexed) | easy. The trade API fetch result has the account and status |
| 8 | Converted price "(0.7 div)" after the price | "In divine" column | have (other layout) |
| 9 | iLvl column when the item level filter is on | none | easy, same fetch change as row 7 |
| 10 | "Matched: N" plus online filter popover in the results header | "N listed" plus status in options only | easy (popover), have (count) |
| 11 | "Trade ↗" in the results header | "Open in trade" in the edit view | easy, move it |
| 12 | Filter buttons row: Item Level, Quality, rarity, "n of m, stats" | "Corrupted" plus a summary line | easy for item level and quality if Gemini reads them. Others: data |
| 13 | Tag pills (explicit, implicit, crafted, fractured, desecrated) | none | easy if the read keeps the mod type. Mostly data |
| 14 | Tier 1 and Tier 2 pills | none | data (only with an advanced tooltip) |
| 15 | Search button for rares, automatic for uniques and currency, hover to search | Always searches, "Search again" | easy. Not sure it fits: in GeForce NOW the mouse is locked until F9 edit view |
| 16 | poe.ninja quick price and 7-day sparkline | Our estimate box from listings | data for the trend. Our estimate box is something EE2 does not have, so keep it |
| 17 | Name bar: exact or relaxed name, corrupted toggle | Centered rarity-colored header, "Corrupted" checkbox | easy |
| 18 | Bulk view for currency (ex, chaos, div tabs, ratio, stock) | Same table for all items | easy if we call the exchange API. It is a new query |
| 19 | Hidden mods and "Mods" source info | none | data (source mods for pseudo totals need the full parse) |
| 20 | Roll slider for uniques | none | data (roll bounds) |
| 21 | Error box with Retry, rate-limit tab | Error line, "trade API limit, wait 58 s" | have. A Retry button is easy |
| 22 | Shift hover full item tooltip | none | skip |
| 23 | Title bar with league and divine rate | none | skip (league is in our source line) |
| 24 | Footer: none | Timing line and key hints | Our choice. Keep the key hints, because GeForce NOW users need them |
| 25 | Related items, stack value, wiki links, item editor, support links | none | skip |

Notes on the preview tool:

- `npm run preview` needs the `CFT_BIN` environment variable. Without it, the script stops with `ERR_INVALID_ARG_TYPE`. This command worked: `CFT_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node test/panel-preview.mjs /tmp/gfn-panel-preview-ee2`.
- Every case logs `Uncaught TypeError: Failed to execute 'contains' on 'Node': parameter 1 is not of type 'Node'` at `content.js:686` (`typingInPanel`). The preview sends keydown to `window`, so `e.target` is not a Node. This is probably a preview-only problem, but a guard costs one line.
- All result cases render in the edit view because the preview has no stored configuration and `editAfterCheck` defaults to true. No case shows the plain result view.
