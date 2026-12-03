using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.Extensions.Options;
using PyroLens.Core.Users;
using PyroLens.Infrastructure.Operations;
using PyroLens.Infrastructure.Users;

namespace PyroLens.Api;

public sealed class AuthOptions
{
    public const string Section = "Auth";

    /// <summary>How long a session lasts without being used. Every use extends it.</summary>
    public TimeSpan SessionLifetime { get; set; } = TimeSpan.FromHours(12);

    /// <summary>
    /// How often a session is checked against its account. A switched-off account, a new password or a new role
    /// ends the sessions within this time. Zero checks on every request (the tests do).
    /// </summary>
    public TimeSpan SessionCheckInterval { get; set; } = TimeSpan.FromMinutes(2);

    /// <summary>The first admin, created at start when no account has this username. Set both, as secrets.</summary>
    public string? AdminUsername { get; set; }

    public string? AdminPassword { get; set; }
}

/// <summary>Who may do what. Anyone can look; signed-in people act; admins also manage the accounts.</summary>
public static class Policies
{
    public const string Dispatcher = "dispatcher";
    public const string Admin = "admin";
}

public sealed record LoginRequest(string? Username, string? Password);

public sealed record SessionDto(long Id, string Username, string DisplayName, Role Role);

/// <param name="User">Null when nobody is signed in.</param>
public sealed record MeDto(SessionDto? User);

public sealed record PasswordChangeRequest(string? CurrentPassword, string? NewPassword);

public sealed record NewUserRequest(string? Username, string? DisplayName, Role Role, string? Password);

/// <summary>What to change; leave a field out to keep it.</summary>
public sealed record UserPatchRequest(string? DisplayName, Role? Role, bool? Disabled, string? NewPassword);

public static class AuthEndpoints
{
    public const string Scheme = CookieAuthenticationDefaults.AuthenticationScheme;
    public const string CookieName = "pyrolens_session";
    public const string SignInPolicy = "sign-in";

    private const string StampClaim = "pyrolens:stamp";
    private const string DisplayNameClaim = "pyrolens:name";
    private const string CheckedAtItem = "pyrolens:checked";

    public static RouteGroupBuilder MapAuthEndpoints(this RouteGroupBuilder api)
    {
        var auth = api.MapGroup("/auth");
        auth.MapGet("/me", Me);
        auth.MapPost("/login", Login).RequireRateLimiting(SignInPolicy);
        auth.MapPost("/logout", (Delegate)Logout); // the cast keeps the 204: as a plain RequestDelegate the result would be dropped
        auth.MapPost("/password", ChangePassword).RequireAuthorization(Policies.Dispatcher).RequireRateLimiting(SignInPolicy);

        var users = api.MapGroup("/users").RequireAuthorization(Policies.Admin).RequireRateLimiting(OperationsEndpoints.RateLimitPolicy);
        users.MapGet("", ListUsers);
        users.MapPost("", CreateUser);
        users.MapPatch("/{id:long}", UpdateUser);
        return api;
    }

    /// <summary>Cookie sign-in for the API: answers 401/403 instead of redirecting, and checks sessions as they are used.</summary>
    public static void ConfigureCookie(CookieAuthenticationOptions o, AuthOptions settings)
    {
        o.Cookie.Name = CookieName;
        o.Cookie.HttpOnly = true;                              // scripts on the page cannot read it
        o.Cookie.SameSite = SameSiteMode.Strict;               // other sites cannot send it, so they cannot act as you
        o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest; // https in production (see UseForwardedHeaders)
        o.ExpireTimeSpan = settings.SessionLifetime;
        o.SlidingExpiration = true;
        o.Events.OnRedirectToLogin = context => Results.Problem(
            title: "Sign in first", detail: "Sign in to do this.", statusCode: StatusCodes.Status401Unauthorized)
            .ExecuteAsync(context.HttpContext);
        o.Events.OnRedirectToAccessDenied = context => Results.Problem(
            title: "Not allowed", detail: "Only admins can do this.", statusCode: StatusCodes.Status403Forbidden)
            .ExecuteAsync(context.HttpContext);
        o.Events.OnValidatePrincipal = ValidateSessionAsync;
    }

    /// <summary>Who acted, for the timeline and the report log: the signed-in person's name.</summary>
    internal static string Actor(HttpContext http) =>
        http.User.FindFirstValue(DisplayNameClaim) ?? http.User.Identity?.Name ?? "dispatcher";

    internal static bool IsSignedIn(HttpContext http) => http.User.Identity?.IsAuthenticated == true;

    private static IResult Me(HttpContext http)
    {
        http.Response.Headers.CacheControl = "no-store";
        return TypedResults.Ok(new MeDto(Session(http.User)));
    }

    private static async Task<IResult> Login(LoginRequest body, HttpContext http, UserService users, TimeProvider clock, CancellationToken ct)
    {
        var result = await users.SignInAsync(body.Username, body.Password, ct);
        if (result.Outcome != Outcome.Ok)
        {
            return TypedResults.Problem(title: "Not signed in", detail: result.Message, statusCode: StatusCodes.Status401Unauthorized);
        }

        await StartSessionAsync(http, result.Value!, clock);
        return TypedResults.Ok(new MeDto(ToDto(result.Value!)));
    }

    private static async Task<IResult> Logout(HttpContext http)
    {
        await http.SignOutAsync(Scheme);
        return TypedResults.NoContent();
    }

