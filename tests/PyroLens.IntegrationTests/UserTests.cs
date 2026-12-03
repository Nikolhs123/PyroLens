using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using PyroLens.Core.Users;
using PyroLens.Infrastructure.Operations;
using PyroLens.Infrastructure.Persistence;
using PyroLens.Infrastructure.Users;

namespace PyroLens.IntegrationTests;

/// <summary>Accounts and signing in, against PostgreSQL.</summary>
[Collection(PostgisCollection.Name)]
public sealed class UserTests(PostgisFixture postgis)
{
    private static readonly DateTimeOffset Now = new(2026, 12, 3, 9, 0, 0, TimeSpan.Zero);
    private const string Password = "correct horse battery";

    [Fact]
    public async Task Signing_in_checks_the_password_and_records_when()
    {
        await using var env = await CreateAsync();
        await env.AddAsync("maria.k", Role.User);

        var signedIn = await env.Users.SignInAsync("  Maria.K ", Password, default);
        var wrong = await env.Users.SignInAsync("maria.k", "correct horse batterY", default);
        var unknown = await env.Users.SignInAsync("nobody", Password, default);

        Assert.Equal(Outcome.Ok, signedIn.Outcome);
        Assert.Equal("maria.k", signedIn.Value!.Username);
        Assert.Equal(Role.User, signedIn.Value.Role);
        // Wrong password and unknown user get the same answer, so it does not tell which usernames exist.
        Assert.Equal(UserService.WrongCredentials, wrong.Message);
        Assert.Equal(UserService.WrongCredentials, unknown.Message);
        Assert.Equal(Now, (await env.Db.Users.SingleAsync()).LastLoginAt);
    }

    [Fact]
    public async Task Usernames_are_unique_whatever_the_case()
    {
        await using var env = await CreateAsync();
        await env.AddAsync("maria.k", Role.User);

        var again = await env.Users.CreateAsync("Maria.K", "Another Maria", Role.User, Password, default);

        Assert.Equal(Outcome.Conflict, again.Outcome);
        Assert.Equal(1, await env.Db.Users.CountAsync());
    }

    [Theory]
    [InlineData("ab", "Maria", Password)]          // username too short
    [InlineData("maria.k", "   ", Password)]       // no name
    [InlineData("maria.k", "Maria", "too short")]  // password
    [InlineData("maria.k", "Maria", "maria.k")]    // password is the username (and short)
    public async Task Bad_accounts_are_refused(string username, string displayName, string password)
    {
        await using var env = await CreateAsync();

        var result = await env.Users.CreateAsync(username, displayName, Role.User, password, default);

        Assert.Equal(Outcome.Invalid, result.Outcome);
        Assert.Equal(0, await env.Db.Users.CountAsync());
    }

    [Fact]
    public async Task Passwords_are_stored_only_as_slow_salted_hashes()
    {
        await using var env = await CreateAsync();
        await env.AddAsync("maria.k", Role.User);

        var stored = (await env.Db.Users.SingleAsync()).PasswordHash;

        Assert.DoesNotContain(Password, stored);
        Assert.StartsWith($"pbkdf2-sha512${PasswordHasher.Iterations}$", stored);
    }

