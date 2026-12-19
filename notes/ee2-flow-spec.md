# How Exiled Exchange 2 builds a price check (flow and query spec)

Source: Exiled Exchange 2 (EE2, MIT license), commit `a025aeb`, read from a local clone at `/tmp/ee2-ref/repo`. Every reference is `file:line` relative to that clone. Paths under `renderer/src/web/price-check/` are shortened to `pc/`. This spec covers the flow and the trade query, not the visual layout.

Labels used below:

- "Derived from code" means that the behavior comes from reading the code. Nobody ran EE2 or captured a request to confirm it.
- "UNVERIFIED" means that the claim is not confirmed. The line says where the evidence stops.

## 1. Flow from hotkey to first result

### 1.1 Copy and parse

1. The user presses the price-check hotkey. The default is `D` with `Ctrl` held (`pc/PriceCheckWindow.vue:178-211`). The locked mode is `Ctrl + Alt + D`.
2. EE2 presses `Ctrl + C` in the game to copy the item text (`main/src/shortcuts/Shortcuts.ts:281-304`). Line 285 forces the modifier key to `Ctrl`.
3. The renderer receives the text, shows the widget, parses the item and starts a poe.ninja price load (`pc/PriceCheckWindow.vue:262-306`).
4. The parser reads advanced mod lines. These are `{ Prefix Modifier "Name" (Tier: N) }` headers and values such as `45(40-49)` (`renderer/src/parser/Parser.ts:1266-1320`, `renderer/src/parser/stat-translations.ts:107-171`). Plain lines without ranges also parse.

UNVERIFIED: whether the text that EE2 copies in PoE2 includes tiers and ranges. `Shortcuts.ts:285` forces plain `Ctrl`. `docs/nothing-happens.md:17-20` says that the tool uses the "Advanced Descriptions" key (`Ctrl + Alt + C`). 49 test fixtures in `renderer/specs/Parser/items.ts` contain `Prefix Modifier` headers, so the authors expect advanced text. This matters for section 3: without ranges, every default minimum becomes the exact current value.

### 1.2 Presets

`pc/filters/create-presets.ts` builds one to three presets. The first preset is active.

- Exact only (`create-presets.ts:38-68`). EE2 uses only this preset for unidentified items, Normal rarity items, items that are not craftable and not unique, and non-unique flasks, relics, waystones, tablets and charms (list at lines 42-54). It also uses it for trial currency.
- Pseudo (`create-presets.ts:75-79`). This is the default for magic, rare and unique equipment. It uses `createItemFilters(exact: false)` plus `initUiModFilters`.
- Base item (`create-presets.ts:100-109`). EE2 adds this second preset only for possible crafting bases. The pseudo preset stays active. A likely finished item gets only the pseudo preset (line 96).
  - A likely finished item is a unique, an item with quality 20 and no quality type, or an item that the player cannot change (`pc/filters/common.ts:24-30`).
  - A crafting base must be modifiable and must also have one of these: a fractured mod, magic jewel rarity, item level at least the cap minus 15, extra rune sockets, or quality above 20 (`pc/filters/common.ts:32-51`).
  - Modifiable means craftable, not corrupted, not mirrored and not sanctified (`renderer/src/parser/ParsedItem.ts:153-160`).
  - The item level cap is 82. Wands and staves use 81, relics 80. Tablets, jewels and waystones use 1 (`pc/filters/common.ts:9-22`).
- Mageblood has its own presets (`create-presets.ts:70`).

### 1.3 Which items search without a click

`pc/CheckedItem.vue:183-198` runs the search at once only for these items:

- Uniques, heist blueprints, sanctum relics and charms.
- Items whose category has no trade category id (currency, uncut gems, divination cards and similar).
- Unidentified or veiled items.

Rare and magic equipment, gems and waystones do not search at once. The user presses Search, or moves the mouse from the filter block onto the Search button (`pc/CheckedItem.vue:276-288`). Two settings can turn off the automatic search: `smartInitialSearch` for the normal hotkey and `lockedInitialSearch` for the locked hotkey. Both are `true` by default (`pc/PriceCheckWindow.vue:178-211`).

For this spec, "the EE2 default query" for a rare means the query that EE2 sends when the user presses Search without a change to any filter.

### 1.4 Re-search

