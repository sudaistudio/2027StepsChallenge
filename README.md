# 2027 Step Challenge

A web app for an employee step challenge. People open one link, form groups of three by tapping names, and then follow their group's steps and ranks. Everyone's screen updates live. There is no login and no dropdown.

| Home | Score card | Group dashboard |
|---|---|---|
| ![Home page with the countdown, the Form group button and the streams](docs/home.jpg) | ![Score card with group rank and individual ranks](docs/scorecard.jpg) | ![Groups ranked by total steps, with one group opened](docs/dashboard.jpg) |

All names and steps in the pictures and sample files are made up.

## What it does

**For employees**
- **Form a group:** tap Form group, then Department, Designation and Name. People already in a group are shown in a different colour.
- **Two categories:** VP and above, and below VP. A group cannot mix them.
- **Streams:** tap Stream 1, 2, 3, 4 or All Streams, and every score below changes to match.
- **Group dashboard:** groups ranked by steps, with total steps and average per day. Tap a group to see each member.
- **Score card:** one example person's rank among everyone, in their age group, among men or women, and in the two combined. Tap a rank to see all the names.

| Stream | Dates |
|---|---|
| Stream 1 | 1 to 10 January 2027 |
| Stream 2 | 11 to 20 January 2027 |
| Stream 3 | 21 to 31 January 2027 |
| Stream 4 | 1 to 8 February 2027 |
| All Streams | 1 January to 8 February 2027 |

**For the organiser** (`/admin`, with a passcode)
- Upload the employee list.
- Download a step sheet, fill it in and upload it, as often as needed.
- See and remove groups, close or reopen group forming, and move a designation to the other category.
- Download the groups, members, steps and ranking as Excel.

## Files to upload

**Employee list** (`.xlsx`, `.csv`, or pasted from Excel). [sample-100-employees.xlsx](sample-100-employees.xlsx) can be used as a template.

| Column | Needed? | Notes |
|---|---|---|
| Name | Yes | |
| Department | Yes | |
| Designation | Yes | Sets the category: VP and above, or below VP |
| Employee ID | Recommended | Matches people to their steps. Appears only in the organiser's Excel download |
| Age, Date of birth or Age group | For age ranks | Only the age group is stored: 0 to 25, 26 to 35, 36 to 45, 46 and above |
| Gender | For men and women ranks | |

**Steps:** use the step sheet from the organiser page (one row per person, one column per day). A list with the columns Employee ID, Date and Steps also works.

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.19 or later.

```bash
git clone https://github.com/sudaistudio/2027StepsChallenge.git
cd 2027StepsChallenge
npm install
cp .dev.vars.example .dev.vars
npm run dev
```

- Employee page: http://127.0.0.1:8803/j/localtest
- Organiser page: http://127.0.0.1:8803/admin (passcode `local-admin`)

Start on the organiser page: upload `sample-100-employees.xlsx`, then `test/sample-steps.xlsx` under Steps.

## Put it online

The app runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/) with one SQLite Durable Object for the data.

```bash
npx wrangler login
npx wrangler deploy
npx wrangler secret put JOIN_KEY
npx wrangler secret put ADMIN_KEY
```

Use long random values for both keys.

- `JOIN_KEY` is part of the link you share: `https://<your address>/j/<JOIN_KEY>`. Changing it stops the old link working.
- `ADMIN_KEY` is the organiser's passcode.

`address-netlify/` is optional. It is a small Netlify site that gives the app a tidier address. If you deploy your own copy, put your Worker's address in `address-netlify/netlify.toml` and in `LIVE` in `public/app.js`.

## Tests

With `npm run dev` running:

```bash
npm test
python3 test/scores.py
```

- `npm test` has a crowd of people picking names at once, and checks that nobody ends up in two groups.
- `test/scores.py` checks every rank in every stream against a separate calculation. It needs `pip install openpyxl`.

Both are for your own computer only and **wipe the local data**. `npm test` refuses to run if groups already exist, unless you add `-- --force`.

## How it behaves

- A tapped name is held for 5 minutes after the last tap, then released.
- Whoever forms a group can undo it from the same browser until steps are loaded or group forming is closed. The organiser can remove any group.
- Only people in a group are ranked. Equal totals share a rank.
- An average divides by the days loaded so far in the chosen stream, so everyone is divided by the same number.
- Uploading a new employee list never disturbs people already in a group. It also hides the example score card, so a real person's age group is not shown by accident.
- If a network blocks live connections, the page refreshes every 8 seconds instead.

## Privacy

- Anyone with the link can see names, departments, designations and steps. Share it only with the people taking part.
- There is no login, so a person can pick any name as "You".
- Age group and gender are not shown, except for the one person on the example score card and the names in that person's categories.
- **Never commit a real employee list, step sheet or key to this repository.** `.gitignore` blocks `.xlsx` files (except the made-up samples) and the key files.

## What is where

| Path | What it is |
|---|---|
| `src/index.js` | Addresses, link and passcode checks |
| `src/board.js` | The data: people, groups, steps and ranks |
| `public/index.html`, `app.js`, `app.css` | Employee page |
| `public/fx.js` | Opening animation and motion. Still when a device asks for reduced motion |
| `public/admin.html`, `admin.js`, `style.css` | Organiser page |
| `public/days.js` | Stream dates and age groups |
| `public/rank.js` | Order of designations, and which are VP and above |
| `public/xlsx.js` | Reads and writes Excel files, with no library |
| `test/` | Tests and sample data |
| `tools/make_logo.py` | Draws the You Matter logo files |
| `wrangler.jsonc` | Cloudflare settings |

To change the dates, edit `STREAMS` in `public/days.js` and the matching text in `public/index.html`.

Colours: coral `#e8998d`, sage `#81a684`. Typeface: Poppins (SIL Open Font License).
