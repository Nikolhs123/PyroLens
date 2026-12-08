using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using PyroLens.Core.Incidents;
using PyroLens.Core.Reports;
using PyroLens.Core.Resources;
using PyroLens.Core.Summaries;
using PyroLens.Infrastructure.Ingestion;
using PyroLens.Infrastructure.Operations;
using PyroLens.Infrastructure.Persistence;
using PyroLens.Infrastructure.Reports;
using PyroLens.Infrastructure.Summaries;

namespace PyroLens.IntegrationTests;

/// <summary>Weekly summaries against PostGIS with the sample's three fires, and a fake model in place of the real one.</summary>
[Collection(PostgisCollection.Name)]
public sealed class SummaryTests(PostgisFixture postgis)
{
    // Friday 14 August 2026, 09:00 in Athens. The sample's fires were seen in the last day or so.
    private static readonly DateTimeOffset Now = new(2026, 8, 14, 6, 0, 0, TimeSpan.Zero);
    private const string Actor = "Nick";

    [Fact]
    public async Task Facts_count_what_happened_in_the_period()
    {
        await using var env = await CreateAsync();
        await env.ConfirmAndSendAsync(env.Parnitha, "ENG-01");
        var fire = await env.Db.Incidents.AsNoTracking().SingleAsync(i => i.Id == env.Parnitha);
        var near = (await env.Reports.SubmitAsync(fire.Centroid.Y + 0.005, fire.Centroid.X, ReportKind.Flames, "private note", default)).Value!;
        var far = (await env.Reports.SubmitAsync(37.98, 23.73, ReportKind.Smoke, null, default)).Value!;
        await env.Reports.ReviewAsync(far.Id, ReportStatus.Dismissed, Actor, default);
        env.Clock.Advance(TimeSpan.FromMinutes(1));

        var facts = await env.Summaries.GatherFactsAsync(AthensTime.LastSevenDays(env.Clock.GetUtcNow()), default);

        var incidents = await env.Db.Incidents.AsNoTracking().ToListAsync();
        Assert.Equal(3, facts.Fires.Seen);
        Assert.Equal(3, facts.Fires.New);
        Assert.Equal(0, facts.Fires.NewPeriodBefore);
        Assert.Equal(incidents.Sum(i => i.DetectionCount), facts.Fires.Pixels);
        Assert.Equal(1, facts.Fires.Confirmed);
        Assert.Equal(0, facts.Fires.FalseAlarms);
        Assert.Equal(3, facts.Fires.OnBoardNow);

        Assert.Equal(1, facts.Response.UnitsSent);
        Assert.Equal(1, facts.Response.UnitsSentByKind["engine"]);
        Assert.Equal(1, facts.Response.FiresWithUnits);
        Assert.Equal(1, facts.Response.AirspaceReservations);

        Assert.Equal(new ReportFacts(Received: 2, Smoke: 1, Flames: 1, Other: 0, Dismissed: 1, StillNew: 1), facts.Reports);

        // The biggest fire first, named by its town, with what the board says about it now.
        Assert.Equal(3, facts.TopFires.Count);
        var top = facts.TopFires[0];
        Assert.Equal(env.Parnitha, top.Id);
        Assert.Matches(@"^(near \w+|\d+ km \w+ of [\w ]+)$", top.Place);
        Assert.Equal("confirmed", top.Status);
        Assert.Equal(1, top.UnitsSent);
        Assert.Equal(1, top.ReportsNearby);
        Assert.Equal(incidents.Single(i => i.Id == env.Parnitha).DetectionCount, top.PixelsInPeriod);
        Assert.Contains("Aug", top.FirstSeen);
        Assert.Equal("Fri 14 Aug 09:01", facts.WrittenAt);

        // Nothing personal goes to the model: not the dispatcher's name, not the public's notes.
        var json = JsonSerializer.Serialize(facts, SummaryService.Json);
        Assert.DoesNotContain(Actor, json);
        Assert.DoesNotContain("private note", json);
        Assert.NotNull(near);
    }

