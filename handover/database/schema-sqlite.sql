-- 2027 Step Challenge: the database as the app really uses it.
-- Engine: SQLite, inside one Cloudflare Durable Object ("Board").
-- YOU DO NOT NEED TO RUN THIS. The app creates these tables by itself the first time it starts
-- (see the constructor in src/board.js). This file is for reading, review and reporting.

CREATE TABLE IF NOT EXISTS people (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ukey   TEXT UNIQUE,          -- '#<employee id>' in lower case, or name|function|job level when there is no ID
  name   TEXT,                 -- Full Name
  dept   TEXT,                 -- Current Function
  desig  TEXT,                 -- Job Level
  emp    TEXT,                 -- Employee Id
  loc    TEXT DEFAULT '',      -- Office Location Code
  bu     TEXT DEFAULT '',      -- Business Unit
  email  TEXT DEFAULT '',      -- Official Email Id, lower case. Read only by the sign-in check
  mobile TEXT DEFAULT ''       -- Primary Mobile, last 10 digits. Read only by the sign-in check
);

CREATE TABLE IF NOT EXISTS traits (   -- one row per person
  person INTEGER PRIMARY KEY,         -- people.id
  age    INTEGER,                     -- age band: 0 = 0 to 25, 1 = 26 to 35, 2 = 36 to 45, 3 = 46 and above
  gender TEXT                         -- 'M' or 'F'
);

CREATE TABLE IF NOT EXISTS bands (    -- cohort for each job level
  desig  TEXT PRIMARY KEY,            -- job level in lower case
  senior INTEGER,                     -- 1 = Cohort 1 (VP & above), 0 = Cohort 2 (AVP & below)
  byhand INTEGER DEFAULT 0            -- 1 = set by the organiser on /admin; a later list upload leaves it alone
);

CREATE TABLE IF NOT EXISTS groups (
  no  INTEGER PRIMARY KEY AUTOINCREMENT,  -- the group number people see
  cid TEXT,                               -- who formed it: a device id, '@<people.id>' for a signed-in employee, or 'organiser'
  at  INTEGER                             -- when, in milliseconds since 1970 (UTC)
);

CREATE TABLE IF NOT EXISTS members (  -- three rows per group; a person can be in one group only
  person INTEGER PRIMARY KEY,         -- people.id
  no     INTEGER,                     -- groups.no
  slot   INTEGER                      -- 0, 1 or 2; slot 0 formed the group
);

CREATE TABLE IF NOT EXISTS holds (    -- names tapped but not yet confirmed; they expire after 5 minutes
  person INTEGER PRIMARY KEY,         -- people.id
  cid    TEXT,                        -- who is holding the name
  slot   INTEGER,
  exp    INTEGER,                     -- expiry, milliseconds since 1970
  UNIQUE (cid, slot)
);

CREATE TABLE IF NOT EXISTS steps (
  person INTEGER,                     -- people.id
  day    INTEGER,                     -- whole days since 1 January 1970 (11 January 2027 = 20829)
  n      INTEGER,                     -- steps as uploaded; totals count at most 20,000 a day
  PRIMARY KEY (person, day)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS meta (     -- a few counters and switches
  k TEXT PRIMARY KEY,
  v INTEGER
);
INSERT OR IGNORE INTO meta VALUES
  ('open', 1),    -- group forming: 0 closed, 1 open until the deadline, 2 reopened by hand after it
  ('roster', 1),  -- goes up each time the employee list changes
  ('steps', 1),   -- goes up each time steps change
  ('sample', 0);  -- people.id of the sample score card, 0 = none
