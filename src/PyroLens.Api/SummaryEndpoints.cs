using Microsoft.Extensions.Options;
using PyroLens.Infrastructure.Summaries;

namespace PyroLens.Api;

/// <param name="Enabled">Whether the server can write new summaries (it has an API key for the model).</param>
public sealed record SummaryListDto(bool Enabled, IReadOnlyList<SummaryListItem> Items);

/// <summary>Weekly summaries: anyone can read them; an admin can ask for one covering the last 7 days.</summary>
public static class SummaryEndpoints
{
    public const string WritePolicy = "summaries";
    private const int MaxList = 52;

    public static RouteGroupBuilder MapSummaryEndpoints(this RouteGroupBuilder api)
    {
        api.MapGet("/summaries", List);
        api.MapGet("/summaries/{id:long}", Get);
        api.MapPost("/summaries", Write)
            .RequireAuthorization(Policies.Admin)
            .RequireRateLimiting(WritePolicy);
        return api;
    }

    private static async Task<IResult> List(SummaryService summaries, CancellationToken ct, int limit = 12)
    {
        if (limit is < 1 or > MaxList)
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]> { ["limit"] = [$"Must be between 1 and {MaxList}."] });
        }

        return TypedResults.Ok(new SummaryListDto(summaries.Enabled, await summaries.ListAsync(limit, ct)));
    }

    private static async Task<IResult> Get(long id, SummaryService summaries, CancellationToken ct) =>
        await summaries.GetAsync(id, ct) is { } summary
            ? TypedResults.Ok(summary)
            : TypedResults.Problem(detail: $"Summary {id} does not exist.", statusCode: StatusCodes.Status404NotFound, title: "Not found");

    /// <summary>
    /// Writes a summary of the 7 days up to now. Takes as long as the model needs (usually a few seconds). It is not
    /// cancelled when the browser gives up: the summary is still saved and shows up in the list.
    /// </summary>
    private static async Task<IResult> Write(HttpContext http, SummaryService summaries, IHostApplicationLifetime lifetime)
    {
        var ct = lifetime.ApplicationStopping;
        var result = await summaries.WriteNowAsync(AuthEndpoints.Actor(http), ct);
        return result.Outcome switch
        {
            SummaryOutcome.Written => TypedResults.Created($"/api/summaries/{result.Id}", await summaries.GetAsync(result.Id!.Value, ct)),
            SummaryOutcome.Busy => TypedResults.Problem(detail: result.Problem, statusCode: StatusCodes.Status409Conflict, title: "Busy"),
            SummaryOutcome.Off => TypedResults.Problem(detail: result.Problem, statusCode: StatusCodes.Status503ServiceUnavailable, title: "Summaries are off"),
            _ => TypedResults.Problem(detail: result.Problem, statusCode: StatusCodes.Status502BadGateway, title: "No summary written"),
        };
    }
}

/// <summary>
/// Writes last week's summary once the week is over (Monday, Greek time). Looks every hour while the site is awake, so
/// on the free plan it is written soon after the first visit of the week; the database makes sure it is written once.
/// </summary>
public sealed class WeeklySummaryService(
    IServiceScopeFactory scopes,
    DatabaseReadiness readiness,
    IOptions<LlmOptions> options,
    ILogger<WeeklySummaryService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var o = options.Value;
        if (!o.Enabled)
        {
            logger.LogInformation("Weekly summaries are off: set Llm__ApiKey to turn them on");
            return;
        }

        if (!o.Weekly)
        {
            return;
        }

        await readiness.Migrated.WaitAsync(stoppingToken);
        using var timer = new PeriodicTimer(o.CheckEvery);
        do
        {
            await WriteIfDueAsync(o.CheckEvery, stoppingToken);
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task WriteIfDueAsync(TimeSpan every, CancellationToken ct)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var result = await scope.ServiceProvider.GetRequiredService<SummaryService>().WriteLastWeekAsync(ct);
            if (result.Outcome == SummaryOutcome.Failed)
            {
                logger.LogWarning("Last week's summary was not written: {Problem} Trying again in {Every}.", result.Problem, every);
            }
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            // An unhandled exception here would stop the whole web server; the next round tries again.
            logger.LogError(ex, "Last week's summary failed");
        }
    }
}
