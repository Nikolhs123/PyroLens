using Microsoft.Extensions.Options;
using PyroLens.Infrastructure;
using PyroLens.Infrastructure.Operations;
using PyroLens.Infrastructure.Users;

namespace PyroLens.Api;

/// <summary>Completes once the database schema is up to date, for background work that needs the tables.</summary>
public sealed class DatabaseReadiness
{
    private readonly TaskCompletionSource _migrated = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public Task Migrated => _migrated.Task;

    internal void MarkMigrated() => _migrated.TrySetResult();
}

/// <summary>
/// Applies migrations in the background, retrying until the database answers. The API starts regardless,
/// so the map, /health/live and the logs stay available while the database is down or misconfigured;
/// /health/ready reports whether it can be reached.
/// </summary>
public sealed class DatabaseMigrationService(
    IServiceProvider services, DatabaseReadiness readiness, IOptions<AuthOptions> auth, ILogger<DatabaseMigrationService> logger)
    : BackgroundService
{
    private static readonly TimeSpan RetryDelay = TimeSpan.FromSeconds(30);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        for (var attempt = 1; !stoppingToken.IsCancellationRequested; attempt++)
        {
            try
            {
                await services.MigrateDatabaseAsync(stoppingToken);
                logger.LogInformation("Database is up to date");
                readiness.MarkMigrated();
                break;
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(ex, "Database migration attempt {Attempt} failed; retrying in {Delay}", attempt, RetryDelay);
                await Task.Delay(RetryDelay, stoppingToken);
            }
        }

        if (stoppingToken.IsCancellationRequested)
        {
            return;
        }

        try
        {
            await EnsureAdminAsync(stoppingToken);
        }
        catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
        {
            logger.LogError(ex, "Could not check the first admin account");
        }
    }

    /// <summary>Creates the admin named in Auth__AdminUsername / Auth__AdminPassword when that account does not exist yet.</summary>
    private async Task EnsureAdminAsync(CancellationToken ct)
    {
        await using var scope = services.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserService>();
        var settings = auth.Value;

        if (string.IsNullOrWhiteSpace(settings.AdminUsername) || string.IsNullOrEmpty(settings.AdminPassword))
        {
            if (!await users.AnyActiveAdminAsync(ct))
            {
                logger.LogWarning(
                    "There is no admin account, so nobody can sign in. Set Auth__AdminUsername and Auth__AdminPassword and restart.");
            }

            return;
        }

        var result = await users.EnsureAdminAsync(settings.AdminUsername, settings.AdminPassword, ct);
        switch (result.Outcome)
        {
            case Outcome.Ok:
                logger.LogInformation("Created the admin account {Username}", result.Value!.Username);
                break;
            case Outcome.Conflict:
                logger.LogDebug("{Message}", result.Message);
                break;
            default:
                logger.LogWarning("Auth__AdminUsername / Auth__AdminPassword not used: {Problem}", result.Message);
                break;
        }
    }
}
