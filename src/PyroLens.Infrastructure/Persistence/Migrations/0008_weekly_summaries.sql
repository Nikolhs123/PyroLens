-- Weekly summaries: the facts SQL counted for a period, and the text a language model wrote from them. Both are kept,
-- so anyone can check a sentence against the numbers it came from, and the model and token counts show what it cost.
CREATE TABLE weekly_summaries (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- 'weekly': a Monday–Sunday week in Greek time, written once the week is over.
    -- 'on_demand': the 7 days up to the moment an admin asked.
    kind           text NOT NULL CHECK (kind IN ('weekly', 'on_demand')),
    period_start   timestamptz NOT NULL,
    period_end     timestamptz NOT NULL CHECK (period_end > period_start),
    created_at     timestamptz NOT NULL,
    created_by     text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 40),
    -- The model that wrote it, or 'none' for a quiet week written without one.
    model          text NOT NULL CHECK (length(model) BETWEEN 1 AND 100),
    facts          jsonb NOT NULL,
    summary        jsonb NOT NULL,
    input_tokens   integer CHECK (input_tokens >= 0),
    output_tokens  integer CHECK (output_tokens >= 0),
    -- 1 normally; 2 when the first answer failed the checks and the model was asked again.
    attempts       smallint NOT NULL CHECK (attempts BETWEEN 0 AND 5)
);

-- One summary per week, however many times the server notices that it is due.
CREATE UNIQUE INDEX uq_weekly_summaries_week ON weekly_summaries (period_start) WHERE kind = 'weekly';
CREATE INDEX ix_weekly_summaries_recent ON weekly_summaries (created_at DESC);

-- Danger ratings in order, so SQL can take the highest: 0 for 'low-moderate' up to 5 for 'catastrophic'
-- (the same order as FireDangerRating in C#).
CREATE FUNCTION danger_rank(rating text) RETURNS integer
    LANGUAGE sql IMMUTABLE STRICT
    AS $$ SELECT array_position(ARRAY['low-moderate', 'high', 'very-high', 'severe', 'extreme', 'catastrophic'], rating) - 1 $$;
