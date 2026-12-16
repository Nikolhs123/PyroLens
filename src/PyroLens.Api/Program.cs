using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using NetTopologySuite.IO.Converters;
using PyroLens.Api;
using PyroLens.Infrastructure;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddPyroLensCore(builder.Configuration);
AddSignIn(builder);
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
    // Geometries (footprints, spread areas, airspace) are written as GeoJSON.
    o.SerializerOptions.Converters.Add(new GeoJsonConverterFactory());
});
builder.Services.AddProblemDetails();
builder.Services.AddSingleton<DatabaseReadiness>();
builder.Services.AddHostedService<DatabaseMigrationService>();
var liveRefreshProblem = AddLiveRefresh(builder);
builder.Services.AddHostedService<WeeklySummaryService>();
builder.Services.AddHealthChecks()
    .AddCheck<DatabaseHealthCheck>("postgres", tags: ["ready"]);

// The header in which the hosting proxy puts the visitor's address. Empty when there is no proxy.
var clientAddressHeader = builder.Configuration["ClientAddress:Header"];

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    // Dispatcher and admin actions: 30 a minute per client.
    options.AddPolicy(OperationsEndpoints.RateLimitPolicy, http => RateLimitPartition.GetFixedWindowLimiter(
        ClientAddress(http),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

    // Signing in and changing a password: 10 tries per 5 minutes per client. A person who mistypes is fine;
    // guessing passwords becomes hopeless (and each try costs the server a deliberately slow hash).
    options.AddPolicy(AuthEndpoints.SignInPolicy, http => RateLimitPartition.GetFixedWindowLimiter(
        ClientAddress(http),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(5), QueueLimit = 0 }));

    // Reports from the public: 3 per 10 minutes per client is plenty for a person and stops a script flooding the board.
    // A signed-in dispatcher logging phone calls is not limited.
    options.AddPolicy(ReportEndpoints.SubmitPolicy, http =>
        AuthEndpoints.IsSignedIn(http)
            ? RateLimitPartition.GetNoLimiter("signed-in")
            : RateLimitPartition.GetFixedWindowLimiter(
                ClientAddress(http),
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 3, Window = TimeSpan.FromMinutes(10), QueueLimit = 0 }));

    // Summaries on demand call a language model on a free plan with a daily quota: 10 an hour for all admins together.
    options.AddPolicy(SummaryEndpoints.WritePolicy, _ => RateLimitPartition.GetFixedWindowLimiter(
        "everyone",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromHours(1), QueueLimit = 0 }));
});

// The public map is the page a crowd opens during a big fire; one cached answer every 30 seconds serves them all.
builder.Services.AddOutputCache(options =>
    options.AddPolicy(ReportEndpoints.PublicCachePolicy, policy => policy.Expire(TimeSpan.FromSeconds(30))));

var app = builder.Build();

app.Logger.LogInformation("Rate limits tell visitors apart by {Source}",
    string.IsNullOrEmpty(clientAddressHeader) ? "the connection's address" : $"the {clientAddressHeader} header");

if (liveRefreshProblem is not null)
{
    app.Logger.LogWarning("Live refresh is off: {Problem}", liveRefreshProblem);
}

// Render ends HTTPS at its proxy and forwards plain HTTP with X-Forwarded-Proto: https. Trusting that header makes
// the request count as HTTPS, so the session cookie is marked Secure. Local runs stay on plain HTTP.
var forwarded = new ForwardedHeadersOptions { ForwardedHeaders = ForwardedHeaders.XForwardedProto };
forwarded.KnownNetworks.Clear();
forwarded.KnownProxies.Clear();
app.UseForwardedHeaders(forwarded);

app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.UseOutputCache();