    private static async Task<IResult> ChangePassword(
        PasswordChangeRequest body, HttpContext http, UserService users, TimeProvider clock, CancellationToken ct)
    {
        var result = await users.ChangePasswordAsync(UserId(http.User), body.CurrentPassword, body.NewPassword, ct);
        if (result.Outcome == Outcome.Ok)
        {
            // Other sessions end with the old stamp; this one carries on with the new one.
            await StartSessionAsync(http, result.Value!, clock);
        }

        return ToResult(result, ToDto);
    }

    private static async Task<IResult> ListUsers(UserService users, CancellationToken ct) =>
        TypedResults.Ok(await users.ListAsync(ct));

    private static async Task<IResult> CreateUser(NewUserRequest body, UserService users, CancellationToken ct)
    {
        var result = await users.CreateAsync(body.Username, body.DisplayName, body.Role, body.Password, ct);
        return result.Outcome == Outcome.Ok
            ? TypedResults.Created($"/api/users/{result.Value!.Id}", result.Value)
            : ToResult(result, u => u);
    }

    private static async Task<IResult> UpdateUser(
        long id, UserPatchRequest body, HttpContext http, UserService users, TimeProvider clock, CancellationToken ct)
    {
        var me = UserId(http.User);
        if (id == me && body.NewPassword is not null)
        {
            return TypedResults.Problem(
                title: "Not allowed", detail: "Change your own password with your current one, from your account menu.",
                statusCode: StatusCodes.Status422UnprocessableEntity);
        }

        var result = await users.UpdateAsync(id, new UserChanges(body.DisplayName, body.Role, body.Disabled, body.NewPassword), me, ct);

        // Your own new name shows at once rather than at the next session check.
        if (result.Outcome == Outcome.Ok && id == me
            && Guid.TryParse(http.User.FindFirstValue(StampClaim), out var stamp)
            && await users.FindSessionAsync(me, stamp, ct) is { } session)
        {
            await StartSessionAsync(http, session, clock);
        }

        return ToResult(result, u => u);
    }

    /// <summary>
    /// Every <see cref="AuthOptions.SessionCheckInterval"/>, looks the session's account up again: still there, still
    /// switched on and the same stamp (no new password or role since)? Then the session carries on with the current name;
    /// otherwise it ends.
    /// </summary>
    private static async Task ValidateSessionAsync(CookieValidatePrincipalContext context)
    {
        var services = context.HttpContext.RequestServices;
        var interval = services.GetRequiredService<IOptions<AuthOptions>>().Value.SessionCheckInterval;
        var now = services.GetRequiredService<TimeProvider>().GetUtcNow();

        if (context.Properties.Items.TryGetValue(CheckedAtItem, out var text)
            && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var checkedAt)
            && now - checkedAt < interval && checkedAt <= now)
        {
            return;
        }

        var principal = context.Principal;
        if (principal is null || !Guid.TryParse(principal.FindFirstValue(StampClaim), out var stamp)
            || !long.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var id))
        {
            await EndAsync(context);
            return;
        }

        SessionUser? session;
        try
        {
            session = await services.GetRequiredService<UserService>().FindSessionAsync(id, stamp, context.HttpContext.RequestAborted);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // The database is unreachable: keep the session and check again next time. Every action needs the
            // database anyway, so a session that should have ended can do nothing meanwhile.
            services.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(AuthEndpoints))
                .LogWarning(ex, "Could not check session of account {Id}", id);
            return;
        }

        if (session is null)
        {
            await EndAsync(context);
            return;
        }

        context.ReplacePrincipal(Principal(session));
        context.Properties.Items[CheckedAtItem] = now.ToString("O", CultureInfo.InvariantCulture);
        context.ShouldRenew = true;

        static async Task EndAsync(CookieValidatePrincipalContext context)
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(Scheme);
        }
    }

    private static Task StartSessionAsync(HttpContext http, SessionUser user, TimeProvider clock)
    {
        var properties = new AuthenticationProperties { IsPersistent = true };
        properties.Items[CheckedAtItem] = clock.GetUtcNow().ToString("O", CultureInfo.InvariantCulture);
        return http.SignInAsync(Scheme, Principal(user), properties);
    }

    private static ClaimsPrincipal Principal(SessionUser user) => new(new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString(CultureInfo.InvariantCulture)),
            new Claim(ClaimTypes.Name, user.Username),
            new Claim(DisplayNameClaim, user.DisplayName),
            new Claim(ClaimTypes.Role, RoleName(user.Role)),
            new Claim(StampClaim, user.SecurityStamp.ToString()),
        ],
        Scheme));

    internal static string RoleName(Role role) => role == Role.Admin ? Policies.Admin : "user";

    private static SessionDto? Session(ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true
            ? new SessionDto(
                UserId(user),
                user.Identity.Name ?? "",
                user.FindFirstValue(DisplayNameClaim) ?? user.Identity.Name ?? "",
                user.IsInRole(Policies.Admin) ? Role.Admin : Role.User)
            : null;

    private static long UserId(ClaimsPrincipal user) =>
        long.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), CultureInfo.InvariantCulture, out var id) ? id : 0;

    private static SessionDto ToDto(SessionUser user) => new(user.Id, user.Username, user.DisplayName, user.Role);

    private static IResult ToResult<T, TDto>(OperationResult<T> result, Func<T, TDto> map) => result.Outcome switch
    {
        Outcome.Ok => TypedResults.Ok(map(result.Value!)),
        Outcome.NotFound => TypedResults.Problem(title: "Not found", detail: result.Message, statusCode: StatusCodes.Status404NotFound),
        Outcome.Conflict => TypedResults.Problem(title: "Conflict", detail: result.Message, statusCode: StatusCodes.Status409Conflict),
        _ => TypedResults.Problem(title: "Not allowed", detail: result.Message, statusCode: StatusCodes.Status422UnprocessableEntity),
    };
}