- A change to a stat filter or an item filter after a search clears the result. The user must press Search again (`pc/CheckedItem.vue:235-249`).
- A change to a trade option (currency, listing type, league, listed date) searches again at once (`pc/CheckedItem.vue:251-266`).
- The currency choice carries over to the next check only if the next item is the same item (`pc/CheckedItem.vue:164-181`).
- The "open on trade site" link is `trade2/search/poe2/{league}?q=<query JSON>` (`pc/CheckedItem.vue:358`).

### 1.5 Trade search or bulk exchange

`pc/trade/common.ts:26-45` (`apiToSatisfySearch`) picks the API:

- If any stat filter is on, EE2 uses the trade search.
- If the item has a stack size (divination cards, some maps), EE2 uses the bulk exchange only when the stock filter is on. That filter is off by default.
- Else, if the item has a bulk exchange tag (currency, runes, omens and similar), EE2 uses the bulk exchange.
- Else EE2 uses the trade search.

For the bulk exchange, the listing type becomes `online` (`pc/CheckedItem.vue:200-207`).

## 2. Default filters for each kind of item

"On" means that the filter is enabled in the default preset. "Off" means that the filter is in the query with `disabled: true`, or not in the query.

### 2.1 Rare and magic equipment (pseudo preset)

Item filters (`pc/filters/create-item-filters.ts`):

- Category, not base type. The base type is in `searchExact`. The pseudo preset uses `searchRelaxed` = category, which is on (lines 201-227).
- Rarity `nonunique` (lines 332-366). A magic jewel searches `magic`.
- Corrupted `false` if the item is not corrupted. No corrupted filter if it is corrupted (lines 316-330, query at `pc/trade/pathofexile-trade.ts:805-827`).
- Item level off (lines 391-417). Quality off for rares, and on only above 20 for other equipment (lines 236-260).
- Rune sockets on only if the item has more than the normal count, or is corrupted (lines 276-285).
- Required level: rares with item level 75 or lower get this filter, off (lines 294-308).

Stat filters (`pc/filters/create-stat-filters.ts:250-345`, `initUiModFilters`):

- Every explicit and implicit mod becomes a filter, off by default. `calculatedStatToFilter` has `disabled = true` as its default (line 389). Fractured, desecrated and crafted mods count as explicit on modifiable items (lines 286-311).
- Pseudo filters are added first (`pc/filters/pseudo/index.ts`). Then every stat that feeds any pseudo rule leaves the explicit list (`pseudo/index.ts:428-432`). Pseudo sources include implicits, runes and augments.
- Pseudo filters that are on:
  - `#% total Elemental Resistance` (`pseudo.pseudo_total_elemental_resistance`, `pseudo/index.ts:91-97`). An "all elemental" mod counts 3 times and a dual-element mod counts 2 times. One resistance mod is enough.
  - `+# total maximum Life` (`pseudo.pseudo_total_life`, `pseudo/index.ts:165-174`). EE2 adds it only if the item has a flat life mod. Strength mods add 2 times their value.
  - `#% total to Chaos Resistance` (`pseudo.pseudo_total_chaos_resistance`, `pseudo/index.ts:119-134`). EE2 turns it on unless the only source is a rune or augment. Then it is hidden.
  - `#% increased Movement Speed` (`pseudo/index.ts:212-224`). EE2 turns it on unless the only source is an implicit.
  - `# uses remaining` (`pseudo/index.ts:350`).
- Pseudo filters that are off (the default is `disabled = rule.disabled ?? true`, `pseudo/index.ts:404`): single-element totals (only the largest one is kept, hidden), "to all Elemental Resistances" (hidden), attributes, mana, energy shield.
- Property filters (`pc/filters/pseudo/item-property.ts`):
  - Armour, Evasion and Energy Shield, scaled to 20% quality, all on (lines 62-121). `isSingleAttrArmour` always returns `true` (lines 450-460), so hybrid bases get every defense on. Block and Runic Ward are off (lines 138, 155).
  - Flat and percent defense mods leave the explicit list (`ARMOUR_STATS`, lines 50, 169).
  - Weapons: Total DPS is on when the weapon has elemental damage (lines 270-300). Elemental DPS is on if it is at least 15% of total DPS (line 308). Physical DPS at 20% quality is on if the category is a physical weapon type and pDPS is at least 67% of DPS (lines 323-342, 462-475). Spirit is on (lines 415-432). Attack speed, crit and reload time are off.
  - Damage, attack speed, crit and spirit mods leave the explicit list (`WEAPON_STATS`, lines 173, 442).
