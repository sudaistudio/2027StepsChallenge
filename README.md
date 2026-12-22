# 2027 Step Challenge

A web app for an employee step challenge. People open one link, form groups of three by tapping names, and then follow their group's steps and ranks. Everyone's screen updates live. There is no password and no dropdown: the page opens from the YouMatter app, which tells it which employee is logged in.

| Home | Score card | Group dashboard |
|---|---|---|
| ![Home page with the group-forming dates, the Form group button and the two streams](docs/home.jpg) | ![Score card with group rank and individual ranks](docs/scorecard.jpg) | ![Groups ranked by total steps, with one group opened](docs/dashboard.jpg) |

All names and steps in the pictures and sample files are made up.

**Demo link:** https://youmatter-steps.netlify.app/j/1aadd2ad8aff

Developers: see [DEVELOPER.md](DEVELOPER.md) for the API, the data, the rules, the brand tokens and how to open the app inside a mobile app.

Taking the app over or deploying it yourself: start with [handover/HANDOVER.md](handover/HANDOVER.md). The database scripts are in [handover/database](handover/database).

## What it does

**For employees**
- **Form a group:** tap Form group, choose the cohort, then find people by typing a name or an employee ID, or by filtering on Gender, Age band, Business unit, Current function, Office location and Job level. People already in a group are shown in a different colour.
- **Two cohorts:** Cohort 1 (VP & above) and Cohort 2 (AVP & below), taken from the list's Category column. A group cannot mix them.
- **One woman in every group:** once two people are picked without a woman, only women can take the last place, and the server refuses a group without one. When every woman in a cohort is in a group, the people left in that cohort may form all-men groups.
- **Office location:** Corporate Office locations are listed first, then the rest in alphabetical order.
- **No duplicate booking:** a person can be in one group only. The server handles one tap at a time, so two people can never take the same name.
- **Opened from the YouMatter app:** the app tells the page which employee is logged in. That person is always the first member of the group and adds two teammates. People who are not on the employee list cannot get in. See [DEVELOPER.md](DEVELOPER.md#8-opening-it-from-the-youmatter-app).
- **Streams:** tap Stream 1, Stream 2 or All Streams, and every score below changes to match.
- **Group dashboard:** groups ranked by steps, with total steps and average per day. Tap a group to see each member.
- **Score card:** one example person's rank among everyone, in their age group, among men or women, and in the two combined. Tap a rank to see all the names.

| What | Dates |
|---|---|
| Group forming | 1 to 10 January 2027 (closes by itself at the end of 10 January) |
| Stream 1 | 11 to 20 January 2027 |
| Stream 2 | 21 January to 7 February 2027 |
| All Streams | 11 January to 7 February 2027 |

**For the organiser** (`/admin`, with a passcode)
- Upload the employee list.
- Download a step sheet, fill it in and upload it, as often as needed.
- Add a group, change who is in a group, or remove one, at any time, including after group forming has closed. A person can still be in one group only; the cohort and one-woman rules give a warning the organiser can go past.
- Find a group by its number, a member's name or an employee ID.
- Close or reopen group forming, and move a designation to the other cohort.
- Download the groups, members, steps and ranking as Excel.

## Files to upload

**Employee list** (`.xlsx`, `.csv`, or pasted from Excel). [sample-100-employees.xlsx](sample-100-employees.xlsx) can be used as a template.

| Column | Needed? | Notes |
|---|---|---|
| Employee Id | Recommended | Matches people to their steps and to the YouMatter sign-in. Employees can search by it |
| Full Name | Yes | |
| Age as of 31-Dec | For the age filter and age ranks | Age is as on 31 December 2026 (a date of birth or an age band also works). Only the band is stored: 0 to 25, 26 to 35, 36 to 45, 46 and above |
| Gender | For the gender filter, the one-woman rule and the men and women ranks | The one-woman rule switches on when the list has at least one woman in it |
| Job Level | Yes | A filter. "Designation" as a heading also works. Sets the cohort when there is no Category column |
| Category | Optional | "VP & Above" or anything else. When present it decides each job level's cohort |
| Business Unit | For the business unit filter | |
| Current Function | Yes | A filter. "Department" as a heading also works |
| Office Location Code | For the location filter | |
| Official Email Id | For sign-in checks | Kept on the server only. Never sent to employees, never shown on the organiser page or in its Excel downloads |
| Primary Mobile | For sign-in checks | As for email. Compared on the last 10 digits |

These are the headings of the final employee list, in its order. To add, remove or correct people later, upload the whole list again on the organiser page: people already in a group stay in it. Other columns are ignored and never leave the organiser's browser. The list can hold up to 20,000 people.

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
node test/signin.mjs
python3 test/scores.py
```

- `npm test` has a crowd of people picking names at once, and checks that nobody ends up in two groups.
- `test/signin.mjs` checks the YouMatter sign-in: bad and old links are refused, people not on the list are turned away, and the signed-in person is always the first member.
- `test/scores.py` checks every rank in every stream against a separate calculation. It needs `pip install openpyxl`.

All are for your own computer only and **wipe the local data**. `npm test` refuses to run if groups already exist, unless you add `-- --force`.

## How it behaves

- A tapped name is held for 5 minutes after the last tap, then released.
- Whoever forms a group can undo it from the same browser until steps are loaded or group forming is closed. The organiser can remove any group.
- Only people in a group are ranked. Equal totals share a rank.
- At most 20,000 steps a day count for each person (`CAP` in `public/days.js`). The number that was loaded is kept as it is, and appears unchanged in the step sheet.
- An average divides by the days loaded so far in the chosen stream, so everyone is divided by the same number.
- Uploading a new employee list never disturbs people already in a group. It also hides the example score card, so a real person's age group is not shown by accident.
- If a network blocks live connections, the page refreshes every 8 seconds instead.

## Privacy

- Anyone with the link can see names, employee IDs, business units, functions, job levels, office locations and steps. Share it only with the people taking part.
- Gender and age band are sent to the page so that people can filter by them, so anyone with the link can work them out for any name.
- Opened from the YouMatter app, a person is signed in as themselves and cannot pick another name as "You". The plain link without a sign-in still lets a person pick any name as "You" until `LOGIN` is set to `required` (see DEVELOPER.md, section 8).
- Mobile numbers and email addresses stay on the server, for checking who is signing in. They are never sent to employees, and the organiser page shows only how many are on file. Ages and dates of birth are never sent to employees either; only the age band is.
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
| `DEVELOPER.md` | Developer guide |
| `public/xlsx.js` | Reads and writes Excel files, with no library |
| `test/` | Tests and sample data |
| `tools/make_logo.py` | Draws the You Matter logo files |
| `wrangler.jsonc` | Cloudflare settings |

To change the dates, edit `STREAMS` in `public/days.js` and the matching text in `public/index.html`.

Design follows *You Matter Brand Book v2*: wellness green `#2F6841`, highlight yellow `#F5D04C`, peach `#F5C3B0`, mint `#C5DCC9`. Typefaces: Mulish and Poppins (both SIL Open Font License).
