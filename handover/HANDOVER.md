# 2027 Step Challenge: handover to the tech team

Prepared 22 December 2026.

## 1. Read this first

You asked for a publish folder and an MS SQL database script. Before planning the deployment, please note how this app is built:

- **It is not a .NET or IIS application, and it does not use SQL Server.** It is a JavaScript app that runs on **Cloudflare Workers**. Its database is **SQLite, built into a Cloudflare Durable Object**. The two cannot be separated by a setting.
- **There is no database to install.** The app creates its own tables the first time it starts. No script has to be run.
- **The `publish` folder is deployed with one command** to a Cloudflare account. It cannot be copied onto an IIS or Windows server and run there.

So there are three ways forward. Please choose one:

| Option | What it means | Effort |
|---|---|---|
| A. Keep it where it is | The app is already live. Your team only builds the YouMatter sign-in link (section 6) | Smallest |
| B. Deploy it in your own Cloudflare account | Follow section 4 with the `publish` folder. Same app, your account, your address | About an hour, plus account set-up |
| C. Rebuild the server on your own stack with SQL Server | The pages in `publish/public` can be reused. The server (`publish/src`, about 500 lines) has to be rewritten, including the live updates. `database/schema-mssql.sql` is the starting schema | A development project, not a deployment |

## 2. What is in this pack

| Path | What it is |
|---|---|
| `HANDOVER.md` | This document |
| `publish/` | The complete deployable app |
| `publish/src/` | The server: `index.js` (routes, keys, sign-in) and `board.js` (all data and rules) |
| `publish/public/` | The pages, styles, fonts and logo, served as they are. No build step |
| `publish/wrangler.jsonc` | Deployment settings for Cloudflare |
| `publish/.dev.vars.example` | The three secrets the app needs, with placeholder values |
| `publish/front-door-netlify/` | Optional second address (section 5) |
| `publish/sample-100-employees.xlsx` | A made-up employee list in the exact template of the real one |
| `publish/test/` | Automated tests and a made-up step sheet |
| `database/schema-sqlite.sql` | The database exactly as the app uses it. For reading; it need not be run |
| `database/schema-mssql.sql` | The same tables written for SQL Server, for option C or for a reporting copy. The app does not use it, and it has not been run against a SQL Server |
| `docs/README.md` | What the app does, the dates, the upload templates |
| `docs/DEVELOPER.md` | Full technical guide: architecture, every API call, data model, rules, sign-in contract, limits |

**If you are reading this in the Git repository:** the repository itself is the `publish` folder. Wherever this document says `publish/`, read the top folder of the repository, and `docs/README.md` and `docs/DEVELOPER.md` are the two files at the top. Pull from the repository to get later changes.

**Not in this pack, on purpose:** the live link key, the organiser passcode, the sign-in secret and the real employee list. Ask the project owner for these separately, or create your own (section 4).

## 3. How it works, in short

```
Employee's phone ──> web address ──> Cloudflare Worker (src/index.js) ──> Durable Object "Board" (src/board.js)
   pages from public/                 checks the link key, the passcode        one object, one SQLite database,
                                      and the YouMatter sign-in                handles one request at a time
```

- One Durable Object holds everything and handles one request at a time. That is what stops a person being put in two groups.
- Employees get live updates over a WebSocket, with a slow refresh as backup.
- The organiser page is at `/admin`, behind a passcode. It uploads the employee list and the steps from Excel, edits groups and downloads the results as Excel.

## 4. Deploying it in your own Cloudflare account (option B)

You need: a Cloudflare account, Node.js 20 or later, and a computer with internet access.

1. Open a terminal in the `publish` folder and install the tools:
   ```
   npm install
   ```
2. Log in to Cloudflare:
   ```
   npx wrangler login
   ```
3. Set the three secrets. Choose your own long random values. Each command asks for the value:
   ```
   npx wrangler secret put JOIN_KEY
   npx wrangler secret put ADMIN_KEY
   npx wrangler secret put SSO_SECRET
   ```
   | Secret | What it is |
   |---|---|
   | `JOIN_KEY` | The ending of the employee link: `https://<address>/j/<JOIN_KEY>` |
   | `ADMIN_KEY` | The organiser passcode for `/admin` |
   | `SSO_SECRET` | Shared with the YouMatter server to sign the sign-in link. Use 64 random hex characters |
4. Deploy:
   ```
   npx wrangler deploy
   ```
   The command prints the address, like `https://step-challenge-teams.<your-subdomain>.workers.dev`. The database is created on the first request.
5. Open `https://<address>/admin`, enter the passcode, and upload the employee list (section 7).

To run it on a computer first: copy `.dev.vars.example` to `.dev.vars`, then `npm run dev` and open `http://127.0.0.1:8803/admin`.

**Plan and limits.** The real list has 8,103 people. Use the paid Workers plan for that load; the free plan's daily limits are too low. Size and limit figures are in `docs/DEVELOPER.md`, section 10.