    [Fact]
    public async Task Old_hashes_are_upgraded_when_their_owner_signs_in()
    {
        await using var env = await CreateAsync();
        var id = await env.AddAsync("maria.k", Role.User);
        var weak = PasswordHasher.Hash(Password, iterations: 1_000);
        await env.Db.Users.Where(u => u.Id == id).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, weak));

        Assert.Equal(Outcome.Ok, (await env.Users.SignInAsync("maria.k", Password, default)).Outcome);

        var stored = await env.Db.Users.AsNoTracking().Where(u => u.Id == id).Select(u => u.PasswordHash).SingleAsync();
        Assert.StartsWith($"pbkdf2-sha512${PasswordHasher.Iterations}$", stored);
        Assert.Equal(PasswordCheck.Right, PasswordHasher.Verify(Password, stored));
    }

    [Fact]
    public async Task A_switched_off_account_cannot_sign_in_and_its_sessions_end()
    {
        await using var env = await CreateAsync();
        var admin = await env.AddAsync("admin", Role.Admin);
        var maria = await env.AddAsync("maria.k", Role.User);
        var session = (await env.Users.SignInAsync("maria.k", Password, default)).Value!;

        var off = await env.Users.UpdateAsync(maria, new UserChanges(Disabled: true), admin, default);

        Assert.True(off.Value!.Disabled);
        Assert.Null(await env.Users.FindSessionAsync(maria, session.SecurityStamp, default));
        var again = await env.Users.SignInAsync("maria.k", Password, default);
        Assert.Equal(Outcome.Invalid, again.Outcome);
        Assert.NotEqual(UserService.WrongCredentials, again.Message);

        await env.Users.UpdateAsync(maria, new UserChanges(Disabled: false), admin, default);
        Assert.Equal(Outcome.Ok, (await env.Users.SignInAsync("maria.k", Password, default)).Outcome);
    }

    [Fact]
    public async Task A_new_role_or_password_ends_sessions_but_a_new_name_does_not()
    {
        await using var env = await CreateAsync();
        var admin = await env.AddAsync("admin", Role.Admin);
        var maria = await env.AddAsync("maria.k", Role.User);
        var stamp = (await env.Users.SignInAsync("maria.k", Password, default)).Value!.SecurityStamp;

        await env.Users.UpdateAsync(maria, new UserChanges(DisplayName: "Maria Kosta"), admin, default);
        var renamed = await env.Users.FindSessionAsync(maria, stamp, default);
        Assert.Equal("Maria Kosta", renamed!.DisplayName);

        await env.Users.UpdateAsync(maria, new UserChanges(Role: Role.Admin), admin, default);
        Assert.Null(await env.Users.FindSessionAsync(maria, stamp, default));

        stamp = (await env.Users.SignInAsync("maria.k", Password, default)).Value!.SecurityStamp;
        await env.Users.UpdateAsync(maria, new UserChanges(NewPassword: "another long password"), admin, default);
        Assert.Null(await env.Users.FindSessionAsync(maria, stamp, default));
        Assert.Equal(Outcome.Ok, (await env.Users.SignInAsync("maria.k", "another long password", default)).Outcome);
    }

    [Fact]
    public async Task Admins_cannot_demote_or_switch_off_themselves()
    {
        await using var env = await CreateAsync();
        var admin = await env.AddAsync("admin", Role.Admin);

        var demote = await env.Users.UpdateAsync(admin, new UserChanges(Role: Role.User), admin, default);
        var off = await env.Users.UpdateAsync(admin, new UserChanges(Disabled: true), admin, default);

        Assert.Equal(Outcome.Invalid, demote.Outcome);
        Assert.Equal(Outcome.Invalid, off.Outcome);
        Assert.True(await env.Users.AnyActiveAdminAsync(default));
    }

    [Fact]
    public async Task Two_admins_demoting_each_other_still_leave_one()
    {
        await using var env = await CreateAsync();
        var anna = await env.AddAsync("anna", Role.Admin);
        var nikos = await env.AddAsync("nikos", Role.Admin);

        // Anna demotes Nikos; then Nikos, whose page still shows him as admin, tries to demote Anna.
        var first = await env.Users.UpdateAsync(nikos, new UserChanges(Role: Role.User), anna, default);
        var second = await env.Users.UpdateAsync(anna, new UserChanges(Role: Role.User), nikos, default);

        Assert.Equal(Outcome.Ok, first.Outcome);
        Assert.Equal(Outcome.Conflict, second.Outcome);
        Assert.Equal(Role.Admin, (await env.Db.Users.AsNoTracking().SingleAsync(u => u.Id == anna)).Role);
    }

    [Fact]
    public async Task Changing_your_own_password_needs_the_current_one()
    {
        await using var env = await CreateAsync();
        var maria = await env.AddAsync("maria.k", Role.User);
        var before = (await env.Users.SignInAsync("maria.k", Password, default)).Value!.SecurityStamp;

        var wrong = await env.Users.ChangePasswordAsync(maria, "not my password", "a brand new password", default);
        var same = await env.Users.ChangePasswordAsync(maria, Password, Password, default);
        var changed = await env.Users.ChangePasswordAsync(maria, Password, "a brand new password", default);

        Assert.Equal(Outcome.Invalid, wrong.Outcome);
        Assert.Equal(Outcome.Invalid, same.Outcome);
        Assert.Equal(Outcome.Ok, changed.Outcome);
        Assert.NotEqual(before, changed.Value!.SecurityStamp);
        Assert.Equal(Outcome.Invalid, (await env.Users.SignInAsync("maria.k", Password, default)).Outcome);
        Assert.Equal(Outcome.Ok, (await env.Users.SignInAsync("maria.k", "a brand new password", default)).Outcome);
    }

    [Fact]
    public async Task The_first_admin_from_the_settings_is_created_once()
    {
        await using var env = await CreateAsync();

        var created = await env.Users.EnsureAdminAsync("Admin", Password, default);
        var again = await env.Users.EnsureAdminAsync("admin", "a different password", default);

        Assert.Equal(Outcome.Ok, created.Outcome);
        Assert.Equal(Role.Admin, created.Value!.Role);
        Assert.Equal(Outcome.Conflict, again.Outcome);
        // The password set in the app is kept, not replaced by the settings.
        Assert.Equal(Outcome.Ok, (await env.Users.SignInAsync("admin", Password, default)).Outcome);
    }

    private async Task<Env> CreateAsync()
    {
        var services = await postgis.CreateServicesAsync(Now);
        return new Env(services, services.CreateAsyncScope());
    }

    private sealed class Env(ServiceProvider services, AsyncServiceScope scope) : IAsyncDisposable
    {
        public UserService Users { get; } = scope.ServiceProvider.GetRequiredService<UserService>();
        public PyroLensDbContext Db { get; } = scope.ServiceProvider.GetRequiredService<PyroLensDbContext>();

        public async Task<long> AddAsync(string username, Role role)
        {
            var result = await Users.CreateAsync(username, username, role, Password, default);
            Assert.Equal(Outcome.Ok, result.Outcome);
            return result.Value!.Id;
        }

        public async ValueTask DisposeAsync()
        {
            await scope.DisposeAsync();
            await services.DisposeAsync();
        }
    }
}
