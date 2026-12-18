# PoE Overlay II: price-check features (gathered 2026-12-18)

Sources read: https://www.poeoverlay.com/features/price-checker, https://www.poeoverlay.com/download/poe-overlay-ii, https://www.poeoverlay.com/changelog/poe-overlay-ii (v0.1.0 to v1.79.0, Dec 17 2026), https://www.poeoverlay.com/faq. The GitHub repo Kyusung4698/PoE-Overlay holds only the old PoE1 app (code last changed 2021-01); PoE Overlay II source is not public. Windows only; FAQ: "PoE Overlay must run on the same machine as the game" and GeForce NOW is not supported. It reads items through the game's item copy (Ctrl+C text).

Reference screenshot of the Evaluate window: `/Users/__USER__/ops/state/router/inbox/-1003759295775_30646/20261218-173902-48890-1.jpg`

## Estimates
- Rares: ML model trained on real sales, "without searching the trade site first", so no rate limit per check.
- Range and reliability rating per estimate ("≈ 112 div / range 77.9 to 161 · reliability High").
- Fallback to a traded price from the past seven days.
- Suggests trade filters from the estimate (auto-apply is Premium).
- Mod impact: "Each mod shows how much it multiplies the estimate".

## Search
- Profiles: Quick Price, Exact Match, Broad, Crafting Base (searches base properties only). Selected mods carry over between profiles.
- Lower-is-better stats get a maximum instead of a minimum.
- Toggles: Modifiable (not corrupted/mirrored/sanctified), Not Cultivated Vaal Unique.
- Default listing filter Instant Buyout; filters for online status, listing age, listed currency (Exalted Orb Equivalent, Exalted or Divine, single currencies).

## Item display
- Mod tier, name, prefix/suffix, roll percentage within tier ("tiering" column: 94%, 20%, 10%), tier/roll for pseudo mods.
- Pseudo totals: total elemental resistance, total attributes, weighted sums (spell damage, rarity). Mods consumed by pseudos are hidden ("Show 3 Hidden Mods").
- Base properties: item level, required level, rune sockets, block, armour, energy shield, granted skill.

## Results
- Columns by item type (DPS for weapons, level/sockets for gems), Q%, Account, Listed, listing type (Secure Item / Whisper); stale listings faded; sorted by recent currency rates.
- API cooldown timer after a 429.

## Other item types
- Uniques: matches the variant; price history per unique this league.
- Currency: live Currency Exchange rates with a 7-day trend.
- Waystones, tablets, gems have per-type default filters.

## Out of scope (other tools)
Market and live search, Stash Tracker, Campaign Guide, Trade History, Service Board, Replay.
