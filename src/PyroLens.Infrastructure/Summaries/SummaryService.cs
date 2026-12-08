using System.ClientModel;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using PyroLens.Core.Forecasting;
using PyroLens.Core.Incidents;
using PyroLens.Core.Places;
using PyroLens.Core.Reports;
using PyroLens.Core.Summaries;
using PyroLens.Infrastructure.Operations;
using PyroLens.Infrastructure.Persistence;

namespace PyroLens.Infrastructure.Summaries;

public enum SummaryOutcome
{
    Written,

    /// <summary>The week already has its summary.</summary>
    AlreadyWritten,

    /// <summary>Another summary is being written right now.</summary>
    Busy,

    /// <summary>No API key is set.</summary>
    Off,

    /// <summary>The model service failed, or its answer failed the checks twice.</summary>
    Failed,
}

public sealed record SummaryRunResult(SummaryOutcome Outcome, long? Id = null, string? Problem = null);

public sealed record SummaryListItem(
    long Id, SummaryKind Kind, string Period, DateTimeOffset PeriodStart, DateTimeOffset PeriodEnd, DateTimeOffset CreatedAt, string Headline);

public sealed record SummaryView(
    long Id,
    SummaryKind Kind,
    string Period,
    DateTimeOffset PeriodStart,
    DateTimeOffset PeriodEnd,
    DateTimeOffset CreatedAt,
    string CreatedBy,
    string Model,
    WeeklyFacts Facts,
    SummaryText Summary,
    int? InputTokens,
    int? OutputTokens,
    int Attempts);

