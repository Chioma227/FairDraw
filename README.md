# Fair Draw

A small web app for running random draws that everyone can trust: Secret Santa, peer reviewers, chores, presentation topics, prizes, or anything else where people need to be matched fairly. The draw is random, so nobody can accuse the organiser of picking favourites.

It is plain HTML, CSS and JavaScript. There is no backend, no build step and no libraries, and it works on phones and desktops.

## What it does

- **Two kinds of draw**
  - *People with each other*: one list. Everyone is matched with someone else on it, and is someone else's match exactly once (Secret Santa, peer review).
  - *People to items*: two lists. Each person is given something from the second list (tasks, topics, roles, prizes).
- **Your own wording.** Results read the way you set them up, e.g. "Chioma is Secret Santa for Emeka" or "Chioma is assigned Clean the kitchen".
- **Easy list entry.** Type or paste names (one per line, or separated by commas), or upload a CSV. Duplicates are flagged so you can make them unique.
- **Uneven lists handled fairly.** With more items than people, items are dealt out evenly. With more people than items, items are shared evenly. You can also choose "one item per person" and leave the extras unassigned.
- **Two ways to reveal**
  - *Private reveal*: pass the device around. Each person taps their name, confirms it's them, and sees only their own result on a sealed slip. Each name can be opened once. When everyone has looked, the organiser can show the full list to note it down.
  - *Show all at once*: every result on one screen, with **Copy results** and **Download CSV**.
- **Past draws.** Every finished draw is saved on the device and can be reopened later. If a finished draw is redrawn, the original stays on record, marked "Replaced by a redraw".
- **Nothing lost on refresh.** The current draw, including who has already looked, is saved in the browser.

## Using it

**On your own computer:** download or clone this repository and open `index.html` in any modern browser. Keep `index.html`, `styles.css` and `app.js` in the same folder.

**Online with GitHub Pages:**

1. In this repository, go to **Settings → Pages**.
2. Under *Build and deployment*, choose **Deploy from a branch**, then select `main` and `/ (root)`.
3. After a minute or two the app is live at `https://<your-username>.github.io/FairDraw/`.

Then follow the numbered steps on screen: **1 Setup → 2 Lists → 3 Reveal mode → Draw**.

### CSV format

Only the first column is read. A header row is skipped if it says `name`, `names`, `item`, `items`, `task` or `tasks` (any capitalisation), and blank rows are ignored. Files saved with semicolons (as Excel does in some regions) also work.

```csv
Tasks
Clean the kitchen
Vacuum the lounge
Take out the bins
```

## How the draw stays fair

All randomness comes from the browser's cryptographic generator (`crypto.getRandomValues`) through an unbiased Fisher–Yates shuffle. `Math.random` is never used.

- **People with each other:** everyone is shuffled into a single circle, and each person is matched with the next one round. This guarantees that nobody gets themselves, everyone gives and receives exactly once, and (with 3 or more people) no two people simply swap with each other. It never gets stuck the way "pick a random name from the hat" can when the last person is left with their own name.
- **People to items:** both lists are shuffled, then items are dealt round-robin, so per-person counts never differ by more than one. Who ends up with the extra is decided by the shuffle.

The short "Making matches" animation is just for show. The draw itself happens instantly.

## Privacy

Everything stays in the browser on the device you use. Nothing is sent anywhere. Draws and past draws are stored in `localStorage`, so:

- they are only on that device and browser, and clearing site data removes them;
- in private reveal mode the matches are hidden on screen, but someone who opens the browser's developer tools could find them in storage.

If storage is blocked (for example in some private-browsing modes), the app still works; it just won't remember anything after a refresh.

## Project files

| File | What it is |
| --- | --- |
| `index.html` | Page markup |
| `styles.css` | All styling |
| `app.js` | All behaviour. The pure draw functions sit at the top, between the `DRAW CORE` markers. |
| `test.js` | Tests for the draw functions |

## Tests

You need [Node.js](https://nodejs.org/) 18 or newer.

```sh
node test.js
```

The tests load the draw functions straight from `app.js` and check, among other things:

- 10,000 draws for every group size from 3 to 20: nobody matched with themselves, everyone appears exactly once on each side, and no two-way swaps;
- equal lists, more items than people, more people than items, and "one item per person": every item is assigned (or listed as unassigned), and counts differ by at most one;
- that results are evenly spread, that `Math.random` is never called, and that CSV parsing, duplicate detection and export work.

A full run takes under a minute.
