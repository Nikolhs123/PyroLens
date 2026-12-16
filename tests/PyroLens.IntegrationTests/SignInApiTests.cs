using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using PyroLens.Core.Users;
using PyroLens.Infrastructure.Persistence;
using PyroLens.Infrastructure.Users;

namespace PyroLens.IntegrationTests;

/// <summary>
/// The real API over HTTP, with cookies, against PostgreSQL: who can do what, and when sessions end. Sessions are
/// checked against the database on every request here (in production every two minutes).
/// </summary>
[Collection(PostgisCollection.Name)]
public sealed class SignInApiTests(PostgisFixture postgis)
{
    private const string Password = "correct horse battery";

    [Fact]
    public async Task Anyone_can_look_but_only_signed_in_people_act()
    {
        await using var api = await StartAsync();
        var visitor = api.Client();

        var me = await visitor.GetFromJsonAsync<JsonElement>("/api/auth/me");
        var act = await visitor.PostAsJsonAsync("/api/incidents/1/status", new { from = "detected", to = "confirmed" });
        var users = await visitor.GetAsync("/api/users");

        Assert.Equal(JsonValueKind.Null, me.GetProperty("user").ValueKind);
        Assert.Equal(HttpStatusCode.OK, (await visitor.GetAsync("/api/incidents")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, act.StatusCode);
        Assert.Equal("Sign in to do this.", (await act.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("detail").GetString());
        Assert.Equal(HttpStatusCode.Unauthorized, users.StatusCode);
    }

    [Fact]
    public async Task A_dispatcher_acts_but_cannot_manage_people()
    {
        await using var api = await StartAsync();
        await api.AddAsync("maria.k", Role.User);
        var maria = api.Client();

        var login = await maria.PostAsJsonAsync("/api/auth/login", new { username = "maria.k", password = Password });
        var me = await maria.GetFromJsonAsync<JsonElement>("/api/auth/me");
        // Past the sign-in check: the fire just does not exist.
        var act = await maria.PostAsJsonAsync("/api/incidents/999/status", new { from = "detected", to = "confirmed" });
        var users = await maria.GetAsync("/api/users");

        Assert.Equal(HttpStatusCode.OK, login.StatusCode);
        var cookie = Assert.Single(login.Headers.GetValues("Set-Cookie"));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("user", me.GetProperty("user").GetProperty("role").GetString());
        Assert.Equal(HttpStatusCode.NotFound, act.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, users.StatusCode);
    }

    [Fact]
    public async Task Wrong_passwords_and_unknown_people_get_the_same_answer()
    {
        await using var api = await StartAsync();
        await api.AddAsync("maria.k", Role.User);
        var client = api.Client();

        var wrong = await client.PostAsJsonAsync("/api/auth/login", new { username = "maria.k", password = "not her password" });
        var unknown = await client.PostAsJsonAsync("/api/auth/login", new { username = "nobody", password = Password });

        Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, unknown.StatusCode);
        Assert.Equal(await Detail(wrong), await Detail(unknown));
        Assert.False(wrong.Headers.Contains("Set-Cookie"));
    }

    [Fact]
    public async Task Signing_in_is_rate_limited()
    {
        await using var api = await StartAsync();
        var client = api.Client();

        var answers = new List<HttpStatusCode>();
        for (var i = 0; i < 11; i++)
        {
            answers.Add((await client.PostAsJsonAsync("/api/auth/login", new { username = "nobody", password = "guess " + i })).StatusCode);
        }

        Assert.All(answers.Take(10), s => Assert.Equal(HttpStatusCode.Unauthorized, s));
        Assert.Equal(HttpStatusCode.TooManyRequests, answers[10]);
    }

    [Fact]
    public async Task A_made_up_forwarded_address_does_not_dodge_the_sign_in_limit()
    {
        await using var api = await StartAsync();
        var client = api.Client();

        var answers = new List<HttpStatusCode>();
        for (var i = 0; i < 11; i++)
        {
            answers.Add(await GuessAsync(client, ("X-Forwarded-For", $"203.0.113.{i}")));
        }

        Assert.All(answers.Take(10), s => Assert.Equal(HttpStatusCode.Unauthorized, s));
        Assert.Equal(HttpStatusCode.TooManyRequests, answers[10]);
    }

    [Fact]
    public async Task Behind_the_proxy_each_visitor_has_their_own_sign_in_limit()
    {
        await using var api = await StartAsync(configure: web => web.UseSetting("ClientAddress:Header", "CF-Connecting-IP"));
        var client = api.Client();

        for (var i = 0; i < 10; i++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, await GuessAsync(client, ("CF-Connecting-IP", "203.0.113.7")));
        }

        // The same visitor is stopped, also with a made-up X-Forwarded-For. Somebody else can still sign in.
        Assert.Equal(HttpStatusCode.TooManyRequests, await GuessAsync(client, ("CF-Connecting-IP", "203.0.113.7"), ("X-Forwarded-For", "198.51.100.1")));
        Assert.Equal(HttpStatusCode.Unauthorized, await GuessAsync(client, ("CF-Connecting-IP", "203.0.113.8")));
    }