    [Fact]
    public async Task A_checked_answer_is_stored_with_its_facts()
    {
        var model = new FakeModel();
        await using var env = await CreateAsync(model);
        model.Answers.Enqueue(turns => Answer(Valid(FireIdsIn(turns)[0])));

        var result = await env.Summaries.WriteNowAsync("Maria", default);

        Assert.Equal(SummaryOutcome.Written, result.Outcome);
        var call = Assert.Single(model.Calls);
        Assert.Equal(TurnRole.System, call[0].Role);
        Assert.Equal(SummaryPrompt.System, call[0].Text);

        var stored = (await env.Summaries.GetAsync(result.Id!.Value, default))!;
        Assert.Equal(SummaryKind.OnDemand, stored.Kind);
        Assert.Equal("Maria", stored.CreatedBy);
        Assert.Equal("fake/model-1", stored.Model);
        Assert.Equal("A busy week near Parnitha", stored.Summary.Headline); // tidied: no full stop in a headline
        Assert.Equal(env.Parnitha, Assert.Single(stored.Summary.Fires).FireId);
        Assert.Equal(3, stored.Facts.Fires.Seen);
        Assert.Equal((1200, 300, 1), (stored.InputTokens, stored.OutputTokens, stored.Attempts));
        Assert.Equal("7–14 August 2026", stored.Period);

        var listed = Assert.Single(await env.Summaries.ListAsync(10, default));
        Assert.Equal("A busy week near Parnitha", listed.Headline);
    }

    [Fact]
    public async Task A_wrong_answer_is_sent_back_once_with_its_problems()
    {
        var model = new FakeModel();
        await using var env = await CreateAsync(model);
        model.Answers.Enqueue(_ => Answer(Valid(fireId: 999)));
        model.Answers.Enqueue(turns => Answer(Valid(FireIdsIn(turns)[0])));

        var result = await env.Summaries.WriteNowAsync("Maria", default);

        Assert.Equal(SummaryOutcome.Written, result.Outcome);
        Assert.Equal(2, model.Calls.Count);
        var retry = model.Calls[1];
        Assert.Equal(4, retry.Count);
        Assert.Equal(TurnRole.Assistant, retry[2].Role);
        Assert.Contains("fireId 999 is not in the facts", retry[3].Text);

        var stored = (await env.Summaries.GetAsync(result.Id!.Value, default))!;
        Assert.Equal(2, stored.Attempts);
        Assert.Equal((2400, 600), (stored.InputTokens, stored.OutputTokens));
    }

    [Fact]
    public async Task A_right_but_stiff_answer_is_reworded_once()
    {
        var model = new FakeModel();
        await using var env = await CreateAsync(model);
        model.Answers.Enqueue(turns => Answer(Valid(FireIdsIn(turns)[0], note: "Two engines were dispatched.")));
        model.Answers.Enqueue(turns => Answer(Valid(FireIdsIn(turns)[0])));

        var result = await env.Summaries.WriteNowAsync("Maria", default);

        Assert.Equal(SummaryOutcome.Written, result.Outcome);
        var feedback = model.Calls[1][3].Text;
        Assert.StartsWith("That answer is right, but fix its wording:", feedback);
        Assert.Contains("Write \"sent\", not \"dispatched\".", feedback);

        var stored = (await env.Summaries.GetAsync(result.Id!.Value, default))!;
        Assert.Equal("The biggest fire of the week.", Assert.Single(stored.Summary.Fires).Summary);
        Assert.Equal(2, stored.Attempts);
    }

    [Fact]
    public async Task A_right_answer_stands_when_its_rewording_breaks()
    {
        var model = new FakeModel();
        await using var env = await CreateAsync(model);
        model.Answers.Enqueue(turns => Answer(Valid(FireIdsIn(turns)[0], note: "Two engines were dispatched.")));
        model.Answers.Enqueue(_ => Answer("not json"));

        var result = await env.Summaries.WriteNowAsync("Maria", default);

        Assert.Equal(SummaryOutcome.Written, result.Outcome);
        var stored = (await env.Summaries.GetAsync(result.Id!.Value, default))!;
        Assert.Equal("Two engines were dispatched.", Assert.Single(stored.Summary.Fires).Summary);
        Assert.Equal(2, stored.Attempts);
        Assert.Equal((2400, 600), (stored.InputTokens, stored.OutputTokens));
    }