- A hidden `Rarity: Magic` filter is added for low item level magic items (`create-stat-filters.ts:779-793`). It is off.
- Skill-level mods below level 19 are off (`create-stat-filters.ts:747`).

### 2.2 Rare and magic equipment (base item preset)

This preset is for crafting bases (`create-stat-filters.ts:40-248`, `createExactStatFilters`):

- The range is `min(2, searchStatRange)`, so 2%. It is 0% for tablets and relics.
- An explicit mod is on only if one of its sources has tier 1 or 2 (lines 168-172).
- Desecrated and crafted mods are off. An `# Empty Modifier` count filter is on (lines 201-226).
- Base type instead of category, and item level on.

### 2.3 Uniques

- Name plus base type (`create-item-filters.ts:195-200`).
- Pseudo filters run only for uniques without sockets (`create-stat-filters.ts:279-281`).
- Stats with a fixed value are hidden (`create-stat-filters.ts:607-629`). Without ranges, every stat has a fixed value, so every stat is hidden.
- Augment (rune) filters are off (`create-stat-filters.ts:878-893`).
- If 3 or fewer filters stay visible, EE2 turns them all on (`create-stat-filters.ts:796-807`).
- Property filters (armour, DPS) follow the same rule. `propToFilter` builds them with the Pseudo tag, so the fixed-value rule runs before the tag changes to Property (`pseudo/item-property.ts:502-513`). Without ranges, they are hidden and have no minimum. Derived from code.

### 2.4 Gems

`create-item-filters.ts:500-578`:

- Base type. Transfigured gems use a discriminator.
- Gem level as a minimum, on if the level is 19 or more. Awakened gems turn it on from level 5. Some special supports turn it on from level 3.
- Quality on if 16 or more.
- Gem sockets on if 3 or more.
- Corrupted state as read.

Uncut gems (`create-item-filters.ts:580-602`): the gem level is on. Below level 18 the range is level minus 1 to level plus 1. Uncut support gems use the exact level.

### 2.5 Waystones, currency and other kinds

- Waystones (`create-item-filters.ts:137-162`): category `map.waystone` on, map tier minimum = maximum = tier, on. All mod filters are off and hidden (`create-stat-filters.ts:128-140`, `pc/filters/pseudo/maps.ts`). For 8 or more explicit mods, a mod count filter is on (`maps.ts:199-216`).
- Currency and divination cards: exact base type only (`create-item-filters.ts:103-134`). The stack size filter is off unless `activateStockFilter` is on (lines 75-84).
- Charms: quality on if 10 or more (`create-item-filters.ts:236-260`).
- Flasks: quality 20 shows, but is on only above 20.

## 3. How min and max values are computed

Main code: `pc/filters/create-stat-filters.ts:385-605` (`calculatedStatToFilter`) and `pc/filters/util.ts`.

1. `percent` is the search range. It is `searchStatRange` = 10 in the pseudo preset (`pc/PriceCheckWindow.vue:178-211`, `create-stat-filters.ts:250-262`). It is 100 for Normal items, and 2 in the base item preset.
2. EE2 sets `percent` to 0 in these cases (`create-stat-filters.ts:503-526`):
   - The item is magic and cannot be changed.
   - A unique, a magic jewel or tablet, or a tier 1 fractured mod has a perfect roll.
3. The default value depends on the stat type (`create-stat-filters.ts:541-565`):
   - Not comparable: min = max = value.
   - Unique, or crit stats (`dp === 2`): value plus or minus `percent`% of the roll range (`max - min`).
   - All other stats: value plus or minus `percent`% of the absolute value. The minimum is floored and the maximum is ceiled.
