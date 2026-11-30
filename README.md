# TQ Tennis Player Lookup

A Chrome extension (side panel) for looking up tennis players on **Tennis Québec's tournament site** (tq.tournamentsoftware.com, powered by Tournament Software).

Enter a player's **name** or **member ID** and get their national rankings, career record, full match history and head-to-head results in one view — without clicking through the site's profile tabs yourself.

> **Unofficial tool.** Not affiliated with Tennis Québec or Tournament Software. All data comes from the public website and belongs to its operators.

## Features

- **Search by name or member ID** — the site's own fuzzy matching handles partial names; if several players match, a picker shows member ID and club so you can choose the right person.
- **Player card** — Tennis Canada national rankings by age category (with points and ranking week), career and current-year singles/doubles records, recent-form indicators, and titles & finals.
- **Match history** — every recorded match grouped by tournament, with scores, rounds and dates, plus a year filter. Walkovers/retirements are flagged and excluded from the win–loss summary, matching the site's official counting.
- **Head-to-head** — type an opponent's name or member ID, or click any opponent in the list, to see the full head-to-head record.
- **Opponents table** — every opponent faced, sorted by number of meetings.
- Long lists are paginated ("show more"), so long careers stay readable.

## How it works

The extension runs entirely in your browser. When you search, it fetches the player's public pages from `tq.tournamentsoftware.com` (profile, rankings, tournament history by year, head-to-head) and renders them in the side panel. There is no server, no account, and no analytics — and the extension stores nothing: close the panel and nothing is kept.

## Install

**From the Chrome Web Store:** *(listing in preparation)*

**Load unpacked (developer mode):**

1. Download or clone this repository and unzip if needed.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Click the extension's toolbar icon — the lookup opens in the side panel.

## Usage notes

- Players are registered under their official names (often French spelling); partial names work — the site returns near matches for you to pick from.
- Match history loads across all years on the player's profile; the year filter narrows the list afterwards.
- Matches with no score (walkovers) count in neither the win nor the loss column, the same way the site itself counts them.

## Tech

Manifest V3, plain JavaScript — no build step, no dependencies. Permissions: `sidePanel`, and host access to `tq.tournamentsoftware.com` only.

## Privacy

See `privacy.html` in this repository for the full privacy policy: the extension collects no personal data, transmits nothing anywhere except the public site it queries on your behalf, and stores nothing on your device.
