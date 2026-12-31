-- The teachers' app (E48): its own schema, in its own database.
--
-- Four ways in, and no fifth:
--
--   * `ainar_app`, the role every teacher's transaction runs as (store.ts,
--     `asTeacher`). It owns nothing, so row-level security holds for it, and it
--     sees rows of `ainar.user_id` only. With no user set it sees nothing.
--   * `ainar_student`, for one student in one class (`asStudent`). It sees the
--     title and the deadlines of that class, once let in, and its own words to
--     the assistant. No teacher's transaction can read those words.
--   * `ainar_page`, for one signed-in address on the students' site (`asReader`):
--     that student's own rows of the courses a harness sent, read only.
--   * the owner, for the few things that come before a person is known or that
--     they may not do to themself: accounts, joining, the allowance.
--
-- Telegram ids are TEXT: they outgrow 32 bits, and a driver may hand a bigint
-- back as a string or a number.

DO $$
DECLARE
  may TEXT := CASE WHEN current_setting('server_version_num')::int >= 160000 THEN 'SET' ELSE 'MEMBER' END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ainar_app') THEN
    CREATE ROLE ainar_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ainar_page') THEN
    CREATE ROLE ainar_page NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ainar_student') THEN
    CREATE ROLE ainar_student NOLOGIN;
  END IF;
  -- So that the login role may SET ROLE to them. Only when it cannot yet: a login
  -- that was given a role by someone else may not grant it.
  -- From 16 on, who creates a role is its member without being able to SET it.
  IF NOT pg_has_role(current_user, 'ainar_app', may) THEN
    EXECUTE format('GRANT ainar_app TO %I', current_user);
  END IF;
  IF NOT pg_has_role(current_user, 'ainar_page', may) THEN
    EXECUTE format('GRANT ainar_page TO %I', current_user);
  END IF;
  IF NOT pg_has_role(current_user, 'ainar_student', may) THEN
    EXECUTE format('GRANT ainar_student TO %I', current_user);
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS app;

CREATE TABLE IF NOT EXISTS app.teachers (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel        TEXT NOT NULL,
    person         TEXT NOT NULL,
    chat           TEXT NOT NULL,
    name           TEXT NOT NULL,
    timezone       TEXT NOT NULL DEFAULT 'Asia/Almaty',
    digest_hour    INTEGER DEFAULT 8 CHECK (digest_hour BETWEEN 0 AND 23),
    active_class   UUID,
    -- Set when the messenger says the teacher blocked the bot; cleared when they write.
    blocked_at     TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (channel, person)
);

CREATE TABLE IF NOT EXISTS app.invitations (
    code           TEXT PRIMARY KEY,
    monthly_tokens BIGINT NOT NULL CHECK (monthly_tokens >= 0),
    note           TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    used_at        TIMESTAMPTZ
);

-- The allowance. `balance` is always the sum of the teacher's ledger; both
-- change in one transaction. What a running call may cost is in reservations.
CREATE TABLE IF NOT EXISTS app.accounts (
    teacher_id     UUID PRIMARY KEY REFERENCES app.teachers(id) ON DELETE CASCADE,
    balance        BIGINT NOT NULL DEFAULT 0,
    monthly_tokens BIGINT NOT NULL CHECK (monthly_tokens >= 0)
);

CREATE TABLE IF NOT EXISTS app.ledger (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    teacher_id     UUID NOT NULL REFERENCES app.teachers(id) ON DELETE CASCADE,
    at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    tokens         BIGINT NOT NULL,
    kind           TEXT NOT NULL CHECK (kind IN ('refill', 'grant', 'use')),
    -- What makes an entry happen once: `refill:2026-12`.
    key            TEXT,
    model          TEXT,
    usage          JSONB,
    UNIQUE (teacher_id, key)
);