4. Rounding (`pc/filters/util.ts`): 0 decimals if the value is 10 or more. Otherwise 1 decimal, or 2 decimals below 2.3. A stat with a fixed `dp` uses that.
5. Clamp (`create-stat-filters.ts:567-568`): the minimum is raised to the floor of the roll minimum. The maximum is lowered to the ceiling of the roll maximum. The roll minimum is the sum of the low ends of the ranges of all sources.
6. Without ranges, the roll minimum equals the value (`renderer/src/parser/stat-translations.ts:322-328`: `stat.bounds?.min ?? stat.roll`). So the clamp makes the default minimum the exact current value.
7. Direction (`create-stat-filters.ts:631-647`): higher-is-better stats get a minimum only. Lower-is-better stats get a maximum only. Not-comparable stats get both.
8. Negated text (for example "reduced" read as negative "increased") flips the signs (`create-stat-filters.ts:649-665`). `tradeInvert` flips the min and max when EE2 writes the query (`pc/trade/pathofexile-trade.ts:1456-1466`).
9. The total elemental resistance pseudo uses the same rule with its own code (`pc/filters/pseudo/index.ts:555-571`).
10. Property filters (armour, DPS) use the same function through `propToFilter` (`pseudo/item-property.ts:482-520`). Their range comes from the low and high ends of the `% increased` and flat mods, at 20% quality (`renderer/src/parser/calc-q20.ts:94-112`). Quality goes to 20 only if the item is modifiable.

Worked examples, with a 10% range:

| Stat | Value | Range from text | Default minimum |
|---|---|---|---|
| Total elemental resistance (fire 30 from 26-30, cold 25 from 21-25) | 55 | 47-55 | max(floor(49.5), 47) = 49 |
| Same item, text without ranges | 55 | 55-55 | 55 |
| Maximum life | 45 | 40-49 | max(floor(40.5), 40) = 40 |
| Unique stat, 80 from 60-100 | 80 | 60-100 | 80 - 10% of 40 = 76 |

## 4. Defaults for item level, quality, sockets, corrupted, rarity and category

| Field | Default in EE2 | Reference |
|---|---|---|
| Item level | Off in the pseudo preset. On in exact and base presets, with value min(item level, cap). | `create-item-filters.ts:391-417` |
| Quality | Rares off. Other equipment on only above 20. Flasks show 20 but on only above 20. Charms on from 10. Gems on from 16. | `create-item-filters.ts:236-260`, `500-578` |
| Rune sockets | On only if more than normal, or corrupted. | `create-item-filters.ts:276-285` |
| Gem sockets | On from 3. | `create-item-filters.ts:500-578` |
| Corrupted | Not corrupted: `false`. Corrupted: no filter (any). Corrupted once: `twice_corrupted` `false`. | `pathofexile-trade.ts:805-827` |
| Mirrored, sanctified | `false` for normal, magic and rare items unless the item has the property. | `pathofexile-trade.ts:837-878` |
| Fractured | `false` only in the exact preset when the item has no fractured mod. | `pathofexile-trade.ts:829-835` |
| Rarity | `nonunique` for equipment. `magic` for magic jewels and exact magic. `normal` for exact normal. | `create-item-filters.ts:332-366`, `pathofexile-trade.ts:654-661` |
| Category | On in the pseudo preset, off in the exact preset. | `create-item-filters.ts:201-227` |
| Listing type | `securable` (instant buyout). | `create-item-filters.ts:46-57` |
| Collapse | `true` (one listing per account, done by the trade site). | `pathofexile-trade.ts:610-615` |

## 5. Trade query, listing fetch, price normalization and grouping

### 5.1 Search request

`POST https://www.pathofexile.com/api/trade2/search/{league}` (`pc/trade/pathofexile-trade.ts:1310`). EE2 passes the plain league id (`pc/trade/trade-api.ts:65-68`). Our extension calls `/api/trade2/search/poe2/{league}` (`lib/trade.js:157`). The trade page link in EE2 uses `/trade2/search/poe2/{league}` (`pc/CheckedItem.vue:358`). UNVERIFIED: whether the API path without `poe2/` still works. Keep ours.

Body skeleton (`pathofexile-trade.ts:576-600`):

```json
{
  "query": {
    "status": { "option": "securable" },
    "stats": [{ "type": "and", "filters": [] }],
    "filters": {}
  },
  "sort": { "price": "asc" }
}
```

Rules for the stat groups (`pathofexile-trade.ts:1217-1263`, `1468-1507`):

- A filter with one trade id goes into the `and` group as `{ id, value: { min, max }, disabled }`.
- A filter with more than one trade id (for example local and global versions) becomes a separate `count` group with `min: 1`.
- "Not" stats go into a `not` group.
- EE2 also sends filters that are off, with `disabled: true`. Inference, not tested: the trade site ignores them, and the trade page shows them unticked.
- An option stat gets `|option` added to its id.
- Property filters map to `equipment_filters` (`ar`, `ev`, `es`, `ward`, `block`, `dps`, `pdps`, `edps`, `crit`, `aps`, `spirit`, `reload_time`) and `map_filters` (`pathofexile-trade.ts:885-1198`).