**Settings to review before launch**

| Setting | Where | Now | Before launch |
|---|---|---|---|
| `LOGIN` | `vars` in `wrangler.jsonc` | `optional`: the plain link works without sign-in | Set to `required`, then deploy, so the only way in is through YouMatter |
| Dates | `public/days.js` | Group forming 1 to 10 January 2027; steps 11 January to 7 February 2027 in two streams | Change only if the calendar changes |
| Daily cap | `CAP` in `public/days.js` | 20,000 steps a person a day | |

## 5. The web address

- The office network was found to block `pages.dev` addresses. For that reason the present live app is reached through a second address on Netlify, which passes every request through to the Worker. `publish/front-door-netlify/netlify.toml` is that set-up; change the Worker address inside it if you use it.
- A cleaner choice in your own account is a **custom domain** on the Worker (for example a sub-domain of the company's own domain), added in the Cloudflare dashboard. Then no front door is needed.
- If the page address and the Worker address differ, check the `LIVE` line near the top of `public/app.js`: it decides where the live connection goes.

## 6. What the YouMatter team has to build

Only one thing: when a logged-in employee taps Step Challenge, the YouMatter **server** makes a signed link and the app opens it in a web view.

```
https://<address>/in?emp=<employee id>&exp=<unix seconds>&sig=<signature>
```

- `exp` is when the link stops working: now + 300 seconds. More than an hour ahead is refused.
- `sig` is HMAC-SHA256 of the text `<emp>.<exp>` with `SSO_SECRET`, as 64 hex characters.
- In place of `emp`, the link may carry `mobile=<number>` or `email=<official email>`, signed the same way. The mobile number is matched on its last 10 digits.
- The secret stays on the YouMatter server. It must never be put inside the mobile app.
- On logout, clear the web view's stored data, so the next user of that phone is not signed in as the last one.

Code samples in Node.js and Java, the full flow and the refusal pages are in `docs/DEVELOPER.md`, section 8. The organiser page has a "Try the YouMatter sign-in" box to test with one employee ID before the app side is ready.

## 7. Data

**Nothing is loaded by script. All data goes in through the organiser page.**

| Data | How it gets in | Template |
|---|---|---|
| Employee list | Upload the Excel file on `/admin`. Upload the whole list again for any later change; people already in a group stay in it | Headings: Employee Id, Full Name, Age as of 31-Dec, Gender, Job Level, Category, Business Unit, Current Function, Office Location Code, Official Email Id, Primary Mobile. See `publish/sample-100-employees.xlsx` |
| Steps | Download the step sheet on `/admin`, fill in the days, upload it. As often as needed | One row a person, one column a day |
| Groups | Formed by employees. The organiser can add, change or remove a group on `/admin` | |

**Getting data out:** the organiser page downloads Excel files with the group ranking, groups, members and the people not in a group, and the step sheet with every person's steps. That is also the only backup; download it regularly during the challenge. There is no direct database connection to a Durable Object.

**Personal data**

- Mobile numbers and email addresses are stored for the sign-in check only. They are never sent to any page, and are not in the Excel downloads.
- Anyone with the employee link can see names, employee IDs, gender, age band, job level, business unit, function, office location and steps. Until `LOGIN` is `required`, treat the link as confidential.
- Only the age band is stored, not the age.

**Moving from the present live app to a new deployment:** upload the same employee list on the new `/admin`. Groups cannot be imported in bulk; the organiser page adds them one at a time. The groups and steps on the present live app are demonstration data only, so there is nothing real to move as of today.

## 8. Before launch

1. Delete the demonstration data on `/admin`: "Delete all steps" and "Delete all groups".
2. Set `LOGIN` to `required` and deploy.
3. Test the sign-in from inside the real YouMatter app, on Android and iPhone. This has not been done yet.
4. Check the cohorts on `/admin`. A job level can be moved to the other cohort with one tap, and stays there when the list is uploaded again.
5. Confirm the Cloudflare plan and decide the web address.
6. Agree who downloads the Excel backup, and how often.

## 9. Tests

With the app running on a computer (`npm run dev`):

```
node test/live.mjs --force
node test/signin.mjs --force
python3 test/scores.py
```

They replace the list and delete all groups on the server they point at, so they only run against `127.0.0.1`. `scores.py` needs Python 3 with `openpyxl`. `signin.mjs` and `scores.py` expect the local values `JOIN_KEY=localtest`, `ADMIN_KEY=local-admin` and the `SSO_SECRET` from your `.dev.vars`; see the top of each file.

## 10. Known gaps

- Not yet tested inside the YouMatter app or any native web view.
- Through the Netlify front door, the signed link's query text stays in the address bar for a moment before the page removes it.
- The logo was redrawn from images; replace `public/logo.svg` with the official file when available.
- No automatic backup: the Excel downloads are the backup.