    [Fact]
    public async Task Two_wrong_answers_store_nothing()
    {
        var model = new FakeModel();
        await using var env = await CreateAsync(model);
        model.Answers.Enqueue(_ => Answer("not json"));
        model.Answers.Enqueue(_ => Answer("""{"headline": "Only a headline"}"""));

        var result = await env.Summaries.WriteNowAsync("Maria", default);

        Assert.Equal(SummaryOutcome.Failed, result.Outcome);
        Assert.Contains("\"overview\" must be a string", result.Problem);
        Assert.Empty(await env.Summaries.ListAsync(10, default));
    }

    [Fact]
    public async Task A_quiet_week_is_written_without_the_model_and_only_once()
    {
        var model = new FakeModel();
        await using var env = await CreateAsync(model);

        // The last complete week is 3–9 August: before the sample's fires.
        var first = await env.Summaries.WriteLastWeekAsync(default);
        var again = await env.Summaries.WriteLastWeekAsync(default);

        Assert.Equal(SummaryOutcome.Written, first.Outcome);
        Assert.Equal(new SummaryRunResult(SummaryOutcome.AlreadyWritten, first.Id), again);
        Assert.Empty(model.Calls);
        var stored = (await env.Summaries.GetAsync(first.Id!.Value, default))!;
        Assert.Equal("none", stored.Model);
        Assert.Equal(SummaryKind.Weekly, stored.Kind);
        Assert.Equal("3–9 August 2026", stored.Period);
        Assert.Equal(new DateTimeOffset(2026, 8, 2, 21, 0, 0, TimeSpan.Zero), stored.PeriodStart);
        Assert.Empty(stored.Summary.Fires);
    }

    [Fact]
    public async Task Last_week_with_fires_is_written_by_the_model_on_Monday()
    {
        var model = new FakeModel();
        await using var env = await CreateAsync(model);
        model.Answers.Enqueue(turns => Answer(Valid(FireIdsIn(turns)[0])));

        // Monday 17 August, 10:00 in Athens: 10–16 August is over and holds the fires.
        env.Clock.Advance(TimeSpan.FromDays(3) + TimeSpan.FromHours(1));
        var result = await env.Summaries.WriteLastWeekAsync(default);

        Assert.Equal(SummaryOutcome.Written, result.Outcome);
        var stored = (await env.Summaries.GetAsync(result.Id!.Value, default))!;
        Assert.Equal("10–16 August 2026", stored.Period);
        Assert.Equal(SummaryKind.Weekly, stored.Kind);
        Assert.Equal(3, stored.Facts.Fires.Seen);
    }

    [Fact]
    public async Task Only_one_summary_is_written_at_a_time()
    {
        var model = new FakeModel();
        await using var env = await CreateAsync(model);
        var release = new TaskCompletionSource();
        model.Answers.Enqueue(turns =>
        {
            release.Task.Wait(TimeSpan.FromSeconds(30));
            return Answer(Valid(FireIdsIn(turns)[0]));
        });

        var slow = Task.Run(() => env.Summaries.WriteNowAsync("Maria", default));
        await model.Started.Task.WaitAsync(TimeSpan.FromSeconds(30));

        await using (var other = env.Services.CreateAsyncScope())
        {
            var second = await other.ServiceProvider.GetRequiredService<SummaryService>().WriteNowAsync("Nick", default);
            Assert.Equal(SummaryOutcome.Busy, second.Outcome);
        }

        release.SetResult();
        Assert.Equal(SummaryOutcome.Written, (await slow).Outcome);
    }

    [Fact]
    public async Task Without_an_api_key_summaries_are_off()
    {
        await using var env = await CreateAsync(model: null);

        var result = await env.Summaries.WriteNowAsync("Maria", default);

        Assert.Equal(SummaryOutcome.Off, result.Outcome);
        Assert.False(env.Summaries.Enabled);
    }

    // ---------- Helpers ----------

    private static ModelAnswer Answer(string text) => new(text, "fake/model-1", 1200, 300, CutOff: false);