Example: the default query for a rare ring with +45 life (40-49), +30% fire resistance (26-30), +25% cold resistance (21-25) and 20% increased rarity (15-24). Derived from code, not captured from a real request:

```json
{
  "query": {
    "status": { "option": "securable" },
    "stats": [{
      "type": "and",
      "filters": [
        { "id": "pseudo.pseudo_total_elemental_resistance", "value": { "min": 49 }, "disabled": false },
        { "id": "pseudo.pseudo_total_life", "value": { "min": 40 }, "disabled": false },
        { "id": "explicit.stat_<rarity id>", "value": { "min": 18 }, "disabled": true }
      ]
    }],
    "filters": {
      "type_filters": { "filters": { "category": { "option": "accessory.ring" }, "rarity": { "option": "nonunique" } } },
      "misc_filters": { "filters": { "corrupted": { "option": "false" }, "mirrored": { "option": "false" }, "sanctified": { "option": "false" } } },
      "trade_filters": { "filters": { "collapse": { "option": "true" } } }
    }
  },
  "sort": { "price": "asc" }
}
```

The fire and cold mods are not in the query because the pseudo total covers them. The life mod is not in the query because the life pseudo covers it.

### 5.2 Listing fetch

`pc/trade/trade-api.ts`, `pathofexile-trade.ts:1339-1454`:

1. EE2 fetches ids 0-9 and 10-19 in parallel with `GET /api/trade2/fetch/{ids}?query={search id}`.
2. Then it fetches one more batch of 10 at a time while fewer than 7 rows are listed 2 times or less, or fewer than 10 grouped rows exist. It stops at 100 ids or at the total (`pc/trade/trade-api.ts:13-15`, `100-116`).
3. The window shows 20 rows (`pc/trade/TradeListing.vue`, `SHOW_RESULTS = 20`). It waits 900 ms before it shows the rows.

### 5.3 Grouping

`pc/trade/trade-api.ts:23-49`: a listing joins an earlier row if it has the same account and the same price, or the same account within the last 2 rows. The row then counts `listedTimes`, or adds the stack size. The row shows "x N" when it is listed more than 2 times (`pc/trade/TradeItem.vue:13-26`). With `collapse` on, the trade site already returns one listing per account, so this grouping probably changes little for equipment. This is an inference, not tested.

### 5.4 Price normalization

- Each listing keeps its own currency and amount. EE2 adds a converted value from poe.ninja (`pathofexile-trade.ts:1339-1454`).
- poe.ninja data comes through EE2's own proxy at `api.exiledexchange2.dev` (`renderer/src/web/background/Prices.ts`). It reloads every 31 minutes while the user used it in the last 20 minutes (`Prices.ts:63-64`, `158-166`).
- The core currency is exalted (`coreCurrency: "exalted"`). A value of 0.94 divine or more shows in divine. From 0.94 to 1.06 divine it shows "1 div" (`Prices.ts:298-342`).
- Instant buyout is `listing.fee != null`.
- EE2 shows a list, not one price. It warns about price fixing when it has more than 15 rows and fewer than 5 of them are priced in chaos, exalted or divine. The warning offers a button that limits the currency to exalted and divine (`pc/trade/TradeListing.vue`).

### 5.5 Bulk exchange (currency and other stackables)

`pc/trade/pathofexile-bulk.ts`, `pc/trade/bulk-api.ts`:

- `POST /api/trade2/exchange/{league}` with `{ engine: "new", query: { have, want: [tag], status: { option: "online" } }, sort: { have: "asc" } }`. `minimum` is set only when the stock filter is on.
- `have` is divine, exalted and chaos. EE2 drops the currency that it prices (Exalted Orb uses divine and chaos, for example).
- One combined search runs first. A search per currency runs later only if needed.
- EE2 keeps listings with one offer, groups them by the "have" currency, sorts them by ratio and shows 8 for each currency.

## 6. Rate limits and caching

