-- 2027 Step Challenge: the same tables written for Microsoft SQL Server.
--
-- IMPORTANT: THE APP DOES NOT USE SQL SERVER. It runs on Cloudflare Workers with its own built-in
-- SQLite database, and cannot be pointed at SQL Server by a setting. This script is provided because
-- it was asked for. Use it for either of these:
--   1. a reporting copy of the data (load the Excel downloads from the organiser page into it), or
--   2. the starting schema if your team rebuilds the server side on its own stack.
-- It has not been run against a SQL Server: review it before use.

CREATE TABLE dbo.People (
  Id       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_People PRIMARY KEY,
  UKey     NVARCHAR(400) NOT NULL CONSTRAINT UQ_People_UKey UNIQUE, -- '#<employee id>' in lower case
  Name     NVARCHAR(120) NOT NULL,                 -- Full Name
  Dept     NVARCHAR(120) NOT NULL,                 -- Current Function
  Desig    NVARCHAR(120) NOT NULL,                 -- Job Level
  Emp      NVARCHAR(120) NOT NULL CONSTRAINT DF_People_Emp DEFAULT '',   -- Employee Id
  Loc      NVARCHAR(120) NOT NULL CONSTRAINT DF_People_Loc DEFAULT '',   -- Office Location Code
  Bu       NVARCHAR(120) NOT NULL CONSTRAINT DF_People_Bu DEFAULT '',    -- Business Unit
  Email    NVARCHAR(120) NOT NULL CONSTRAINT DF_People_Email DEFAULT '', -- lower case; sign-in check only
  Mobile   VARCHAR(10)   NOT NULL CONSTRAINT DF_People_Mobile DEFAULT '' -- last 10 digits; sign-in check only
);
CREATE INDEX IX_People_Emp ON dbo.People (Emp);
CREATE INDEX IX_People_Mobile ON dbo.People (Mobile);
CREATE INDEX IX_People_Email ON dbo.People (Email);

CREATE TABLE dbo.Traits (
  Person INT NOT NULL CONSTRAINT PK_Traits PRIMARY KEY CONSTRAINT FK_Traits_People REFERENCES dbo.People (Id) ON DELETE CASCADE,
  Age    TINYINT NULL CONSTRAINT CK_Traits_Age CHECK (Age BETWEEN 0 AND 3), -- 0 = 0 to 25, 1 = 26 to 35, 2 = 36 to 45, 3 = 46 and above
  Gender CHAR(1) NULL CONSTRAINT CK_Traits_Gender CHECK (Gender IN ('M', 'F'))
);

CREATE TABLE dbo.Bands (
  Desig  NVARCHAR(120) NOT NULL CONSTRAINT PK_Bands PRIMARY KEY, -- job level in lower case
  Senior BIT NOT NULL,                                           -- 1 = Cohort 1 (VP & above), 0 = Cohort 2 (AVP & below)
  ByHand BIT NOT NULL CONSTRAINT DF_Bands_ByHand DEFAULT 0       -- 1 = set by the organiser; a list upload leaves it alone
);

CREATE TABLE dbo.Groups (
  No  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Groups PRIMARY KEY, -- the group number people see
  Cid NVARCHAR(64) NOT NULL,                                       -- device id, '@<People.Id>' or 'organiser'
  At  BIGINT NOT NULL                                              -- milliseconds since 1970 (UTC)
);

CREATE TABLE dbo.Members (
  Person INT NOT NULL CONSTRAINT PK_Members PRIMARY KEY CONSTRAINT FK_Members_People REFERENCES dbo.People (Id), -- one group per person
  No     INT NOT NULL CONSTRAINT FK_Members_Groups REFERENCES dbo.Groups (No) ON DELETE CASCADE,
  Slot   TINYINT NOT NULL CONSTRAINT CK_Members_Slot CHECK (Slot BETWEEN 0 AND 2),
  CONSTRAINT UQ_Members_No_Slot UNIQUE (No, Slot)
);

CREATE TABLE dbo.Holds (
  Person INT NOT NULL CONSTRAINT PK_Holds PRIMARY KEY CONSTRAINT FK_Holds_People REFERENCES dbo.People (Id) ON DELETE CASCADE,
  Cid    NVARCHAR(64) NOT NULL,
  Slot   TINYINT NOT NULL,
  Exp    BIGINT NOT NULL,                                          -- expiry, milliseconds since 1970
  CONSTRAINT UQ_Holds_Cid_Slot UNIQUE (Cid, Slot)
);

CREATE TABLE dbo.Steps (
  Person INT NOT NULL CONSTRAINT FK_Steps_People REFERENCES dbo.People (Id) ON DELETE CASCADE,
  Day    INT NOT NULL,                                             -- whole days since 1 January 1970 (11 January 2027 = 20829)
  N      INT NOT NULL,                                             -- steps as uploaded; totals count at most 20,000 a day
  CONSTRAINT PK_Steps PRIMARY KEY (Person, Day)
);

CREATE TABLE dbo.Meta (
  K VARCHAR(20) NOT NULL CONSTRAINT PK_Meta PRIMARY KEY,
  V BIGINT NOT NULL
);
INSERT INTO dbo.Meta (K, V) VALUES ('open', 1), ('roster', 1), ('steps', 1), ('sample', 0);
GO

-- Example report: group ranking for the whole challenge (11 January to 7 February 2027, at most 20,000 steps a day each)
-- SELECT m.No AS GroupNo, SUM(CASE WHEN s.N > 20000 THEN 20000 ELSE s.N END) AS TotalSteps
-- FROM dbo.Members m LEFT JOIN dbo.Steps s ON s.Person = m.Person AND s.Day BETWEEN 20829 AND 20856
-- GROUP BY m.No ORDER BY TotalSteps DESC;
