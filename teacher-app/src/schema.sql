-- The teachers' app (E48): its own schema, in its own database.
--
-- Two ways in, and no third:
--
--   * `ainar_app`, the role every teacher's transaction runs as (store.ts,
--     `asTeacher`). It owns nothing, so row-level security holds for it, and it
--     sees rows of `ainar.user_id` only. With no user set it sees nothing.
--   * the owner, for the few things that come before a teacher is known or that
--     a teacher may not do to themself: accounts, invitations, the allowance.
--
-- Telegram ids are TEXT: they outgrow 32 bits, and a driver may hand a bigint
-- back as a string or a number.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ainar_app') THEN
    CREATE ROLE ainar_app NOLOGIN;
  END IF;
  -- So that the login role may SET ROLE to it. Only when it cannot yet: a login
  -- that was given the role by someone else may not grant it.
  IF NOT pg_has_role(current_user, 'ainar_app', 'MEMBER') THEN
    EXECUTE format('GRANT ainar_app TO %I', current_user);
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
    -- What the teacher has still to hear about it; NULL once they have.
    note           TEXT,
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

CREATE TABLE IF NOT EXISTS app.settings (
    key            TEXT PRIMARY KEY,
    value          TEXT NOT NULL
);

GRANT USAGE ON SCHEMA app TO ainar_app;
GRANT SELECT, INSERT, UPDATE, DELETE
    ON app.classes, app.students, app.deadlines, app.cards, app.told, app.turns TO ainar_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA app TO ainar_app;
-- A teacher reads their account and ledger, and never writes them.
GRANT SELECT ON app.teachers, app.accounts, app.ledger TO ainar_app;
GRANT UPDATE (timezone, digest_hour, active_class) ON app.teachers TO ainar_app;

DO $$
DECLARE
  name TEXT;
BEGIN
  FOREACH name IN ARRAY ARRAY['accounts', 'ledger', 'classes', 'students', 'deadlines', 'cards', 'told', 'turns'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('DROP POLICY IF EXISTS own_rows ON app.%I', name);
    EXECUTE format(
      'CREATE POLICY own_rows ON app.%I USING (teacher_id = NULLIF(current_setting(''ainar.user_id'', true), '''')::UUID)', name);
  END LOOP;
  -- No grant reaches these for ainar_app; security on, so a later grant is not enough either.
  ALTER TABLE app.invitations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.reservations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE app.settings ENABLE ROW LEVEL SECURITY;
END $$;

ALTER TABLE app.teachers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_rows ON app.teachers;
CREATE POLICY own_rows ON app.teachers
    USING (id = NULLIF(current_setting('ainar.user_id', true), '')::UUID);