    [Fact]
    public async Task An_admin_adds_a_person_and_switching_them_off_ends_their_session()
    {
        await using var api = await StartAsync();
        await api.AddAsync("admin", Role.Admin);
        var admin = await api.SignedInAsync("admin");

        var added = await admin.PostAsJsonAsync("/api/users", new { username = "Maria.K", displayName = "Maria K.", role = "user", password = Password });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var id = (await added.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt64();

        var maria = await api.SignedInAsync("maria.k");
        Assert.Equal("Maria K.", await DisplayName(maria));

        var off = await admin.PatchAsJsonAsync($"/api/users/{id}", new { disabled = true });

        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
        Assert.Null(await DisplayName(maria));
        var again = await maria.PostAsJsonAsync("/api/auth/login", new { username = "maria.k", password = Password });
        Assert.Equal(HttpStatusCode.Unauthorized, again.StatusCode);
    }

    [Fact]
    public async Task Admins_cannot_demote_themselves()
    {
        await using var api = await StartAsync();
        var id = await api.AddAsync("admin", Role.Admin);
        var admin = await api.SignedInAsync("admin");

        var demote = await admin.PatchAsJsonAsync($"/api/users/{id}", new { role = "user" });
        var ownPassword = await admin.PatchAsJsonAsync($"/api/users/{id}", new { newPassword = "a brand new password" });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, demote.StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, ownPassword.StatusCode);
    }

    [Fact]
    public async Task A_new_password_keeps_this_session_and_ends_the_others()
    {
        await using var api = await StartAsync();
        await api.AddAsync("maria.k", Role.User);
        var laptop = await api.SignedInAsync("maria.k");
        var phone = await api.SignedInAsync("maria.k");

        var changed = await laptop.PostAsJsonAsync("/api/auth/password", new { currentPassword = Password, newPassword = "a brand new password" });

        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.Equal("maria.k", await DisplayName(laptop));
        Assert.Null(await DisplayName(phone));
    }

