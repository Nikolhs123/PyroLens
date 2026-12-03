-- People who can sign in. Anyone can look at the board without an account; signed-in users act on it (role 'user',
-- the dispatchers) and admins also manage the accounts. Passwords are stored only as PBKDF2 hashes (PasswordHasher.cs).
CREATE TABLE users (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username       text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._-]{3,32}$'),
    display_name   text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 40),
    role           text NOT NULL CHECK (role IN ('admin', 'user')),
    password_hash  text NOT NULL,
    -- A new value whenever the password, the role or access changes; sessions started before that end.
    security_stamp uuid NOT NULL DEFAULT gen_random_uuid(),
    created_at     timestamptz NOT NULL DEFAULT now(),
    last_login_at  timestamptz,
    -- Accounts are disabled rather than deleted, so the names in fire timelines still mean someone.
    disabled_at    timestamptz
);

-- The keys that encrypt and sign the session cookie (ASP.NET Core Data Protection). Kept in the database because the
-- free web service loses its disk on every restart and redeploy; with the keys gone, everyone would be signed out.
CREATE TABLE data_protection_keys (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    friendly_name text,
    xml           text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now()
);