// The map (web/, built into wwwroot by the Dockerfile) is served from the same origin as the API.
var staticFiles = new StaticFileOptions
{
    // index.html is always revalidated so a deploy shows up at once; the files in /assets have a content hash
    // in their names, so they can be cached for a year.
    OnPrepareResponse = context =>
    {
        context.Context.Response.Headers.CacheControl =
            context.File.Name.EndsWith(".html", StringComparison.OrdinalIgnoreCase) ? "no-cache"
            : context.Context.Request.Path.StartsWithSegments("/assets") ? "public, max-age=31536000, immutable"
            : "public, max-age=3600";
    },
};
app.UseDefaultFiles();
app.UseStaticFiles(staticFiles);

// The public page is the same web app at another address; the app reads the path and shows the citizen view.
app.MapFallbackToFile("/public/{**rest}", "index.html", staticFiles);

app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false });
app.MapHealthChecks("/health/ready", new HealthCheckOptions { Predicate = c => c.Tags.Contains("ready") });

var api = app.MapGroup("/api");
api.MapPyroLensEndpoints();
api.MapOperationsEndpoints();
api.MapReportEndpoints();
api.MapAuthEndpoints();
api.MapSummaryEndpoints();

app.Run();

// Accounts with roles, signed in with a cookie. The cookie's keys are kept in the database (DatabaseKeyRepository),
// so sessions survive restarts of the free web service.
static void AddSignIn(WebApplicationBuilder builder)
{
    var section = builder.Configuration.GetSection(AuthOptions.Section);
    builder.Services.Configure<AuthOptions>(section);
    var settings = section.Get<AuthOptions>() ?? new AuthOptions();

    builder.Services.AddDataProtection().SetApplicationName("PyroLens");
    builder.Services.AddOptions<KeyManagementOptions>()
        .Configure<IServiceScopeFactory>((o, scopes) => o.XmlRepository = new DatabaseKeyRepository(scopes));

    builder.Services.AddAuthentication(AuthEndpoints.Scheme).AddCookie(o => AuthEndpoints.ConfigureCookie(o, settings));
    builder.Services.AddAuthorizationBuilder()
        .AddPolicy(Policies.Dispatcher, p => p.RequireAuthenticatedUser())
        .AddPolicy(Policies.Admin, p => p.RequireAuthenticatedUser().RequireRole(Policies.Admin));
}

// The site runs the fire and weather jobs itself while awake (see LiveRefreshService). Only with real FIRMS data:
// in File mode it would load the synthetic sample into the live database. Returns why it is off, if it was asked for.
static string? AddLiveRefresh(WebApplicationBuilder builder)
{
    var refresh = builder.Configuration.GetSection(LiveRefreshOptions.Section).Get<LiveRefreshOptions>() ?? new LiveRefreshOptions();
    if (!refresh.Enabled)
    {
        return null;
    }

    var firms = builder.Configuration.GetSection(FirmsOptions.Section).Get<FirmsOptions>() ?? new FirmsOptions();
    if (firms.Mode != FirmsMode.Api || string.IsNullOrWhiteSpace(firms.MapKey))
    {
        return "LiveRefresh__Enabled is true, but it also needs Firms__Mode=Api and a Firms__MapKey.";
    }

    builder.Services.AddPyroLensIngestion(builder.Configuration);
    builder.Services.AddPyroLensForecasting(builder.Configuration);
    builder.Services.Configure<LiveRefreshOptions>(builder.Configuration.GetSection(LiveRefreshOptions.Section));
    builder.Services.AddHostedService<LiveRefreshService>();
    return null;
}

// Who a request comes from, for the rate limits. Behind a proxy every connection comes from the proxy, so the address is
// read from the one header that proxy sets itself. Never from X-Forwarded-For: proxies add to what the caller sent, so a
// caller who makes up a new first entry each time would never reach a limit.
string ClientAddress(HttpContext http) =>
    !string.IsNullOrEmpty(clientAddressHeader) && http.Request.Headers[clientAddressHeader].ToString() is { Length: > 0 } address
        ? address
        : http.Connection.RemoteIpAddress?.ToString() ?? "unknown";

public partial class Program;