    [Fact]
    public async Task Signed_in_people_read_the_notes_in_reports_and_record_who_reviewed()
    {
        await using var api = await StartAsync();
        await api.AddAsync("maria.k", Role.User);
        var maria = await api.SignedInAsync("maria.k");
        var visitor = api.Client();

        var sent = await visitor.PostAsJsonAsync("/api/public/reports", new { latitude = 37.98, longitude = 23.73, kind = "smoke", note = "behind the hill" });
        var id = (await sent.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt64();

        var seenByVisitor = (await visitor.GetFromJsonAsync<JsonElement>("/api/reports")).EnumerateArray().Single();
        var seenByMaria = (await maria.GetFromJsonAsync<JsonElement>("/api/reports")).EnumerateArray().Single();
        var reviewed = await maria.PostAsJsonAsync($"/api/reports/{id}/review", new { status = "seen" });

        Assert.Equal(JsonValueKind.Null, seenByVisitor.GetProperty("note").ValueKind);
        Assert.Equal("behind the hill", seenByMaria.GetProperty("note").GetString());
        Assert.Equal("maria.k", (await reviewed.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reviewedBy").GetString());
    }

    [Fact]
    public async Task Sessions_survive_a_restart_because_the_keys_are_in_the_database()
    {
        var connectionString = await postgis.CreateDatabaseAsync();
        string cookie;
        await using (var first = await StartAsync(connectionString))
        {
            await first.AddAsync("maria.k", Role.User);
            var login = await first.Client().PostAsJsonAsync("/api/auth/login", new { username = "maria.k", password = Password });
            cookie = login.Headers.GetValues("Set-Cookie").Single().Split(';')[0];
        }

        // A new server process: nothing in memory, the same database.
        await using var second = await StartAsync(connectionString);
        var client = second.Client(handleCookies: false);
        client.DefaultRequestHeaders.Add("Cookie", cookie);

        Assert.Equal("maria.k", await DisplayName(client));
        await using var scope = second.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PyroLensDbContext>();
        Assert.Equal(1, await db.Database.SqlQuery<int>($"""SELECT count(*)::int AS "Value" FROM data_protection_keys""").SingleAsync());
    }

    /// <summary>One wrong guess at a password, sent with the given headers.</summary>
    private static async Task<HttpStatusCode> GuessAsync(HttpClient client, params (string Name, string Value)[] headers)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/login")
        {
            Content = JsonContent.Create(new { username = "nobody", password = "a wrong guess" }),
        };
        foreach (var (name, value) in headers)
        {
            request.Headers.Add(name, value);
        }

        using var response = await client.SendAsync(request);
        return response.StatusCode;
    }

    private static async Task<string?> DisplayName(HttpClient client)
    {
        var me = await client.GetFromJsonAsync<JsonElement>("/api/auth/me");
        return me.GetProperty("user").ValueKind == JsonValueKind.Null ? null : me.GetProperty("user").GetProperty("displayName").GetString();
    }

    private static async Task<string?> Detail(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("detail").GetString();

    [Fact]
    public async Task Anyone_reads_summaries_but_only_admins_ask_for_one()
    {
        // A key, so summaries are on; the database is empty, so the week is quiet and no model is called.
        await using var api = await StartAsync(configure: web =>
        {
            web.UseSetting("Llm:ApiKey", "test-key");
            web.UseSetting("Llm:Weekly", "false");
        });
        await api.AddAsync("maria.k", Role.User);
        await api.AddAsync("admin", Role.Admin);
        var visitor = api.Client();
        var maria = await api.SignedInAsync("maria.k");
        var admin = await api.SignedInAsync("admin");

        var before = await visitor.GetFromJsonAsync<JsonElement>("/api/summaries");
        var byVisitor = await visitor.PostAsync("/api/summaries", null);
        var byMaria = await maria.PostAsync("/api/summaries", null);
        var byAdmin = await admin.PostAsync("/api/summaries", null);

        Assert.True(before.GetProperty("enabled").GetBoolean());
        Assert.Equal(0, before.GetProperty("items").GetArrayLength());
        Assert.Equal(HttpStatusCode.Unauthorized, byVisitor.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, byMaria.StatusCode);
        Assert.Equal(HttpStatusCode.Created, byAdmin.StatusCode);

        var written = await byAdmin.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("onDemand", written.GetProperty("kind").GetString());
        Assert.Equal("admin", written.GetProperty("createdBy").GetString());
        Assert.Equal("none", written.GetProperty("model").GetString());
        Assert.Equal(0, written.GetProperty("facts").GetProperty("fires").GetProperty("seen").GetInt32());
        Assert.StartsWith("A quiet week", written.GetProperty("summary").GetProperty("headline").GetString());

        var id = written.GetProperty("id").GetInt64();
        var listed = (await visitor.GetFromJsonAsync<JsonElement>("/api/summaries")).GetProperty("items").EnumerateArray().Single();
        Assert.Equal(id, listed.GetProperty("id").GetInt64());
        Assert.Equal(HttpStatusCode.OK, (await visitor.GetAsync($"/api/summaries/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync("/api/summaries/999")).StatusCode);
    }

    [Fact]
    public async Task Without_a_key_summaries_are_off()
    {
        await using var api = await StartAsync();
        await api.AddAsync("admin", Role.Admin);
        var admin = await api.SignedInAsync("admin");

        var list = await admin.GetFromJsonAsync<JsonElement>("/api/summaries");
        var write = await admin.PostAsync("/api/summaries", null);

        Assert.False(list.GetProperty("enabled").GetBoolean());
        Assert.Equal(HttpStatusCode.ServiceUnavailable, write.StatusCode);
    }

    private async Task<Api> StartAsync(string? connectionString = null, Action<IWebHostBuilder>? configure = null)
    {
        connectionString ??= await postgis.CreateDatabaseAsync();
        // Migrates the new database before the API starts, so the tests do not race its background migration.
        await (await postgis.CreateServicesAsync(connectionString, DateTimeOffset.UtcNow)).DisposeAsync();

        var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(web =>
        {
            web.UseEnvironment("Testing");
            web.UseSetting("ConnectionStrings:PyroLens", connectionString);
            web.UseSetting("Auth:SessionCheckInterval", "00:00:00");
            web.UseSetting("LiveRefresh:Enabled", "false");
            configure?.Invoke(web);
        });
        return new Api(factory);
    }

    private sealed class Api(WebApplicationFactory<Program> factory) : IAsyncDisposable
    {
        public IServiceProvider Services => factory.Services;

        public HttpClient Client(bool handleCookies = true) =>
            factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = handleCookies });

        public async Task<long> AddAsync(string username, Role role)
        {
            await using var scope = factory.Services.CreateAsyncScope();
            var result = await scope.ServiceProvider.GetRequiredService<UserService>().CreateAsync(username, username, role, Password, default);
            return result.Value!.Id;
        }

        public async Task<HttpClient> SignedInAsync(string username)
        {
            var client = Client();
            var login = await client.PostAsJsonAsync("/api/auth/login", new { username, password = Password });
            Assert.Equal(HttpStatusCode.OK, login.StatusCode);
            return client;
        }

        public ValueTask DisposeAsync() => factory.DisposeAsync();
    }
}
