<p align="center">
  <img src="assets/logo.svg" width="128" height="128" alt="GFN Price Overlay logo">
</p>

<h1 align="center">GFN Price Overlay</h1>

<p align="center">
  <a href="https://github.com/d3wlt/gfn-price-overlay/releases/latest/download/gfn-price-overlay.zip"><b>Download the latest version (.zip)</b></a>
  ·
  <a href="https://github.com/d3wlt/gfn-price-overlay/releases">All releases</a>
</p>

A browser extension that price-checks Path of Exile 2 items while you play on GeForce NOW in the browser.

Hover an item so its tooltip shows and press F9. The extension reads the tooltip from the game picture with Google Gemini, searches the official trade site, and shows the cheapest listings and an estimated value in a panel over the game. You stay in fullscreen and the game keeps the mouse.

## Why it exists

Desktop price checkers for Path of Exile 2 (Exiled Exchange 2, PoE Overlay II) copy the item text with Ctrl+C. On GeForce NOW the game runs on a remote machine, so that text never reaches your own clipboard, and the desktop tools cannot run inside the stream. This extension reads the item from the video frame instead, and it runs only in the GeForce NOW tab, only when you press the key.

## What it does

- F9 reads the hovered item: name, base type, item level, quality, sockets, corruption and mods.
- One trade search, then the cheapest listings in a panel at the top left, with each price converted to exalted orbs by poe.ninja rates.
- An estimated value: the median of the cheapest listings, with outliers that are far cheaper skipped and a low/high range. These are asking prices, not sales.
- An edit view (Alt+F9, or opened by itself after each check). It frees the mouse so you can turn mods on or off, change min and max values, switch filters (item level, quality, sockets, corrupted) and search again without a new Gemini call.
- "Open in trade" opens the same search on pathofexile.com/trade in another browser window, so the game tab keeps fullscreen.
- Filters work as in Exiled Exchange 2: rares and magic items open the edit view first; uniques and gems search at once. Pseudo totals (total elemental resistance, life, movement speed, DPS, defenses) start on at 90% of the item's value.
- It stays under the trade site's rate limits. It reads the `X-Rate-Limit` headers, keeps a request budget, waits out a 429 instead of retrying, and caches results for 5 minutes. A check that would hit the limit stops before the Gemini call.

## Requirements

- A Chromium browser: Chrome or Brave. It was built and used in Brave on macOS.
- Path of Exile 2 on [play.geforcenow.com](https://play.geforcenow.com).
- A Google Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). Each check is one Gemini call with one image.

## Install

The extension is not in the Chrome Web Store. Load it unpacked:

1. Download [`gfn-price-overlay.zip`](https://github.com/d3wlt/gfn-price-overlay/releases/latest/download/gfn-price-overlay.zip) from the latest release and unzip it. Keep the `gfn-price-overlay` folder somewhere permanent: the browser loads the extension from it.
2. Open `chrome://extensions` (Brave: `brave://extensions`) and turn on Developer mode.
3. Click "Load unpacked" and choose the `gfn-price-overlay` folder.
4. Open the extension's options page (Details, then Extension options). Paste your Gemini API key, check the league, and click Save.
5. Reload the GeForce NOW tab if it was already open.

To update, download the new zip, replace the contents of the same folder, and click the reload arrow on the extension's card in `chrome://extensions`. Your settings and key stay. To run the code straight from a clone instead, load the repository's `extension` folder.

## Use

| Key | Action |
|---|---|
| F9 | Price-check the item under the cursor |
| Alt+F9 (Option+F9 on a Mac) | Open or close the edit view; frees the mouse |
| Esc | Close the panel (only while it is open; otherwise Esc goes to the game) |

In the edit view, Enter or "Search again" runs the search, and Done gives the mouse back to the game.

You can change every shortcut on the options page. A key set as a shortcut does not reach the game, so pick keys you do not use in game.

## Settings

- Gemini API key: stored only in this browser profile (`chrome.storage.local`), and sent only to Google's Gemini API.
- League: the trade league to search.
- Listings to compare: instant buyout only (default), instant buyout or seller online, or any.
- Gemini model: empty means the default, `gemini-4-helium` with low thinking. In tests, faster models sometimes merged an amulet's implicit mod into its explicit mods, which made the search wrong.
- Open the edit view after each check: on by default.

## Privacy

- When you press the price check key, the extension sends the current video frame (a JPEG) to Google's Gemini API with your key. Nothing is sent at any other time.
- Trade searches go to pathofexile.com, and currency rates come from poe.ninja. Both are called without your browser cookies.
- No analytics and no other servers.

## Limits

- Prices come from current listings, so they are asking prices. A rare item with few matches gets a low-confidence estimate.
- Tiers and roll ranges are not shown: they are only in the Ctrl+C item text, which a GeForce NOW stream does not give.
- Not supported yet: waystone tiers, bulk currency exchange, block, ward and spirit rows.
- Tested mostly on rare weapons and amulets.

## Development

Requires Node.js 22 or newer. The extension has no build step and no npm dependencies.

```sh
npm test            # unit tests (node --test)
npm run preview     # renders the panel states to /tmp/gfn-panel-preview
npm run package     # builds dist/gfn-price-overlay.zip, the release download
```

To release, bump `version` in `extension/manifest.json` and `package.json`, run `npm run package`, and attach `dist/gfn-price-overlay.zip` to a GitHub release tagged `v<version>`. Keep the file name the same, so the README's download link keeps working.

The end-to-end test loads the extension in Chrome for Testing, serves a fake GeForce NOW page that plays `test/fixtures/spirit-fang-1280.jpg` as video, enters fullscreen with pointer lock, and presses the shortcuts. It makes one real Gemini call and one real trade search:

```sh
CFT_BIN="/path/to/Google Chrome for Testing" GEMINI_API_KEY=... npm run e2e
```

Layout:

- `extension/`: the extension (manifest V3). `content.js` handles the keys, the frame grab and the panel; `background.js` runs Gemini, the trade search and the rate budget; `lib/` holds the parsing, query, pricing and cache code.
- `test/`: unit tests, the end-to-end test and recorded fixtures.
- `assets/`: the logo (`logo.svg`, and `logo-small.svg` for the 16 and 32 px icons).
- `scripts/lower-is-better.mjs`: regenerates `extension/lib/stat-hints.js` from Exiled Exchange 2's stat data.
- `notes/`: design notes on how Exiled Exchange 2 and PoE Overlay II price-check, used as the spec.
- `spike/`: the first proof that an overlay, a frame grab and a hotkey work over browser GeForce NOW.

## Credits

The filter flow follows [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2). The list of "lower is better" stats in `extension/lib/stat-hints.js` comes from its data, under the MIT license (see `THIRD_PARTY_NOTICES.md`).

This project is not affiliated with or endorsed by Grinding Gear Games or NVIDIA. Path of Exile is a trademark of Grinding Gear Games. GeForce NOW is a trademark of NVIDIA.

## License

MIT. See `LICENSE`.
