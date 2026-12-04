# IkaEasy V4

A Chrome and Edge extension (Manifest V3) that makes the Ikariam browser game easier to play: overviews, tooltips and
shortcuts on top of the game's own screens. It is a convenience tool, not a bot: it never sends actions on its own.
Everything it loads is read-only; background refresh goes one request at a time with pauses in between.

V4 continues **IkaEasy V3 3.1.0.24**, the last version published on the Chrome Web Store.

## What's new since 3.1.0.24 (Web Store)

### Empire Manager
- **Opens instantly with saved data.** Every tab (resources, buildings, military, spies) shows what was stored
  last time, then refreshes only what is out of date, updating the rows in place. Each world is stored separately.
- **Background refresh** (Options, on by default). Starts 20-60 s after the game page loads and keeps data
  newer than a chosen interval (5 min by default, adjustable from 2 to 120 min in the Empire Manager).
  It runs only while the game tab is visible, waits until the game itself is quiet, and only one open tab
  per world does the work. A status line shows when data was last updated, how many cities are stale, and
  has a "Refresh all cities now" button.
- **Fast manual refresh.** Refresh buttons and opened tabs read all cities at the same time, so a full refresh
  takes about one server round trip instead of one per city. They also go ahead of any background refresh.
- **Live while open.** While the Empire Manager is open and the game tab is visible, the open tab updates itself
  every 10 seconds (adjustable from 5 to 300), starting right when the window opens. A new round starts only after
  the previous one finished, and it pauses while the game tab is hidden.
- **Passive updates.** Whenever you open a city's troops, barracks, shipyard, the military advisor, combat
  reports or a Spy hideout yourself, that same data updates the Empire Manager. No extra requests are made.
- **Action points** per city (available / total).
- **Buildings added to the game after 2023** (Dockyard, Shrine of the Gods, Chronos' Forge) are shown with the
  game's own icons instead of being missing.

### New Military tab
- **Overview:** troops and fleets per location (own cities, occupied towns, allies), with empire totals,
  units on the move counted separately, filters for location type and land/navy, and expand/collapse.
- **Troops stationed in allied or occupied towns** are included.
- **Production:** barracks and shipyard queues for every city, with completion times and idle buildings.
- **Movements:** incoming hostile, your own armies and fleets, and other movements, with arrival times.
- **Battles:** running land and sea battles and the latest battle reports, with links into the game.
- All unit types, including **Spartans** and every ship type, read from the game so new units are counted correctly.

### New Spies tab
- Spy hideout of every city: spies possible, defending at home, on a mission, in training, and a list of
  spies abroad with their target.

### Building costs that match the game
- Upgrade costs come from the game itself (the upgrade window, or the game's cost table with your reductions),
  instead of the old built-in table from before game update 13.0.2. The tooltip says where each number came from.
- Reduction buildings are capped at 50 %, as the game does since 13.0. Chronos' Forge is shown.
- The upgrade and demolish shortcuts work again (the old game actions behind them no longer exist).

### Transport screen
- **Amount buttons count in cargo ships**: −1 / +1 ship, +2, +4, +10 ships and +1 Freighter load, using the
  real capacity per ship from the game. That includes your workshop upgrades and the "capacity per ship"
  slider (e.g. +1.04k instead of +1k with one upgrade). A partly loaded ship is topped up first.
- **Max arrow loads full ships**: 16,254 wood becomes 16,000 (32 ships at 500 each), so no ship sails half-empty.
  Click it again to load the exact remainder.
- Shows the capacity per cargo ship and Freighter. When cargo space runs out it says so, and offers to add the
  Freighters needed.
- The cargo ship and Freighter choice stays visible; only the premium (ambrosia) ships are hidden.

### World map and travel times
- Sailing times use this world's real speed, measured from the game's own transport screen, instead of a fixed
  formula. Until it is measured, times are marked as an estimate.
- The island search works again in current browsers, and keeps working when the optional external
  mine/wonder level service is down.

### Language
- Choose IkaEasy's language in Options, or leave it on Automatic (server address, then the game page).
- A text missing from a translation shows in English instead of blank. Updated English, Bulgarian and Russian texts.

### Other
- A master switch to turn off all desktop notifications.
- No more console errors when opening game windows IkaEasy has no page module for.
- **Memory leaks fixed** (most were already in 3.1.0.24): long sessions no longer pile up memory. The game's own
  debug logging is no longer switched back on, closed windows and old city/island/map views are released, and
  handlers, timers and map observers are replaced instead of being added again on every game update.
- Also works when the game is opened from a local address (127.0.0.1 / localhost).
- Privacy: island and map data is no longer uploaded to third-party sites.

## Install

1. Download this repository (Code → Download ZIP) and unzip it, or clone it.
2. Open `chrome://extensions` in Chrome, or `edge://extensions` in Microsoft Edge, and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.

V4 is installed separately from the Web Store version and does not update itself. Turn the Web Store IkaEasy off
so the two don't run at the same time. Settings from the Web Store version are not carried over.

## Bug reports

"Report an IkaEasy bug" in the game's left menu opens a new issue on
[GitHub](https://github.com/Ven7us/IkaEasy-V4/issues) with your text filled in. Nothing is sent until you submit it
there. The optional debug details (your cities, resources and troops) become part of the public issue.

## Credits

- IkaEasy was created by **Vlad Tansky** (https://github.com/vltansky/IkaEasy), versions up to v2.
- Version 3 (3.1.0.24) was developed by **ZigFreeD**, author of [ikalogs.ru](https://ikalogs.ru).
- V4 builds on that 3.1.0.24 release.

Saving battle reports uses **ikalogs.ru**, a third-party service run by ZigFreeD. It is not part of this project.

The original IkaEasy is MIT-licensed, see [LICENSE-IkaEasy-original.md](LICENSE-IkaEasy-original.md).

## Privacy

See [PRIVACY.md](PRIVACY.md).
