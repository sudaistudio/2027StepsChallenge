# Developer guide

How the 2027 Step Challenge app is built, how to change it, and how to open it inside another app. For what the app does and how to run it, start with [README.md](README.md).

**Demo link:** https://youmatter-steps.netlify.app/j/1aadd2ad8aff

Addresses below are written as `<app address>`. The organiser passcode and the sign-in secret are private and are not in this repository.

## Contents

1. [How it is built](#1-how-it-is-built)
2. [Requests and keys](#2-requests-and-keys)
3. [API for the employee page](#3-api-for-the-employee-page)
4. [Live updates](#4-live-updates)
5. [API for the organiser page](#5-api-for-the-organiser-page)
6. [Data](#6-data)
7. [Rules the server enforces](#7-rules-the-server-enforces)
8. [Opening it from the YouMatter app](#8-opening-it-from-the-youmatter-app)
9. [Brand](#9-brand)
10. [Size and limits](#10-size-and-limits)
11. [Changing things](#11-changing-things)
12. [Tests and deploy](#12-tests-and-deploy)

## 1. How it is built

```mermaid
flowchart LR
  subgraph YM[YouMatter]
    direction TB
    APP[YouMatter app<br>employee's phone] -->|who is logged in| YMS[YouMatter server<br>signs the employee number]
  end
  PAGE[Challenge page<br>in the app's web view]
  ADMIN[Organiser page<br>/admin, passcode, Excel]
  FRONT[Front door<br>public address]
  subgraph CF[Cloudflare]
    direction TB
    W[Worker, src/index.js<br>keys, sign-in, page files] --> B[Board Durable Object, src/board.js<br>rules, one request at a time] --> DB[(SQLite database<br>people, groups, steps)]
  end
  APP -->|opens the signed link /in| PAGE
  PAGE -->|pages and actions| FRONT
  ADMIN -->|/api/admin| FRONT
  FRONT --> W
  PAGE -.->|live updates, WebSocket| W
```

- **The front door is optional.** It is a proxy in front of the Worker, used where a network blocks the Worker's own address. It cannot carry a WebSocket, so live updates go straight to the Worker (`LIVE` in `public/app.js`).
- **YouMatter only vouches for who the person is.** The mobile number stays with YouMatter. The shared secret sits on the YouMatter server and on the Worker, nowhere else (see [section 8](#8-opening-it-from-the-youmatter-app)).
- **One Durable Object holds everything.** It handles one request at a time, which is why a person can never be booked twice. There is no other database and no queue.
- **No build step and no framework.** `public/` is plain HTML, CSS and JavaScript modules, served as they are.
- **No runtime libraries.** `public/xlsx.js` reads and writes Excel files itself. The only packages are `wrangler` and the two font packages the `.woff2` files were copied from.
- **`public/days.js` and `public/rank.js` are shared** by the server and both pages, so dates, the step cap and the cohort rule exist in one place.

## 2. Requests and keys

| Thing | Where it goes | Notes |
|---|---|---|
| `JOIN_KEY` | In the shared link, `/j/<JOIN_KEY>`, and in the `x-key` header of every employee API call | Anyone who has it can see names and form groups |
| `ADMIN_KEY` | `x-key` header of `/api/admin/*` | The organiser passcode. Never put it in a link |
| Device id | `x-client` header, 16 to 64 characters of `A–Z a–z 0–9 _ -` | Made by the page on first visit and kept in `localStorage` as `osc-id`. For a visitor who is not signed in, it is how the server knows whose picks and groups are whose |
| `SSO_SECRET` | Shared with the YouMatter server only | Signs the `/in` link and the session. See [section 8](#8-opening-it-from-the-youmatter-app) |
| Session | `x-me` header | Given by `/in` to a signed-in employee. When present and valid, the person's place on the list replaces the device id |

The keys and the secret are Worker secrets (`npx wrangler secret put …`). Locally they come from `.dev.vars`.

- A wrong key gives `401`. So does a missing or expired session when `LOGIN` is `required`, with `"signin": 1` in the body. A body that is too large gives `413` (20 KB for employees, 16 MB for the organiser).
- A refused action gives `409` with `{ "error": "<a sentence to show the person>", "state": … }`. Show `error` as it is.
- Every response carries `x-frame-options: DENY`, `x-robots-tag: noindex`, `referrer-policy: no-referrer` and `cache-control: no-cache`.

## 3. API for the employee page

All need `x-key: <JOIN_KEY>`. `state`, `live` and `act` also need `x-client`.

### `GET /api/people`

The whole list, sent once and again only when `roster` in the state changes. It is compact: functions (`depts`), job levels (`desigs`), locations and business units are written once, and each person points at them by position.

```json
{
  "roster": 7,
  "woman": 1,
  "depts": ["Finance", "Sales"],
  "desigs": ["Manager", "Vice President"],
  "locs": ["Corporate Office - B1", "Pune BO"],
  "bus": ["Finance & Accounts", "Distribution Sales"],
  "people": [[12, "Asha Rao", 0, 1, 0, 1, 2, 1, 0, "10234"]]
}
```

Each person is `[id, name, dept, desig, loc, sex, age, cohort, bu, emp]`. `dept` is the Current Function and `desig` the Job Level; the short names are from the first version of the list:

| Position | Meaning |
|---|---|
| `sex` | `1` woman, `2` man, `0` not known |
| `age` | Age band `0` to `3` (0 to 25, 26 to 35, 36 to 45, 46 and above), or `-1` |
| `cohort` | `1` Cohort 1 (VP & above), `0` Cohort 2 (AVP & below) |
| `bu` | Position in `bus`, the Business Unit |
| `emp` | The employee ID, so the page can search by it |

`woman` is `1` when the list has at least one woman, which switches the one-woman rule on. Mobile numbers, email addresses, ages and dates of birth are never in this response, or in any other response to an employee.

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
  "me": 12,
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
| `mine` | This visitor's three picks, by slot. For a signed-in person slot 0 is always themselves |
| `me` | The signed-in person, or `0` |
| `myGroups` | Groups this visitor formed, so they may undo them |

### `POST /api/act`

Body is one of:

| Body | What it does |
|---|---|
| `{ "do": "pick", "id": 12, "slot": 1 }` | Hold a person in slot 0, 1 or 2 (1 or 2 only for a signed-in person, whose own place is slot 0). Holds last 5 minutes after the last pick |
| `{ "do": "drop", "id": 12 }` | Release one pick |
| `{ "do": "clear" }` | Release all picks |
| `{ "do": "form" }` | Turn three picks into a group (for a signed-in person: themselves and two picks). Returns `{ "formed": <group number>, "state": … }` |
| `{ "do": "undo", "no": 4 }` | Undo a group this device formed |

Every answer includes the new `state`.

### `GET /api/scores`

Totals for everyone who has steps, with the 20,000 cap already applied.

```json
{
  "ids": [12, 40, 77],
  "all": { "days": 28, "t": [412000, 388120, 301554] },
  "streams": [{ "days": 10, "t": [181200, 169870, 130110] }]
}
```

`t[i]` is the total for `ids[i]`. `streams` has two entries, Stream 1 and Stream 2. `days` is how many days of that period have steps loaded; an average is `total ÷ days`.

### `GET /api/sample` and `GET /api/sample?stream=0..1`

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
| `roster` | `{ "people": [{ name, dept, desig, emp, loc, bu, email, mobile, age, gender }], "cats": { "<designation>": true } }` | Replace the employee list. `age` is a band `0` to `3`, `gender` is `"M"` or `"F"`. `cats` sets the cohort per designation, `true` for Cohort 1. People already in a group are kept. The answer adds `shared: [mobiles, emails]`, how many are on more than one person. The organiser view never lists mobile numbers or emails, only `contacts: { mobile, email }`, how many are on file |
| `steps` | `{ "rows": [{ emp, name, days: [[day, steps]] }], "more": false }` | Add or correct steps. `day` is days since 1 January 1970. Send large sheets in parts with `more: true` on all but the last |
| `sheet` | `{}` | Everything in `state`, plus `cells`: every stored step as `[person, day, steps]` |
| `nosteps` | `{}` | Delete all steps |
| `sample` | `{ "id": 12 }` | Choose the score-card person. `0` hides the card |
| `score` | `{ "id": 12, "stream": 1 }` | One person's ranks, for checking |
| `band` | `{ "desig": "Zonal Head", "senior": true }` | Move a designation to the other cohort |
| `open` | `{ "open": false }` | Close or reopen group forming. Closing releases all picks |
| `remove` | `{ "no": 4 }` | Remove one group |
| `group` | `{ "members": [12, 40, 77] }` to add, `{ "no": 4, "members": [12, 40, 91] }` to change | Add a group or replace its three members. Works when group forming is closed. Refused if anyone is in another group. If it mixes cohorts or has no woman, nothing is saved and the answer is `{ "warn": "…" }`; send again with `"force": true` to save anyway. Answers `{ "saved": <group number>, … }`. The person who formed a group keeps the right to undo it only while still a member |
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
    text dept "current function"
    text desig "job level"
    text emp "employee id"
    text loc "office location"
    text bu "business unit"
    text email "sign-in check only"
    text mobile "last 10 digits, sign-in check only"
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
| `people` | `id, ukey, name, dept, desig, emp, loc, bu, email, mobile` | `dept` is the Current Function, `desig` the Job Level, `bu` the Business Unit. `ukey` is `#<employee id>`, or name, function and job level when there is no ID. `email` (lower case) and `mobile` (last 10 digits) are read only by the sign-in check |
| `traits` | `person, age, gender` | Age band `0` to `3`, gender `M` or `F`. Either may be empty |
| `bands` | `desig, senior, byhand` | Cohort per job level. `byhand` is 1 when the organiser moved it on `/admin`; a later list upload then leaves it alone. Without a row, `isSenior()` in `public/rank.js` guesses from the title |
| `holds` | `person, cid, slot, exp` | Picks not yet confirmed. Swept when they expire |
| `groups` | `no, cid, at` | `cid` is the device that formed it |
| `members` | `person, no, slot` | `person` is the primary key: one group per person, enforced by the database |
| `steps` | `person, day, n` | The number as loaded, never capped |
| `meta` | `k, v` | `open`, `roster`, `steps`, `sample` |

To add a column, add an `ALTER TABLE` guarded by `PRAGMA table_info`, as done for `loc`. Do not edit the `CREATE TABLE` text alone: existing databases would not change.

Groups and their owners are also kept in memory (`board()`), so a tap does not re-read every row. Anything that changes groups outside `form` must set `this.mem = null`.

## 7. Rules the server enforces

The page shows these rules too, but only the server decides.

- **Group forming is from 1 to 10 January.** It closes by itself when 10 January ends in India (`FORM_END` in `public/days.js`). The organiser can close it earlier, or reopen it by hand afterwards.
- **Steps count from 11 January to 7 February,** in two streams: 11 to 20 January and 21 January to 7 February. Steps dated before 11 January are left out of every total.
- **A signed-in person is always the first member of the group they form.**
- **One group per person.** A person in a group, or held by another device, cannot be picked.
- **One cohort per group.** Checked at every pick and again at `form`.
- **One woman per group, while a woman in that cohort is still free.** The third pick is refused if it would make three people with no woman, and `form` checks again. When every woman of the cohort is in a group, all-men groups are allowed; if a group is undone and a woman becomes free, the rule is back. Someone whose gender is not known does not count as a woman.
- **20,000 steps a day at most** count for each person (`CAP` in `public/days.js`). Applied when totals are added up, so changing it needs no re-upload.
- **Only people in a group are ranked.** Equal totals share a rank.
- **Age is as on 31 December 2026.** The organiser page turns an age or a date of birth into a band; only the band is stored.
- **Steps must be whole days inside the challenge**, from 0 to 150,000. Others are skipped and reported.

## 8. Opening it from the YouMatter app

The YouMatter app already knows who is logged in: the mobile number is linked to an employee number. It hands that employee number to this app in a signed link. This app never sees the mobile number, a password or an OTP.

```mermaid
flowchart TB
  subgraph R1[1. Getting in]
    direction LR
    A[Log in<br>YouMatter, mobile number] --> B[Tap Step Challenge<br>YouMatter signs the link] --> C[Link checked<br>employees only] --> D[Page opens<br>signed in as you]
  end
  subgraph R2[2. Forming the group, 1 to 10 January]
    direction LR
    E[Tap Form group] --> F[Pick two teammates<br>you are already first] --> G[Rules checked<br>free, same cohort, one woman] --> H[Confirm<br>group gets its number]
  end
  subgraph R3[3. The challenge, 11 January to 7 February]
    direction LR
    I[Stream 1<br>11 to 20 January] --> J[Stream 2<br>21 January to 7 February] --> K[Dashboard<br>groups and ranks]
  end
  R1 --> R2 --> R3
```

Side exits, left out of the picture to keep it on one screen:

- **Link checked:** a link that did not come from the app, or is old, gets the page asking the person to open YouMatter. An employee number that is not on the challenge list is turned away.
- **Page opens:** someone already in a group skips row 2 and sees their group and the dashboard.
- **Tap Form group:** after 10 January group forming is closed and the page shows the dashboard only.
- **Rules checked:** if a pick breaks a rule, the person is told why and picks someone else.

### What the YouMatter server has to do

1. Keep one shared secret, `SSO_SECRET`, on the server only. Never ship it inside the mobile app.
2. When a logged-in user taps the Step Challenge, look up their employee number. If there is none, do not show the entry.
3. Build the link and open it in a web view:

```
https://<app address>/in?emp=<employee number>&exp=<unix seconds>&sig=<signature>
```

| Part | Value |
|---|---|
| `emp` | The employee number, exactly as in the Employee ID column of the challenge list (capital and small letters do not matter) |
| `exp` | When the link stops working, in seconds since 1 January 1970. Use now + 300 (5 minutes). More than an hour ahead is refused |
| `sig` | HMAC-SHA256 of the text `<emp>.<exp>` with `SSO_SECRET`, as 64 hex characters |

```js
// Node.js
import { createHmac } from 'node:crypto';
const exp = Math.floor(Date.now() / 1000) + 300;
const sig = createHmac('sha256', process.env.SSO_SECRET).update(`${emp}.${exp}`).digest('hex');
const link = `https://<app address>/in?emp=${encodeURIComponent(emp)}&exp=${exp}&sig=${sig}`;
```

```java
// Java
Mac mac = Mac.getInstance("HmacSHA256");
mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
String sig = HexFormat.of().formatHex(mac.doFinal((emp + "." + exp).getBytes(StandardCharsets.UTF_8)));
```

Make a new link every time the user taps; do not store or reuse one.

**By mobile number or email instead.** If YouMatter knows the person by the mobile number they logged in with, it can send `mobile=<number>` in place of `emp=`, signing `<mobile>.<exp>` the same way. The number is matched on its last 10 digits against the Primary Mobile column, so `+91` or spaces do not matter. `email=<official email>` works the same way against Official Email Id. Send exactly one of `emp`, `mobile` or `email`. A number or email that two people on the list share signs nobody in; the organiser page says how many such there are when a list is loaded.

### What this app does with it

- `/in` checks the signature and the expiry, then asks the board whether that employee number (or mobile number, or email) is on the list.
- If all is well it answers `302` to `/j/<JOIN_KEY>#s=<session>`. The session is `<person>.<expiry>.<signature>`, signed with the same secret, good for 60 days. The page keeps it in `localStorage` (`osc-me`), removes it from the address, and sends it as the `x-me` header (and as `m=` on the live connection).
- The Worker checks the session on every call and tells the board who it is. A visitor cannot name themselves: the `x-person` header the board trusts is removed from every incoming request.
- A wrong or old link gets the page `fromapp.html` with status `403`. An employee number that is not on the list gets `notstaff.html` with `403`.

### What a signed-in person can do

- **The first place in the group is theirs** and cannot be changed. They pick two teammates, so nobody can form a group they are not in.
- **Their cohort is fixed** by their own designation. The other cohort cannot be chosen.
- **One group each.** Once they are in a group, whether they formed it or a colleague added them, the Form group button is gone and they see the group.
- **Only the person who formed a group can undo it,** and only while group forming is open. A teammate who was added cannot leave by themselves; the organiser can remove the group on `/admin`.
- **The group follows the person, not the phone.** Logging in on another phone shows the same group.

### Settings

| Setting | Where | Meaning |
|---|---|---|
| `SSO_SECRET` | Worker secret (`npx wrangler secret put SSO_SECRET`), `.dev.vars` locally | The shared secret. Without it `/in` refuses everyone |
| `LOGIN` | `vars` in `wrangler.jsonc` | `optional`: the plain `/j/<JOIN_KEY>` link also works, with no sign-in, as before. `required`: every employee call needs a session, so the only way in is through YouMatter. Set `required` before launch |

The organiser page has **Try the YouMatter sign-in**: type an employee ID and the page opens as that person, through the same `/in` link, for testing without the app.

### Web view

| Setting | Android `WebView` | iOS `WKWebView` |
|---|---|---|
| JavaScript | `settings.javaScriptEnabled = true` | On by default |
| Local storage | `settings.domStorageEnabled = true` | On with the default, persistent `WKWebsiteDataStore`. Do not use `nonPersistent()` |
| WebSockets | Work by default | Work by default |

- **On logout,** clear the web view's data, so the next person to log in on that phone does not see the previous person's session. The next tap signs them in afresh.
- **Hosts to allow,** if the app restricts them: the page's host, and the Worker's own host for the WebSocket when the page is served through a proxy that cannot carry one (see `LIVE` in `public/app.js`). If the WebSocket is blocked the page still works, refreshing every 8 seconds.
- **Layout:** portrait, full height. The page handles the safe-area inset at the bottom. It has no links that leave the page; let the app's own back button close the web view.
- **Frames:** the page refuses to be shown inside an `<iframe>` on another site. To allow one site, replace `x-frame-options` in `src/index.js` with `content-security-policy: frame-ancestors https://<that site>`.
- **Check before release:** on both platforms, log in, form a group, close the app, open it again and see the group; then log in as someone else on the same phone and check they see their own name.

### Limits to know

- A sign-in link works for anyone who has it until it expires, so keep `exp` short and never show or log the link.
- The employee number travels in the link's address. Use HTTPS only (the app address is HTTPS) and keep it out of analytics.
- If the employee list is replaced and a person is no longer on it, their session stops working.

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
node test/signin.mjs --force  # the YouMatter sign-in: who gets in, and the signed-in person's rules
python3 test/scores.py      # every rank in every stream, and the 20,000 cap
npx wrangler deploy         # publish
```

All three tests **wipe the local data** and only ever talk to `127.0.0.1`. Run them before every deploy. A deploy closes open WebSockets; pages reconnect by themselves within a few seconds.

Never commit a real employee list, a step sheet or a key. `.gitignore` blocks `.xlsx` files other than the made-up samples, `.dev.vars` and the key files.