CREATE TABLE IF NOT EXISTS app.reservations (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    teacher_id     UUID NOT NULL REFERENCES app.teachers(id) ON DELETE CASCADE,
    tokens         BIGINT NOT NULL CHECK (tokens > 0),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app.classes (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    teacher_id     UUID NOT NULL REFERENCES app.teachers(id) ON DELETE CASCADE,
    title          TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
    -- The students' group chat, once the teacher linked it.
    group_chat     TEXT,
    -- The standing order: deadline reminders go out without a card each time.
    auto_remind    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (id, teacher_id)
);

CREATE TABLE IF NOT EXISTS app.students (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    teacher_id     UUID NOT NULL,
    class_id       UUID NOT NULL,
    name           TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    UNIQUE (class_id, name),
    -- Both columns: a student can never hang off another teacher's class.
    FOREIGN KEY (class_id, teacher_id) REFERENCES app.classes(id, teacher_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app.deadlines (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    teacher_id     UUID NOT NULL,
    class_id       UUID NOT NULL,
    title          TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    due_at         TIMESTAMPTZ NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (class_id, teacher_id) REFERENCES app.classes(id, teacher_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS deadlines_due ON app.deadlines (teacher_id, due_at);

-- A question with buttons. The nonce is all a button carries; what a tap does
-- is here, fixed when the card was shown, and done once.
CREATE TABLE IF NOT EXISTS app.cards (
    nonce          TEXT PRIMARY KEY,
    teacher_id     UUID NOT NULL REFERENCES app.teachers(id) ON DELETE CASCADE,
    action         JSONB NOT NULL,
    expires_at     TIMESTAMPTZ NOT NULL,
    used_at        TIMESTAMPTZ
);

-- What was already told, by key, so no fact is told twice.
CREATE TABLE IF NOT EXISTS app.told (
    teacher_id     UUID NOT NULL REFERENCES app.teachers(id) ON DELETE CASCADE,
    key            TEXT NOT NULL,
    at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (teacher_id, key)
);

-- The conversation with the assistant: words only, kept for a month.
CREATE TABLE IF NOT EXISTS app.turns (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    teacher_id     UUID NOT NULL REFERENCES app.teachers(id) ON DELETE CASCADE,
    at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    asked          TEXT NOT NULL,
    answered       TEXT NOT NULL
);

-- ------------------------------------------------------------ students (APP-14)
--
-- A table made before these columns gets them here: `init` is also the upgrade.

-- Set while a teacher answers a student: whom, what was asked, and until when.
ALTER TABLE app.teachers ADD COLUMN IF NOT EXISTS replying JSONB;
-- A teacher who opened a class link sees the bot as a student does, until /teacher.
ALTER TABLE app.teachers ADD COLUMN IF NOT EXISTS as_student BOOLEAN NOT NULL DEFAULT FALSE;

-- What a student types to join; NULL while the class is closed.
ALTER TABLE app.classes ADD COLUMN IF NOT EXISTS join_code TEXT UNIQUE;
-- An address here, once proved, lets a student in without the teacher.
ALTER TABLE app.classes ADD COLUMN IF NOT EXISTS email_domain TEXT;
-- Questions a day each student may put to the assistant; NULL is off.
ALTER TABLE app.classes ADD COLUMN IF NOT EXISTS helper_limit INTEGER CHECK (helper_limit BETWEEN 1 AND 100);
-- What the assistant may tell students about the course, in the teacher's words.
ALTER TABLE app.classes ADD COLUMN IF NOT EXISTS about TEXT CHECK (length(about) <= 3000);

-- A person in a class. The roster (app.students) is the teacher's list of
-- names; this is who, in the messenger, is behind one.
CREATE TABLE IF NOT EXISTS app.members (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    teacher_id     UUID NOT NULL,
    class_id       UUID NOT NULL,
    channel        TEXT NOT NULL,
    person         TEXT NOT NULL,
    chat           TEXT NOT NULL,
    -- As they typed it: not proof of who they are.
    name           TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    -- Only an address they proved they can read.
    email          TEXT,
    state          TEXT NOT NULL CHECK (state IN ('waiting', 'joined', 'refused')),
    student_id     UUID UNIQUE REFERENCES app.students(id) ON DELETE CASCADE,
    -- Whether the teacher has been told of them.
    announced      BOOLEAN NOT NULL DEFAULT FALSE,
    -- The class a person's words are about is the one chosen last.
    chosen_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    blocked_at     TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (class_id, channel, person),
    UNIQUE (class_id, email),
    CHECK (state <> 'joined' OR student_id IS NOT NULL),
    FOREIGN KEY (class_id, teacher_id) REFERENCES app.classes(id, teacher_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS members_person ON app.members (channel, person);

-- Someone on the way in: which class, and what they are asked for next.
CREATE TABLE IF NOT EXISTS app.joining (
    channel        TEXT NOT NULL,
    person         TEXT NOT NULL,
    class_id       UUID NOT NULL REFERENCES app.classes(id) ON DELETE CASCADE,
    step           TEXT NOT NULL CHECK (step IN ('name', 'email', 'code')),
    name           TEXT,
    email          TEXT,
    code_hash      TEXT,
    code_until     TIMESTAMPTZ,
    tries          INTEGER NOT NULL DEFAULT 0,
    at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (channel, person)
);

-- Codes sent by email in the last day, so nobody's mailbox can be flooded.
CREATE TABLE IF NOT EXISTS app.mails (
    person         TEXT NOT NULL,
    email          TEXT NOT NULL,
    at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- How much of a day's limit a person has used in a class. By person and not by
-- member: to leave and join again is not a new day.
CREATE TABLE IF NOT EXISTS app.day_use (
    class_id       UUID NOT NULL REFERENCES app.classes(id) ON DELETE CASCADE,
    channel        TEXT NOT NULL,
    person         TEXT NOT NULL,
    kind           TEXT NOT NULL,
    day            DATE NOT NULL,
    used           INTEGER NOT NULL,
    PRIMARY KEY (class_id, channel, person, kind, day)
);

-- A student's words to the assistant, kept for a month. Theirs alone.
CREATE TABLE IF NOT EXISTS app.student_turns (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    member_id      UUID NOT NULL REFERENCES app.members(id) ON DELETE CASCADE,
    at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    asked          TEXT NOT NULL,
    answered       TEXT NOT NULL
);

-- What the teacher sent to students, one row for each who should get it
-- (delivery.ts). It is what makes a message go to each once.
CREATE TABLE IF NOT EXISTS app.batches (
    teacher_id     UUID NOT NULL REFERENCES app.teachers(id) ON DELETE CASCADE,
    id             TEXT NOT NULL,
    class_title    TEXT NOT NULL,
    text           TEXT NOT NULL,
    -- What the teacher reads when everyone got it.
    done           TEXT NOT NULL,
    until          TIMESTAMPTZ NOT NULL,
    at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    reported_at    TIMESTAMPTZ,
    -- A message to one student goes when they do.
    only_member    UUID REFERENCES app.members(id) ON DELETE CASCADE,
    -- A reminder is true only while the deadline is still due then, and one
    -- under the standing order (`standing`) only while that holds.
    deadline_id    UUID,
    due_at         TIMESTAMPTZ,
    standing       BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (teacher_id, id)
);
CREATE TABLE IF NOT EXISTS app.deliveries (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    teacher_id     UUID NOT NULL,
    batch          TEXT NOT NULL,
    chat           TEXT NOT NULL,
    -- NULL for the class's group.
    member_id      UUID REFERENCES app.members(id) ON DELETE CASCADE,
    state          TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'sending', 'sent', 'failed')),
    error          TEXT,
    at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (teacher_id, batch, chat),
    FOREIGN KEY (teacher_id, batch) REFERENCES app.batches(teacher_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app.settings (
    key            TEXT PRIMARY KEY,
    value          TEXT NOT NULL
);

-- ------------------------------------------------- a student's own page (MYC-4)
--
-- Apart from the classes above: a course here comes from the professor's
-- harness, which sends who may sign in. No name: a pseudonym and an address.
CREATE TABLE IF NOT EXISTS app.courses (
    run_id         TEXT PRIMARY KEY,
    title          TEXT NOT NULL
);
-- A professor's harness that may send courses here, by its key (MYC-5).
CREATE TABLE IF NOT EXISTS app.harnesses (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name           TEXT NOT NULL UNIQUE,
    key_hash       TEXT NOT NULL UNIQUE
);
-- Whose course it is; NULL for one put in from a file. Only its own harness replaces it.
ALTER TABLE app.courses ADD COLUMN IF NOT EXISTS harness_id UUID REFERENCES app.harnesses(id) ON DELETE CASCADE;
ALTER TABLE app.courses ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS app.course_people (
    run_id         TEXT NOT NULL REFERENCES app.courses(run_id) ON DELETE CASCADE,
    student_id     TEXT NOT NULL,
    -- Lower case, as `addressOf` writes it.
    email          TEXT NOT NULL,
    PRIMARY KEY (run_id, student_id),
    UNIQUE (run_id, email)
);
-- What the student is shown (`MyCourse` in the core), and the sender's own mark
-- for telling a changed one.
ALTER TABLE app.course_people ADD COLUMN IF NOT EXISTS snapshot JSONB;
ALTER TABLE app.course_people ADD COLUMN IF NOT EXISTS digest TEXT;
CREATE INDEX IF NOT EXISTS course_people_email ON app.course_people (email);

-- Codes by email, from before students signed in with Google.
DROP TABLE IF EXISTS app.sign_in_codes;
CREATE TABLE IF NOT EXISTS app.sessions (
    token_hash     TEXT PRIMARY KEY,
    email          TEXT NOT NULL,
    until          TIMESTAMPTZ NOT NULL
);
-- Opened from a messenger, by which account of it; NULL for a browser.
ALTER TABLE app.sessions ADD COLUMN IF NOT EXISTS via TEXT;
-- Which messenger account opens whose page.
CREATE TABLE IF NOT EXISTS app.page_links (
    channel        TEXT NOT NULL,
    person         TEXT NOT NULL,
    email          TEXT NOT NULL,
    PRIMARY KEY (channel, person),
    UNIQUE (channel, email)
);
DELETE FROM app.page_links WHERE email IS NULL;
ALTER TABLE app.page_links ALTER COLUMN email SET NOT NULL;
ALTER TABLE app.page_links DROP COLUMN IF EXISTS asking_until, DROP COLUMN IF EXISTS browser;
-- A word a signed-in browser hands to its student's messenger, to tie the two.
CREATE TABLE IF NOT EXISTS app.page_ties (
    word_hash      TEXT PRIMARY KEY,
    email          TEXT NOT NULL,
    until          TIMESTAMPTZ NOT NULL
);

-- The assistant on the students' pages (page-assistant.ts): how many questions a
-- day each student may ask it, NULL while the professor has it off.
ALTER TABLE app.courses ADD COLUMN IF NOT EXISTS daily_questions INTEGER CHECK (daily_questions BETWEEN 1 AND 50);
-- By address and not by course_people: a send writes that table anew.
CREATE TABLE IF NOT EXISTS app.page_turns (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id         TEXT NOT NULL REFERENCES app.courses(run_id) ON DELETE CASCADE,
    email          TEXT NOT NULL,
    asked          TEXT NOT NULL,
    answered       TEXT,
    state          TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'done', 'failed')),
    at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS page_turns_whose ON app.page_turns (run_id, email, id);
CREATE TABLE IF NOT EXISTS app.page_checks (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id         TEXT NOT NULL REFERENCES app.courses(run_id) ON DELETE CASCADE,
    email          TEXT NOT NULL,
    topic          TEXT NOT NULL,
    week           INTEGER NOT NULL,
    sure           INTEGER NOT NULL,
    questions      JSONB,
    answers        JSONB,
    score          INTEGER,
    state          TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'ready', 'done', 'failed')),
    at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS page_checks_whose ON app.page_checks (run_id, email, at);
CREATE TABLE IF NOT EXISTS app.page_use (
    run_id         TEXT NOT NULL REFERENCES app.courses(run_id) ON DELETE CASCADE,
    email          TEXT NOT NULL,
    day            DATE NOT NULL,
    used           INTEGER NOT NULL,
    PRIMARY KEY (run_id, email, day)
);
-- Not tied to the course's row: taken down and sent again, a course has spent what it spent.
CREATE TABLE IF NOT EXISTS app.page_spend (
    run_id         TEXT NOT NULL,
    month          TEXT NOT NULL,
    tokens         BIGINT NOT NULL,
    PRIMARY KEY (run_id, month)
);

GRANT USAGE ON SCHEMA app TO ainar_app;
GRANT SELECT, INSERT, UPDATE, DELETE
    ON app.classes, app.students, app.deadlines, app.cards, app.told, app.turns, app.batches, app.deliveries TO ainar_app;
-- A teacher lets students in and out, and cannot make one up.
GRANT SELECT, DELETE ON app.members TO ainar_app;
GRANT UPDATE (state, student_id, announced, blocked_at, chosen_at) ON app.members TO ainar_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA app TO ainar_app;
-- A teacher reads their account and ledger, and never writes them.
GRANT SELECT ON app.teachers, app.accounts, app.ledger TO ainar_app;
GRANT UPDATE (timezone, digest_hour, active_class, replying, as_student) ON app.teachers TO ainar_app;

GRANT USAGE ON SCHEMA app TO ainar_student;
GRANT SELECT (id, class_id, state) ON app.members TO ainar_student;
GRANT SELECT (id, title, about) ON app.classes TO ainar_student;
GRANT SELECT (id, class_id, title, due_at) ON app.deadlines TO ainar_student;
GRANT SELECT, INSERT ON app.student_turns TO ainar_student;

DO $$
DECLARE
  name TEXT;
BEGIN
  FOREACH name IN ARRAY ARRAY['accounts', 'ledger', 'classes', 'students', 'deadlines', 'cards', 'told', 'turns', 'members', 'batches', 'deliveries'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('DROP POLICY IF EXISTS own_rows ON app.%I', name);
    EXECUTE format(
      'CREATE POLICY own_rows ON app.%I USING (teacher_id = NULLIF(current_setting(''ainar.user_id'', true), '''')::UUID)', name);
  END LOOP;
  -- No grant reaches these for ainar_app; security on, so a later grant is not enough either.
  ALTER TABLE app.invitations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.reservations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.settings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.joining ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.mails ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.day_use ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.student_turns ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.harnesses ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.courses ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.course_people ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.page_ties ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.page_links ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.page_turns ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.page_checks ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.page_use ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.page_spend ENABLE ROW LEVEL SECURITY;
END $$;

-- One student. The class policies look through app.members, which shows this
-- role only its own row: a student not let in yet sees no class at all.
DROP POLICY IF EXISTS own_member ON app.members;
CREATE POLICY own_member ON app.members FOR SELECT TO ainar_student
    USING (id = NULLIF(current_setting('ainar.member_id', true), '')::UUID AND state = 'joined');
DROP POLICY IF EXISTS own_class ON app.classes;
CREATE POLICY own_class ON app.classes FOR SELECT TO ainar_student USING (id IN (SELECT class_id FROM app.members));
DROP POLICY IF EXISTS own_class ON app.deadlines;
CREATE POLICY own_class ON app.deadlines FOR SELECT TO ainar_student USING (class_id IN (SELECT class_id FROM app.members));
DROP POLICY IF EXISTS own_words ON app.student_turns;
CREATE POLICY own_words ON app.student_turns TO ainar_student USING (member_id IN (SELECT id FROM app.members));

-- One signed-in address on the students' site (`asReader`): its own courses and
-- its own snapshot in each. A query that forgets its WHERE shows no one else's.
GRANT USAGE ON SCHEMA app TO ainar_page;
GRANT SELECT ON app.courses, app.course_people, app.page_turns, app.page_checks TO ainar_page;
DROP POLICY IF EXISTS own_page ON app.page_turns;
CREATE POLICY own_page ON app.page_turns FOR SELECT TO ainar_page USING (email = NULLIF(current_setting('ainar.email', true), ''));
DROP POLICY IF EXISTS own_page ON app.page_checks;
CREATE POLICY own_page ON app.page_checks FOR SELECT TO ainar_page USING (email = NULLIF(current_setting('ainar.email', true), ''));
DROP POLICY IF EXISTS own_page ON app.course_people;
CREATE POLICY own_page ON app.course_people FOR SELECT TO ainar_page
    USING (email = NULLIF(current_setting('ainar.email', true), ''));
DROP POLICY IF EXISTS own_page ON app.courses;
CREATE POLICY own_page ON app.courses FOR SELECT TO ainar_page USING (run_id IN (SELECT run_id FROM app.course_people));

ALTER TABLE app.teachers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_rows ON app.teachers;
CREATE POLICY own_rows ON app.teachers
    USING (id = NULLIF(current_setting('ainar.user_id', true), '')::UUID);
