# Developer guide

How the 2027 Step Challenge app is built, how to change it, and how to open it inside another app. For what the app does and how to run it, start with [README.md](README.md).

Addresses below are written as `<app address>`. The real address, the link ending and the passcode are private and are not in this repository.

## Contents

1. [How it is built](#1-how-it-is-built)
2. [Requests and keys](#2-requests-and-keys)
3. [API for the employee page](#3-api-for-the-employee-page)
4. [Live updates](#4-live-updates)
5. [API for the organiser page](#5-api-for-the-organiser-page)
6. [Data](#6-data)
7. [Rules the server enforces](#7-rules-the-server-enforces)
8. [Opening it inside a mobile app](#8-opening-it-inside-a-mobile-app)
9. [Brand](#9-brand)
10. [Size and limits](#10-size-and-limits)
11. [Changing things](#11-changing-things)
12. [Tests and deploy](#12-tests-and-deploy)

## 1. How it is built

```
Browser or web view
   │  pages, scripts, fonts        GET /j/<JOIN_KEY>, /admin, /app.js …
   │  actions                      POST /api/act, /api/admin/<action>
   │  live updates                 WebSocket /api/live
   ▼
Cloudflare Worker  (src/index.js)  checks the key, serves files from public/
   ▼
Durable Object "Board"  (src/board.js)  one instance, with its own SQLite database
```

- **One Durable Object holds everything.** It handles one request at a time, which is why a person can never be booked twice. There is no other database and no queue.
- **No build step and no framework.** `public/` is plain HTML, CSS and JavaScript modules, served as they are.
- **No runtime libraries.** `public/xlsx.js` reads and writes Excel files itself. The only packages are `wrangler` and the two font packages the `.woff2` files were copied from.
- **`public/days.js` and `public/rank.js` are shared** by the server and both pages, so dates, the step cap and the cohort rule exist in one place.

## 2. Requests and keys

| Thing | Where it goes | Notes |
|---|---|---|
| `JOIN_KEY` | In the shared link, `/j/<JOIN_KEY>`, and in the `x-key` header of every employee API call | Anyone who has it can see names and form groups |
| `ADMIN_KEY` | `x-key` header of `/api/admin/*` | The organiser passcode. Never put it in a link |
| Device id | `x-client` header, 16 to 64 characters of `A–Z a–z 0–9 _ -` | Made by the page on first visit and kept in `localStorage` as `osc-id`. It is how the server knows whose picks and groups are whose |

Both keys are Worker secrets (`npx wrangler secret put …`). Locally they come from `.dev.vars`.

- A wrong key gives `401`. A body that is too large gives `413` (20 KB for employees, 16 MB for the organiser).
- A refused action gives `409` with `{ "error": "<a sentence to show the person>", "state": … }`. Show `error` as it is.
- Every response carries `x-frame-options: DENY`, `x-robots-tag: noindex`, `referrer-policy: no-referrer` and `cache-control: no-cache`.

## 3. API for the employee page

All need `x-key: <JOIN_KEY>`. `state`, `live` and `act` also need `x-client`.

### `GET /api/people`

The whole list, sent once and again only when `roster` in the state changes. It is compact: departments, designations and locations are written once, and each person points at them by position.

```json
{
  "roster": 7,
  "woman": 1,
  "depts": ["Finance", "Sales"],
  "desigs": ["Manager", "Vice President"],
  "locs": ["Corporate Office - B1", "Pune BO"],
  "people": [[12, "Asha Rao", 0, 1, 0, 1, 2, 1]]
}
```

Each person is `[id, name, dept, desig, loc, sex, age, cohort]`:

| Position | Meaning |
|---|---|
| `sex` | `1` woman, `2` man, `0` not known |
| `age` | Age band `0` to `3` (0 to 25, 26 to 35, 36 to 45, 46 and above), or `-1` |
| `cohort` | `1` Cohort 1 (VP & above), `0` Cohort 2 (AVP & below) |

`woman` is `1` when the list has at least one woman, which switches the one-woman rule on. Employee IDs, ages, dates of birth and email addresses are never in this response.

### `GET /api/state`

What this device sees now.

```json
{
  "v": 1797568000123,
  "open": 1,
  "roster": 7,
  "steps": 3,
  "groups": [[1, 12, 40, 77]],
  "held": [55, 91],
  "mine": [12, null, null],
  "myGroups": [1]
}
```

| Field | Meaning |
|---|---|
| `v` | Version. Ignore anything older than what you already have |
| `open` | `1` while group forming is open |
| `roster`, `steps` | Counters. When one changes, fetch `/api/people` or `/api/scores` again. `steps` is `0` when no steps are loaded |
| `groups` | Each is `[group number, person, person, person]` |
| `held` | People being picked by someone else right now |
| `mine` | This device's three picks, by slot |
| `myGroups` | Groups this device formed, so it may undo them |

### `POST /api/act`

Body is one of:

| Body | What it does |
|---|---|
| `{ "do": "pick", "id": 12, "slot": 0 }` | Hold a person in slot 0, 1 or 2. Holds last 5 minutes after the device's last pick |
| `{ "do": "drop", "id": 12 }` | Release one pick |
| `{ "do": "clear" }` | Release all picks |
| `{ "do": "form" }` | Turn three picks into a group. Returns `{ "formed": <group number>, "state": … }` |
| `{ "do": "undo", "no": 4 }` | Undo a group this device formed |

Every answer includes the new `state`.

### `GET /api/scores`

Totals for everyone who has steps, with the 20,000 cap already applied.

```json
{
  "ids": [12, 40, 77],
  "all": { "days": 39, "t": [412000, 388120, 301554] },
  "streams": [{ "days": 10, "t": [101200, 99870, 80110] }]
}
```

`t[i]` is the total for `ids[i]`. `streams` has four entries, Stream 1 to 4. `days` is how many days of that period have steps loaded; an average is `total ÷ days`.

### `GET /api/sample` and `GET /api/sample?stream=0..3`

The score card for the one person the organiser has chosen, or `null`. Holds `total`, `days`, and `all`, `age`, `sex`, `both`, each `{ label, rank, of, top, list }`. `list` is the top 100 as `[id, total, rank]`, plus that person if they are further down.

## 4. Live updates

`GET /api/live?k=<JOIN_KEY>&c=<device id>` upgrades to a WebSocket.

1. The first message is the whole state, as in `/api/state`.
2. After that the server sends only what changed:

   ```json
   { "v": 1797568000456, "delta": 1, "open": 1, "roster": 7, "steps": 3,
     "ga": [[22, 5, 6, 7]], "gr": [9], "ha": [55], "hr": [91] }
   ```

   `ga` groups added, `gr` group numbers removed, `ha` people now held, `hr` people no longer held. Skip a delta whose `v` is not higher than yours.
3. A device whose own picks or groups changed also gets a whole state straight after the delta.
4. `{ "v": …, "reload": 1 }` means too much changed: call `/api/state`.

Send the text `ping` every 25 seconds; the server answers `pong`. If no socket can be opened, poll `/api/state` every 8 seconds. `public/app.js` (`apply`, `connect`) is the reference client.

## 5. API for the organiser page

`POST /api/admin/<action>` with `x-key: <ADMIN_KEY>` and a JSON body. Most answers are the whole organiser view: `open`, `joinKey`, `watching`, `days`, `groups` and `people` (with `emp`, `loc`, `age`, `gender`, `total`, `no`, `slot`, `senior`).

| Action | Body | What it does |
|---|---|---|
| `state` | `{}` | Read everything |
| `pulse` | `{}` | A few bytes that change when anything changes. Poll this, then call `state` |
| `roster` | `{ "people": [{ name, dept, desig, emp, loc, age, gender }], "cats": { "<designation>": true } }` | Replace the employee list. `age` is a band `0` to `3`, `gender` is `"M"` or `"F"`. `cats` sets the cohort per designation, `true` for Cohort 1. People already in a group are kept |
| `steps` | `{ "rows": [{ emp, name, days: [[day, steps]] }], "more": false }` | Add or correct steps. `day` is days since 1 January 1970. Send large sheets in parts with `more: true` on all but the last |
| `sheet` | `{}` | Everything in `state`, plus `cells`: every stored step as `[person, day, steps]` |
| `nosteps` | `{}` | Delete all steps |
| `sample` | `{ "id": 12 }` | Choose the score-card person. `0` hides the card |
| `score` | `{ "id": 12, "stream": 4 }` | One person's ranks, for checking |
| `band` | `{ "desig": "Zonal Head", "senior": true }` | Move a designation to the other cohort |
| `open` | `{ "open": false }` | Close or reopen group forming. Closing releases all picks |
| `remove` | `{ "no": 4 }` | Remove one group |
| `reset` | `{}` | Delete every group |

The organiser page turns the uploaded file into this shape in the browser (`toPeople` and `toSteps` in `public/admin.js`). Columns it does not use, such as email, never leave the browser.

## 6. Data

SQLite tables inside the Durable Object, created in the `Board` constructor.

```mermaid
erDiagram
  PEOPLE ||--o| TRAITS : "has"
  PEOPLE ||--o| MEMBERS : "is in"
  GROUPS ||--|{ MEMBERS : "has three"
  PEOPLE ||--o| HOLDS : "is being picked"
  PEOPLE ||--o{ STEPS : "walks"
  BANDS ||..o{ PEOPLE : "sets cohort by designation"
  PEOPLE {
    integer id PK
    text ukey UK "employee id, or name+dept+desig"
    text name
    text dept
    text desig
    text emp "employee id"
    text loc "office location"
  }
  TRAITS {
    integer person PK, FK
    integer age "band 0 to 3"
    text gender "M or F"
  }
  BANDS {
    text desig PK "lower case"
    integer senior "1 cohort 1, 0 cohort 2"
  }
  GROUPS {
    integer no PK "group number"
    text cid "device that formed it"
    integer at "time formed"
  }
  MEMBERS {
    integer person PK, FK "one group per person"
    integer no FK "group number"
    integer slot "0, 1 or 2"
  }
  HOLDS {
    integer person PK, FK
    text cid "device holding the pick"
    integer slot "unique with cid"
    integer exp "expiry time"
  }
  STEPS {
    integer person PK, FK
    integer day PK "days since 1 Jan 1970"
    integer n "steps as uploaded"
  }
  META {
    text k PK "open, roster, steps, sample"
    integer v
  }
```

The links are logical: the tables declare no `FOREIGN KEY` constraints, and the code keeps them consistent. `bands` is matched to `people` on the designation text, not on an id.

| Table | Columns | Notes |
|---|---|---|
| `people` | `id, ukey, name, dept, desig, emp, loc` | `ukey` is `#<employee id>`, or name, department and designation when there is no ID |
| `traits` | `person, age, gender` | Age band `0` to `3`, gender `M` or `F`. Either may be empty |
| `bands` | `desig, senior` | Cohort per designation. Without a row, `isSenior()` in `public/rank.js` guesses from the title |
| `holds` | `person, cid, slot, exp` | Picks not yet confirmed. Swept when they expire |
| `groups` | `no, cid, at` | `cid` is the device that formed it |
| `members` | `person, no, slot` | `person` is the primary key: one group per person, enforced by the database |
| `steps` | `person, day, n` | The number as loaded, never capped |
| `meta` | `k, v` | `open`, `roster`, `steps`, `sample` |

To add a column, add an `ALTER TABLE` guarded by `PRAGMA table_info`, as done for `loc`. Do not edit the `CREATE TABLE` text alone: existing databases would not change.

Groups and their owners are also kept in memory (`board()`), so a tap does not re-read every row. Anything that changes groups outside `form` must set `this.mem = null`.

## 7. Rules the server enforces

The page shows these rules too, but only the server decides.

- **One group per person.** A person in a group, or held by another device, cannot be picked.
- **One cohort per group.** Checked at every pick and again at `form`.
- **One woman per group, while a woman in that cohort is still free.** The third pick is refused if it would make three people with no woman, and `form` checks again. When every woman of the cohort is in a group, all-men groups are allowed; if a group is undone and a woman becomes free, the rule is back. Someone whose gender is not known does not count as a woman.
- **20,000 steps a day at most** count for each person (`CAP` in `public/days.js`). Applied when totals are added up, so changing it needs no re-upload.
- **Only people in a group are ranked.** Equal totals share a rank.
- **Age is as on 31 December 2026.** The organiser page turns an age or a date of birth into a band; only the band is stored.
- **Steps must be whole days inside the challenge**, from 0 to 150,000. Others are skipped and reported.

## 8. Opening it inside a mobile app

Open the employee link in a web view. Nothing needs to change in this app.

| Setting | Android `WebView` | iOS `WKWebView` |
|---|---|---|
| JavaScript | `settings.javaScriptEnabled = true` | On by default |
| Local storage | `settings.domStorageEnabled = true` | On with the default, persistent `WKWebsiteDataStore`. Do not use `nonPersistent()` |
| Keep storage between visits | Do not clear web view data on logout or update | Same |
| WebSockets | Work by default | Work by default |

- **Address:** `https://<app address>/j/<JOIN_KEY>`. Fetch it from your own server's config instead of hard-coding it, so the key can be changed without an app release.
- **Why storage matters:** the device id lives in `localStorage`. If it is lost, the person can no longer undo a group they formed, and their unconfirmed picks are released after 5 minutes.
- **Hosts to allow,** if the app restricts them: the page's host, and the Worker's own host for the WebSocket when the page is served through a proxy that cannot carry one (see `LIVE` in `public/app.js`). If the WebSocket is blocked the page still works, refreshing every 8 seconds.
- **Layout:** portrait, full height. The page handles the safe-area inset at the bottom. It has no links that leave the page; let the app's own back button close the web view.
- **Frames:** the page refuses to be shown inside an `<iframe>` on another site. To allow one site, replace `x-frame-options` in `src/index.js` with `content-security-policy: frame-ancestors https://<that site>`.
- **Check before release:** on both platforms, form a group, close the app, open it again and undo the group.

**There is no login.** A person can pick any name as "You". If the host app should fill in and lock the signed-in employee, that needs new work: a short-lived token signed by the app's server, checked in `src/index.js`, and a first slot the page fills by itself. None of that exists today.

## 9. Brand

The pages follow *You Matter Brand Book v2* (YM-BB-02).

| Token | Value | Used for |
|---|---|---|
| Wellness green | `#2F6841`, gradient down to `#1E4530` | Background |
| Highlight yellow | `#F5D04C` | Main buttons, the one highlighted word, first place |
| White | `#FFFFFF` | Text on green |
| Peach | `#F5C3B0` | Second place, notices, names being picked |
| Mint | `#C5DCC9` | Selected and "your pick" states, third place |
| Ink | `#16241C` | Text on yellow, peach, mint and white |

- **Type:** Mulish 900 for headlines, numbers and main buttons, Mulish 700 for sub-heads; Poppins 400, 500, 600 for everything else. Both are under the SIL Open Font License and are served from `public/`, not from a font service.
- **Logo:** `public/logo.svg` in its own colours, inside a white circle at top-right, at least 96 px. Never recolour it. `logo-white.svg` is no longer used.
- **Motion:** `--ease: cubic-bezier(.22, 1, .36, 1)`. Things fade and settle in; nothing bounces or pulses. All motion stops under `prefers-reduced-motion`.
- **Accessibility:** body text 16 px, smallest text 13 px, tap targets 44 px or more, and 4.5:1 contrast for body text. Two things were tuned for that last point: the gradient starts at `#356F45`, a little darker than the book's `#4F8A5E`, and mint is used as a light tint with a mint border when white text sits on it.

Colours are CSS variables at the top of `public/app.css` (employee page) and `public/style.css` (organiser page). The opening animation's colours are constants at the top of `public/fx.js`.

## 10. Size and limits

Checked on a developer machine with a list of 8,103 people: 2,647 groups formed, every person placed once, and 316,000 step values loaded.

| Thing | Limit or size |
|---|---|
| People in a list | 20,000 |
| `/api/people` for 8,103 people | About 1 MB, about 110 KB compressed |
| State with 2,647 groups | About 65 KB, sent with every action answer |
| Names shown at once | 60, then "Show more names" |
| Groups shown at once | 30, then "Show more groups" |
| Names in a rank list | Top 100 |
| Step upload | Sent 500 people at a time |

Cloudflare's free plan allows 100,000 Worker requests a day, and every page file here goes through the Worker. A few thousand people opening the page in one day will pass that, so use the paid Workers plan for a large roll-out.

## 11. Changing things

| To change | Edit |
|---|---|
| Stream dates or length | `STREAMS` in `public/days.js`, and the matching text in `public/index.html` |
| The daily step cap | `CAP` in `public/days.js` |
| Age bands | `AGES` and `ageGroup` in `public/days.js` |
| Group size | `TEAM` in `src/board.js`. The page assumes three in its wording and tray |
| How long a pick is held | `HOLD_MS` in `src/board.js` |
| The filters and their order | `FILTERS` in `public/app.js`. A new one also needs the field in `/api/people` |
| Which headings the upload recognises | `HEADS` in `public/admin.js` |
| Cohort names | `drawFilters` in `public/app.js`, `BAND` in `public/admin.js`, and `public/admin.html` |
| The one-woman rule | `womanFree` and its two callers in `src/board.js`; `must` in `paint()` in `public/app.js` |

Conventions: two-space indent, ES modules, no dependencies, and messages written as plain sentences a person can act on. The server throws `Refuse` for anything the person did wrong; anything else is a bug and returns a 500.

## 12. Tests and deploy

```bash
npm run dev                 # local server on 127.0.0.1:8803
npm test -- --force         # crowd test: races, cohorts, the one-woman rule, live updates
python3 test/scores.py      # every rank in every stream, and the 20,000 cap
npx wrangler deploy         # publish
```

Both tests **wipe the local data** and only ever talk to `127.0.0.1`. Run both before every deploy. A deploy closes open WebSockets; pages reconnect by themselves within a few seconds.

Never commit a real employee list, a step sheet or a key. `.gitignore` blocks `.xlsx` files other than the made-up samples, `.dev.vars` and the key files.