- Separate limiters for search, fetch and exchange. Each starts at 1 request per 5 seconds and then follows the `x-rate-limit-*` headers. EE2 adds `apiLatencySeconds` (2) to each window (`pc/trade/common.ts:59-148`).
- If the wait for the search would be 1.5 seconds or more, EE2 shows "Retry after N seconds" and does not queue the request (`pc/trade/common.ts:150-172`).
- Search and exchange results are cached for 300 seconds. The cache key is the request body plus the league (`pc/trade/Cache.ts`). A change of core currency clears it.

## Mapping to our extension

Our extension: `extension/background.js`, `extension/lib/item.js`, `extension/lib/trade.js`, `extension/lib/price.js`, `extension/lib/gemini.js`. Current behavior, confirmed in code:

- Gemini returns `sections` and `implicits`. `buildQuery` reads only the explicit section (`lib/item.js:100-107`, `225`). `implicits` is not used anywhere.
- Every matched explicit mod is required at 85% (`lib/item.js:109-124`, `159-171`). Lower-is-better stats get a maximum at 115% (`lib/item.js:115-123`).
- Two or more elemental resistance mods become the total elemental resistance pseudo at 85% (`lib/item.js:140-156`).
- Other details: category with `nonunique` (`lib/item.js:231-234`), corrupted `false` (`lib/item.js:198`), collapse (`lib/item.js:197`), `securable`, sort by price, 10 listings (`background.js:7`). Uniques: name and type only (`lib/item.js:217-222`). Gems, currency and waystones: type only (`lib/item.js:249-253`).
- The price is the median of the 5 cheapest listings, after up to 2 low outliers are dropped (`lib/price.js:103-122`).
- Every item searches at once.
- `lib/gemini.js:15` tells Gemini to drop ranges such as `161(155-169)` and the `{ Prefix Modifier ... }` lines.

The list is ordered by how much each difference changes the price that the user sees. The first items change the most.

1. Which filters are on by default for rares and magic items.
   - EE2: no explicit mod is on. Only the pseudo totals (elemental resistance, chaos resistance, life), movement speed, the defense values at 20% quality, the DPS values and spirit are on. Our extension requires every explicit mod.
   - Effect: we search much more narrowly, so we get fewer results and higher prices. For items whose value comes from mods with no pseudo (skill levels, spell damage, crit), EE2's untouched default gives the cheapest item in the category. EE2 expects the user to tick those mods before the search.
   - Verdict: easy to copy. It is a change in `buildQuery`.
   - Recommendation: copy EE2 exactly. Turn on the pseudo and property filters, remove the mods that they cover, and leave the other explicit mods off. For rare and magic items, open edit mode after the check (`content.js:537-550`, the `editAfterCheck` option already exists), so the user ticks the mods that carry the value. This matches EE2, where a rare waits for the user to press Search (section 1.3). The risk: if the user does not tick anything, a caster rare gets the price of the cheapest item in its category.
2. Gem level, quality and sockets.
   - EE2: level minimum on from 19, quality on from 16, sockets on from 3. Uncut gems use level plus or minus 1. Our extension searches gems by type only.
   - Effect: a level 20 gem and a level 1 gem get the same price from us.
   - Verdict: easy to copy. The gem tooltip shows "Level" and "Quality" lines. The Gemini prompt asks for every line in `sections` (`lib/gemini.js:13`), so they are probably there. Nobody checked this on a real gem. Add a rule that reads them.
3. Defense and DPS properties at 20% quality.
   - EE2 searches `equipment_filters` `ar`, `ev`, `es` and `pdps`, `edps`, `dps` instead of the local defense and damage mods. It removes those mods from the list.
   - Our extension requires each local mod ("+50 to Armour", "80% increased Armour") separately.
   - Verdict: easy to copy for the plain values. The property lines (Armour, Evasion, Energy Shield, damage, attacks per second, Quality) are in `sections`. The scale to 20% quality needs the sum of `% increased` defense or damage mods (`renderer/src/parser/calc-q20.ts:94-112`). We have those values from the explicit lines. Without ranges, EE2's minimum would be the exact value, so use 90% with no clamp.