    private static string Valid(long fireId, string note = "The biggest fire of the week.") => JsonSerializer.Serialize(new
    {
        headline = "A busy week near Parnitha.",
        overview = "Three fires were seen, all new this week.",
        fires = new[] { new { fireId, summary = note } },
        response = "One engine was sent.",
        watch = new[] { "Keep an eye on the confirmed fire." },
        dataNote = (string?)null,
    });

    /// <summary>The top fires' ids, read back from the facts the model was given.</summary>
    private static List<long> FireIdsIn(IReadOnlyList<ChatTurn> turns)
    {
        using var facts = JsonDocument.Parse(turns[1].Text);
        return facts.RootElement.GetProperty("topFires").EnumerateArray().Select(f => f.GetProperty("id").GetInt64()).ToList();
    }

    private sealed class FakeModel : ISummaryModel
    {
        public Queue<Func<IReadOnlyList<ChatTurn>, ModelAnswer>> Answers { get; } = new();
        public List<IReadOnlyList<ChatTurn>> Calls { get; } = [];
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public Task<ModelAnswer> AskAsync(IReadOnlyList<ChatTurn> conversation, CancellationToken ct)
        {
            Calls.Add(conversation.ToList());
            Started.TrySetResult();
            var next = Answers.Dequeue();
            return Task.Run(() => next(conversation), ct);
        }
    }

    private async Task<Env> CreateAsync(FakeModel? model = null)
    {
        var clock = new MutableClock(Now);
        var services = await postgis.CreateServicesAsync(Now, s =>
        {
            s.AddSingleton<TimeProvider>(clock);
            if (model is not null)
            {
                s.AddSingleton<ISummaryModel>(model);
                s.Configure<LlmOptions>(o => o.ApiKey = "test-key");
            }
        });

        await using (var scope = services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<IngestionService>().RunOnceAsync(default);
        }

        var root = services.CreateAsyncScope();
        var bySize = await root.ServiceProvider.GetRequiredService<PyroLensDbContext>().Incidents.AsNoTracking()
            .OrderByDescending(i => i.DetectionCount).Select(i => i.Id).ToListAsync();
        return new Env(services, root, clock, bySize[0]);
    }

    private sealed class Env(ServiceProvider services, AsyncServiceScope scope, MutableClock clock, long parnitha) : IAsyncDisposable
    {
        public ServiceProvider Services { get; } = services;
        public MutableClock Clock { get; } = clock;
        public long Parnitha { get; } = parnitha;
        public PyroLensDbContext Db => scope.ServiceProvider.GetRequiredService<PyroLensDbContext>();
        public ReportService Reports => scope.ServiceProvider.GetRequiredService<ReportService>();
        public SummaryService Summaries => scope.ServiceProvider.GetRequiredService<SummaryService>();

        /// <summary>Confirms the fire, sends a unit and reserves the airspace over it.</summary>
        public async Task ConfirmAndSendAsync(long incident, string callsign)
        {
            await using var s = Services.CreateAsyncScope();
            var p = s.ServiceProvider;
            var db = p.GetRequiredService<PyroLensDbContext>();
            var unit = await db.Resources.AsNoTracking().Where(r => r.Callsign == callsign).Select(r => r.Id).SingleAsync();
            var now = Clock.GetUtcNow();

            Assert.Equal(Outcome.Ok, (await p.GetRequiredService<IncidentOperations>()
                .ChangeStatusAsync(incident, IncidentStatus.Detected, IncidentStatus.Confirmed, Actor, null, default)).Outcome);
            Assert.Equal(Outcome.Ok, (await p.GetRequiredService<ResourceOperations>().ReserveAsync(unit, incident, Actor, default)).Outcome);
            Assert.Equal(Outcome.Ok, (await p.GetRequiredService<ResourceOperations>().AssignAsync(unit, incident, Actor, default)).Outcome);
            Assert.Equal(Outcome.Ok, (await p.GetRequiredService<AirspaceOperations>()
                .ReserveAsync(incident, AirspaceLevel.Low, 1000, now, now.AddHours(2), Actor, default)).Outcome);
        }

        public async ValueTask DisposeAsync()
        {
            await scope.DisposeAsync();
            await Services.DisposeAsync();
        }
    }
}