/// <summary>
/// Weekly summaries: SQL counts the facts, a language model puts them into words (JSON with a strict schema), and
/// <see cref="SummaryRules"/> checks the answer before anything is stored. One retry with the problems spelled out;
/// after that the run fails rather than store a summary that is wrong.
/// </summary>
public sealed class SummaryService(
    PyroLensDbContext db,
    AttentionService attention,
    ISummaryModel model,
    IOptions<LlmOptions> options,
    TimeProvider clock,
    ILogger<SummaryService> logger)
{
    /// <summary>Who writes the scheduled summaries.</summary>
    public const string Server = "PyroLens";

    public const int TopFireCount = 6;
    public const int MaxAttempts = 2;

    /// <summary>A session advisory lock: one summary at a time across every process using the database.</summary>
    private const long LockKey = 7_212_004;

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public bool Enabled => options.Value.Enabled;

    /// <summary>Last Monday–Sunday week (Greek time), unless it already has its summary.</summary>
    public Task<SummaryRunResult> WriteLastWeekAsync(CancellationToken ct) =>
        WriteAsync(SummaryKind.Weekly, AthensTime.LastCompleteWeek(clock.GetUtcNow()), Server, ct);

    /// <summary>The 7 days up to now, for an admin who does not want to wait for Monday.</summary>
    public Task<SummaryRunResult> WriteNowAsync(string requestedBy, CancellationToken ct) =>
        WriteAsync(SummaryKind.OnDemand, AthensTime.LastSevenDays(clock.GetUtcNow()), requestedBy, ct);

    public async Task<List<SummaryListItem>> ListAsync(int limit, CancellationToken ct)
    {
        var rows = await db.Database.SqlQuery<ListRow>($"""
            SELECT id AS "Id", kind AS "Kind", period_start AS "PeriodStart", period_end AS "PeriodEnd",
                   created_at AS "CreatedAt", summary->>'headline' AS "Headline"
            FROM weekly_summaries
            ORDER BY period_end DESC, id DESC
            LIMIT {limit}
            """).ToListAsync(ct);

        return rows.Select(r =>
        {
            var period = new SummaryPeriod(Utc(r.PeriodStart), Utc(r.PeriodEnd));
            return new SummaryListItem(
                r.Id, PyroLensDbContext.FromSnakeCase<SummaryKind>(r.Kind), period.Label, period.Start, period.End, Utc(r.CreatedAt), r.Headline);
        }).ToList();
    }

    public async Task<SummaryView?> GetAsync(long id, CancellationToken ct)
    {
        var row = (await db.Database.SqlQuery<Row>($"""
            SELECT id AS "Id", kind AS "Kind", period_start AS "PeriodStart", period_end AS "PeriodEnd",
                   created_at AS "CreatedAt", created_by AS "CreatedBy", model AS "Model",
                   facts::text AS "Facts", summary::text AS "Summary",
                   input_tokens AS "InputTokens", output_tokens AS "OutputTokens", attempts AS "Attempts"
            FROM weekly_summaries
            WHERE id = {id}
            """).ToListAsync(ct)).SingleOrDefault();

        if (row is null)
        {
            return null;
        }

        var period = new SummaryPeriod(Utc(row.PeriodStart), Utc(row.PeriodEnd));
        return new SummaryView(
            row.Id, PyroLensDbContext.FromSnakeCase<SummaryKind>(row.Kind), period.Label, period.Start, period.End, Utc(row.CreatedAt),
            row.CreatedBy, row.Model,
            JsonSerializer.Deserialize<WeeklyFacts>(row.Facts, Json)!,
            JsonSerializer.Deserialize<SummaryText>(row.Summary, Json)!,
            row.InputTokens, row.OutputTokens, row.Attempts);
    }

    /// <summary>Counts what happened in <paramref name="period"/>. Only numbers, statuses and town names.</summary>
    public async Task<WeeklyFacts> GatherFactsAsync(SummaryPeriod period, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var (start, end) = (period.Start, period.End);
        var beforeStart = period.Before.Start;
        var boardSince = now.AddHours(-48);

        var counts = (await db.Database.SqlQuery<CountsRow>($"""
            SELECT
                (SELECT count(DISTINCT d.incident_id)::int FROM fire_detections d
                  WHERE d.incident_id IS NOT NULL AND d.acquired_at >= {start} AND d.acquired_at < {end}) AS "Seen",
                (SELECT count(*)::int FROM incidents i
                  WHERE i.first_detected_at >= {start} AND i.first_detected_at < {end}) AS "New",
                (SELECT count(*)::int FROM incidents i
                  WHERE i.first_detected_at >= {beforeStart} AND i.first_detected_at < {start}) AS "NewBefore",
                (SELECT count(*)::int FROM fire_detections d
                  WHERE d.incident_id IS NOT NULL AND d.acquired_at >= {start} AND d.acquired_at < {end}) AS "Pixels",
                (SELECT count(*)::int FROM fire_detections d
                  WHERE d.likely_industrial AND d.acquired_at >= {start} AND d.acquired_at < {end}) AS "IndustrialPixels",
                s.confirmed AS "Confirmed", s.contained AS "Contained", s.closed AS "Closed", s.false_alarms AS "FalseAlarms",
                (SELECT count(*)::int FROM incidents i
                  WHERE i.status <> 'closed'
                    AND (i.last_detected_at >= {boardSince} OR i.status IN ('confirmed', 'active', 'contained'))) AS "OnBoardNow",
                dg.highest AS "HighestDanger", dg.very_high AS "VeryHighOrWorse",
                u.sent AS "UnitsSent", u.fires AS "FiresWithUnits",
                (SELECT count(*)::int FROM airspace_reservations a
                  WHERE a.created_at >= {start} AND a.created_at < {end}) AS "Airspace",
                r.received AS "Reports", r.smoke AS "Smoke", r.flames AS "Flames", r.other AS "Other",
                r.dismissed AS "Dismissed", r.still_new AS "StillNew"
            FROM
                (SELECT count(*) FILTER (WHERE e.to_status = 'confirmed')::int AS confirmed,
                        count(*) FILTER (WHERE e.to_status = 'contained')::int AS contained,
                        count(*) FILTER (WHERE e.to_status = 'closed')::int AS closed,
                        count(*) FILTER (WHERE e.to_status = 'closed' AND e.from_status = 'detected')::int AS false_alarms
                 FROM incident_events e
                 WHERE e.type = 'status_changed' AND e.occurred_at >= {start} AND e.occurred_at < {end}) AS s,
                (SELECT max(danger_rank(f.danger_rating)) AS highest,
                        count(DISTINCT f.incident_id) FILTER (WHERE danger_rank(f.danger_rating) >= {(int)FireDangerRating.VeryHigh})::int AS very_high
                 FROM incident_forecasts f
                 WHERE f.weather_from >= {start} AND f.weather_from < {end}) AS dg,
                (SELECT count(*)::int AS sent, count(DISTINCT e.incident_id)::int AS fires
                 FROM incident_events e
                 WHERE e.type = 'resource_assigned' AND e.occurred_at >= {start} AND e.occurred_at < {end}) AS u,
                (SELECT count(*)::int AS received,
                        count(*) FILTER (WHERE c.kind = 'smoke')::int AS smoke,
                        count(*) FILTER (WHERE c.kind = 'flames')::int AS flames,
                        count(*) FILTER (WHERE c.kind = 'other')::int AS other,
                        count(*) FILTER (WHERE c.status = 'dismissed')::int AS dismissed,
                        count(*) FILTER (WHERE c.status = 'new')::int AS still_new
                 FROM citizen_reports c
                 WHERE c.submitted_at >= {start} AND c.submitted_at < {end}) AS r
            """).ToListAsync(ct)).Single();

        // The fleet is looked up by callsign, as the timeline records it.
        var byKind = await db.Database.SqlQuery<KindRow>($"""
            SELECT r.kind AS "Kind", count(*)::int AS "Count"
            FROM incident_events e
            JOIN resources r ON r.callsign = e.details->>'callsign'
            WHERE e.type = 'resource_assigned' AND e.occurred_at >= {start} AND e.occurred_at < {end}
            GROUP BY r.kind
            ORDER BY count(*) DESC, r.kind
            """).ToListAsync(ct);

        // The biggest fires: most pixels in the period, then most units sent, then the strongest heat. A fire that had
        // units sent but no new pixels still counts: the dispatchers worked on it.
        var top = await db.Database.SqlQuery<TopRow>($"""
            WITH pixels AS (
                SELECT d.incident_id, count(*)::int AS n, max(d.frp_mw) AS max_frp
                FROM fire_detections d
                WHERE d.incident_id IS NOT NULL AND d.acquired_at >= {start} AND d.acquired_at < {end}
                GROUP BY d.incident_id
            ), units AS (
                SELECT e.incident_id, count(*)::int AS n
                FROM incident_events e
                WHERE e.type = 'resource_assigned' AND e.occurred_at >= {start} AND e.occurred_at < {end}
                GROUP BY e.incident_id
            ), fires AS (
                SELECT incident_id FROM pixels UNION SELECT incident_id FROM units
            )
            SELECT i.id AS "Id", ST_Y(i.centroid) AS "Latitude", ST_X(i.centroid) AS "Longitude", i.status AS "Status",
                   i.first_detected_at AS "FirstSeen", i.last_detected_at AS "LastSeen",
                   coalesce(p.n, 0) AS "Pixels", p.max_frp AS "MaxFrpMw", coalesce(u.n, 0) AS "UnitsSent",
                   (SELECT max(danger_rank(f.danger_rating)) FROM incident_forecasts f
                     WHERE f.incident_id = i.id AND f.weather_from >= {start} AND f.weather_from < {end}) AS "PeakDanger",
                   (SELECT count(*)::int FROM citizen_reports c
                     WHERE c.submitted_at >= {start} AND c.submitted_at < {end}
                       AND ST_DWithin(c.location::geography, i.centroid::geography, {ReportRules.NearbyMeters})) AS "ReportsNearby"
            FROM fires
            JOIN incidents i ON i.id = fires.incident_id
            LEFT JOIN pixels p ON p.incident_id = i.id
            LEFT JOIN units u ON u.incident_id = i.id
            ORDER BY coalesce(p.n, 0) DESC, coalesce(u.n, 0) DESC, p.max_frp DESC NULLS LAST, i.id
            LIMIT {TopFireCount}
            """).ToListAsync(ct);

        var flags = await attention.EvaluateAsync(top.Select(t => t.Id).ToList(), ct);

        return new WeeklyFacts(
            period.Label,
            AthensTime.Format(start),
            AthensTime.Format(end),
            AthensTime.Format(now),
            new FireCounts(
                counts.Seen, counts.New, counts.NewBefore, counts.Pixels, counts.IndustrialPixels,
                counts.Confirmed, counts.Contained, counts.Closed, counts.FalseAlarms, counts.OnBoardNow),
            new DangerFacts(DangerWords(counts.HighestDanger), counts.VeryHighOrWorse),
            new ResponseFacts(counts.UnitsSent, byKind.ToDictionary(k => k.Kind, k => k.Count), counts.FiresWithUnits, counts.Airspace),
            new ReportFacts(counts.Reports, counts.Smoke, counts.Flames, counts.Other, counts.Dismissed, counts.StillNew),
            top.Select(t => new TopFire(
                t.Id,
                GreekPlaces.Nearest(t.Latitude, t.Longitude).Describe(),
                t.Status,
                AthensTime.Format(Utc(t.FirstSeen)),
                AthensTime.Format(Utc(t.LastSeen)),
                t.Pixels,
                t.MaxFrpMw is { } frp ? Math.Round(frp, 1) : null,
                DangerWords(t.PeakDanger),
                t.UnitsSent,
                t.ReportsNearby,
                flags.GetValueOrDefault(t.Id)?.Select(FactWords.Flag).ToList() ?? [])).ToList());
    }

    private async Task<SummaryRunResult> WriteAsync(SummaryKind kind, SummaryPeriod period, string by, CancellationToken ct)
    {
        if (!Enabled)
        {
            return new SummaryRunResult(SummaryOutcome.Off, Problem: "Summaries are off: the server has no Llm__ApiKey.");
        }

        // A session lock on a connection held open for the whole run, so it is released even if the process dies.
        await db.Database.OpenConnectionAsync(ct);
        try
        {
            var locked = await db.Database.SqlQuery<bool>($"""SELECT pg_try_advisory_lock({LockKey}) AS "Value" """).SingleAsync(ct);
            if (!locked)
            {
                return new SummaryRunResult(SummaryOutcome.Busy, Problem: "Another summary is being written right now. Try again in a minute.");
            }

            try
            {
                if (kind == SummaryKind.Weekly && await FindWeekAsync(period, ct) is { } existing)
                {
                    return new SummaryRunResult(SummaryOutcome.AlreadyWritten, existing);
                }

                return await WriteLockedAsync(kind, period, by, ct);
            }
            finally
            {
                await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_unlock({LockKey})", CancellationToken.None);
            }
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }
    }

    private async Task<SummaryRunResult> WriteLockedAsync(SummaryKind kind, SummaryPeriod period, string by, CancellationToken ct)
    {
        var facts = await GatherFactsAsync(period, ct);
        if (facts.IsQuiet())
        {
            var id = await SaveAsync(kind, period, by, "none", facts, SummaryRules.Quiet(facts), null, null, 0, ct);
            logger.LogInformation("Summary {Id} for {Period}: a quiet week, written without a model", id, period.Label);
            return new SummaryRunResult(SummaryOutcome.Written, id);
        }

        var fireIds = facts.TopFires.Select(f => f.Id).ToList();
        var conversation = new List<ChatTurn>
        {
            new(TurnRole.System, SummaryPrompt.System),
            new(TurnRole.User, JsonSerializer.Serialize(facts, Json)),
        };

        int inputTokens = 0, outputTokens = 0;
        IReadOnlyList<string> problems = [];
        (SummaryText Text, string Model)? usable = null;

        async Task<SummaryRunResult> StoreAsync(SummaryText text, string modelName, int attempts)
        {
            var id = await SaveAsync(kind, period, by, modelName, facts, text, inputTokens, outputTokens, attempts, ct);
            logger.LogInformation(
                "Summary {Id} for {Period} written by {Model} in {Attempts} attempt(s), {Input} tokens in, {Output} out",
                id, period.Label, modelName, attempts, inputTokens, outputTokens);
            return new SummaryRunResult(SummaryOutcome.Written, id);
        }

        for (var attempt = 1; attempt <= MaxAttempts; attempt++)
        {
            ModelAnswer answer;
            try
            {
                answer = await model.AskAsync(conversation, ct);
            }
            catch (Exception ex) when ((ex is ClientResultException or HttpRequestException or TaskCanceledException) && !ct.IsCancellationRequested)
            {
                // The SDK has already retried rate limits and server errors by now.
                logger.LogError(ex, "Summary for {Period}: the model service failed", period.Label);
                return new SummaryRunResult(SummaryOutcome.Failed, Problem: ServiceProblem(ex));
            }

            inputTokens += answer.InputTokens;
            outputTokens += answer.OutputTokens;

            var check = answer.CutOff
                ? new SummaryCheck(null, ["The answer was cut off at the output limit; write it shorter."])
                : SummaryRules.Check(answer.Text, fireIds);

            if (check.Summary is { } text)
            {
                var style = SummaryRules.StyleProblems(text, facts.TopFires);
                if (style.Count == 0 || attempt == MaxAttempts)
                {
                    return await StoreAsync(text, answer.Model, attempt);
                }

                // Right but stiff: keep it, and ask once more for better wording.
                usable = (text, answer.Model);
                logger.LogInformation("Summary for {Period}: attempt {Attempt} is usable; asking for better wording: {Problems}", period.Label, attempt, string.Join(" ", style));
                conversation.Add(new ChatTurn(TurnRole.Assistant, answer.Text));
                conversation.Add(new ChatTurn(TurnRole.User, SummaryPrompt.Feedback(style, usable: true)));
                continue;
            }

            if (usable is { } kept)
            {
                // The rewording broke something the first answer had right, so the first answer stands.
                logger.LogWarning("Summary for {Period}: the reworded answer failed the checks, keeping the first: {Problems}", period.Label, string.Join(" ", check.Problems));
                return await StoreAsync(kept.Text, kept.Model, attempt);
            }

            problems = check.Problems;
            logger.LogWarning("Summary for {Period}: attempt {Attempt} failed the checks: {Problems}", period.Label, attempt, string.Join(" ", problems));
            conversation.Add(new ChatTurn(TurnRole.Assistant, answer.Text));
            conversation.Add(new ChatTurn(TurnRole.User, SummaryPrompt.Feedback(problems)));
        }

        return new SummaryRunResult(SummaryOutcome.Failed, Problem: "The model's answer failed the checks twice: " + string.Join(" ", problems));
    }

    private async Task<long?> FindWeekAsync(SummaryPeriod period, CancellationToken ct) =>
        (await db.Database.SqlQuery<long>($"""
            SELECT id AS "Value" FROM weekly_summaries WHERE kind = 'weekly' AND period_start = {period.Start}
            """).ToListAsync(ct)).Cast<long?>().FirstOrDefault();

    private async Task<long> SaveAsync(
        SummaryKind kind, SummaryPeriod period, string by, string modelName, WeeklyFacts facts, SummaryText text,
        int? inputTokens, int? outputTokens, int attempts, CancellationToken ct)
    {
        var kindText = PyroLensDbContext.ToSnakeCase(kind);
        var factsJson = JsonSerializer.Serialize(facts, Json);
        var summaryJson = JsonSerializer.Serialize(text, Json);
        var now = clock.GetUtcNow();
        var createdBy = by.Length <= 40 ? by : by[..40];
        var modelText = modelName.Length <= 100 ? modelName : modelName[..100];

        return (await db.Database.SqlQuery<long>($"""
            INSERT INTO weekly_summaries
                (kind, period_start, period_end, created_at, created_by, model, facts, summary, input_tokens, output_tokens, attempts)
            VALUES ({kindText}, {period.Start}, {period.End}, {now}, {createdBy}, {modelText},
                    {factsJson}::jsonb, {summaryJson}::jsonb, {inputTokens}, {outputTokens}, {(short)attempts})
            RETURNING id AS "Value"
            """).ToListAsync(ct)).Single();
    }

    /// <summary>What went wrong, without the response body (which might echo the request).</summary>
    private static string ServiceProblem(Exception ex) => ex switch
    {
        ClientResultException { Status: 401 or 403 } => "The model service refused the API key (Llm__ApiKey).",
        ClientResultException { Status: 429 } => "The model service's free limit is used up for now. Try again later.",
        ClientResultException { Status: > 0 } e => $"The model service answered with an error ({e.Status}).",
        TaskCanceledException => "The model service did not answer in time.",
        _ => "The model service could not be reached.",
    };

    private static string? DangerWords(int? rank) =>
        rank is { } r && Enum.IsDefined(typeof(FireDangerRating), r) ? FactWords.Danger((FireDangerRating)r) : null;

    private static DateTimeOffset Utc(DateTime t) => new(DateTime.SpecifyKind(t, DateTimeKind.Utc));

    internal sealed class CountsRow
    {
        public int Seen { get; set; }
        public int New { get; set; }
        public int NewBefore { get; set; }
        public int Pixels { get; set; }
        public int IndustrialPixels { get; set; }
        public int Confirmed { get; set; }
        public int Contained { get; set; }
        public int Closed { get; set; }
        public int FalseAlarms { get; set; }
        public int OnBoardNow { get; set; }
        public int? HighestDanger { get; set; }
        public int VeryHighOrWorse { get; set; }
        public int UnitsSent { get; set; }
        public int FiresWithUnits { get; set; }
        public int Airspace { get; set; }
        public int Reports { get; set; }
        public int Smoke { get; set; }
        public int Flames { get; set; }
        public int Other { get; set; }
        public int Dismissed { get; set; }
        public int StillNew { get; set; }
    }

    internal sealed class KindRow
    {
        public string Kind { get; set; } = "";
        public int Count { get; set; }
    }

    internal sealed class TopRow
    {
        public long Id { get; set; }
        public double Latitude { get; set; }
        public double Longitude { get; set; }
        public string Status { get; set; } = "";
        public DateTime FirstSeen { get; set; }
        public DateTime LastSeen { get; set; }
        public int Pixels { get; set; }
        public double? MaxFrpMw { get; set; }
        public int UnitsSent { get; set; }
        public int? PeakDanger { get; set; }
        public int ReportsNearby { get; set; }
    }

    internal sealed class ListRow
    {
        public long Id { get; set; }
        public string Kind { get; set; } = "";
        public DateTime PeriodStart { get; set; }
        public DateTime PeriodEnd { get; set; }
        public DateTime CreatedAt { get; set; }
        public string Headline { get; set; } = "";
    }

    internal sealed class Row
    {
        public long Id { get; set; }
        public string Kind { get; set; } = "";
        public DateTime PeriodStart { get; set; }
        public DateTime PeriodEnd { get; set; }
        public DateTime CreatedAt { get; set; }
        public string CreatedBy { get; set; } = "";
        public string Model { get; set; } = "";
        public string Facts { get; set; } = "";
        public string Summary { get; set; } = "";
        public int? InputTokens { get; set; }
        public int? OutputTokens { get; set; }
        public short Attempts { get; set; }
    }
}