4. Pseudo totals over all sources.
   - EE2 counts implicits, runes and augments in the totals. It turns on total elemental resistance even for one resistance mod. It also turns on total chaos resistance and total life.
   - Our extension counts only explicit lines, and needs 2 or more resistance mods. It has no chaos or life pseudo. It requires a chaos resistance mod as a normal explicit mod.
   - Verdict: easy to copy for implicits, because Gemini already returns `implicits`. Runes are less sure. `lib/item.js:4` strips suffixes such as "(rune)", but those suffixes come from copied text. UNVERIFIED: whether the in-game tooltip shows them. If not, tell rune lines apart by their section, or ask Gemini for a `runes` field. Pseudo ids: `pseudo.pseudo_total_elemental_resistance`, `pseudo.pseudo_total_chaos_resistance`, `pseudo.pseudo_total_life`.
5. The bound for each stat.
   - EE2: value minus 10% of the value, floored, then raised to the low end of the tier ranges. Without ranges it is the exact value. Our extension: 85%.
   - Verdict, in two parts:
     - Easy to copy: change 0.85 to 0.90 in `lib/item.js:111` and `117`.
     - Needs data that we do not have: the clamp needs ranges. We can get them. If the tooltip shows `value(min-max)` (PoE2 shows tiers and ranges while Alt is held, from general game knowledge, not checked here), change `lib/gemini.js:15` to keep the range and return it. UNVERIFIED: whether the GeForce NOW stream shows the Alt tooltip. Only a test on the user's machine can show this.
   - Recommendation: use 90% without the clamp until ranges exist. A clamp to the exact value (EE2's result for text without ranges) gives too few results.
6. Currency, runes, omens and other stackables through the bulk exchange.
   - EE2 uses `/api/trade2/exchange` with divine, exalted and chaos as "have" and shows the ratio. Our extension uses a normal search by type.
   - Verdict: easy to copy. It is a second endpoint in `lib/trade.js` with its own rate limit bucket. UNVERIFIED: how far our search-by-type price is from the exchange ratio. Nobody compared them.
7. Waystone tier.
   - EE2 searches category `map.waystone` with map tier minimum = maximum = tier. Our extension searches by type.
   - Verdict: probably same already. The base names in EE2's item data contain the tier, for example "Waystone (Tier 15)" (`renderer/public/data/en/items.ndjson`). So our search by type also fixes the tier. UNVERIFIED: whether the trade site `/data/items` list uses the same names. Our extension throws "Unknown item" if it does not (`lib/item.js:250`).
8. Mirrored `false` and sanctified `false` for normal, magic and rare items.
   - Verdict: easy to copy. Add two lines in `listingFilters` (`lib/item.js:196-203`). The effect is small. It removes a few odd listings.
9. Uniques with variable rolls.
   - EE2 adds pseudo and property minimums for uniques only when it knows the ranges. Without ranges it hides them, so the query is name plus type. That is what our extension sends.
   - Verdict: same already without ranges. A roll-aware unique price needs ranges (see item 5).
10. Number of listings and grouping.
    - EE2 fetches 20 at once, up to 100, and shows 20 grouped rows. Our extension fetches 10 and shows a median of the 5 cheapest.
    - Verdict: not worth it. Each extra fetch costs one request against the fetch limit. Collapse on the trade site already does most of the grouping. Keep our median, because EE2 has no single estimate.
11. Corrupted.
    - Same already for "not corrupted" items. EE2 also adds `twice_corrupted: false` for items that are corrupted once. Easy to copy. The effect is small.
12. Category and rarity.
    - Same already: category with `nonunique`, and base type when no category fits.
13. Item level and quality on rares.
    - Same already: EE2 leaves both off in the default preset.
14. Listing type, sort and collapse.
    - Same already: `securable`, `price asc`, collapse `true`.
15. Price normalization.
    - Same already in effect. Both use poe.ninja. Both show exalted below about 1 divine and divine above it. EE2 switches at 0.94 divine. We switch at 1 divine (`lib/price.js:131`).
16. Auto search for rares.
    - EE2 waits for a click. Our extension searches at once.
    - Verdict: not worth copying. Our flow has no mouse in the game. Use EE2's untouched default query as the target instead.
17. Search cache of 300 seconds.
    - Verdict: easy to copy. It does not change the price. It saves rate limit when the user checks the same item again.
18. Rate limits.
    - Same already in effect. Both follow the `x-rate-limit` headers. EE2 adds 2 seconds to each window and refuses waits of 1.5 seconds or more.
19. Base item preset for crafting bases (tier 1 and 2 mods at 2%, item level on).
    - Verdict: needs data that we do not have (tiers). It is not a default in EE2 either. Not worth it now.
