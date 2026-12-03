using Microsoft.EntityFrameworkCore;
using PyroLens.Core.Users;
using PyroLens.Infrastructure.Operations;
using PyroLens.Infrastructure.Persistence;

namespace PyroLens.Infrastructure.Users;

/// <summary>An account as the admins see it. Never carries the password hash.</summary>
public sealed record UserView(
    long Id,
    string Username,
    string DisplayName,
    Role Role,
    DateTimeOffset CreatedAt,
    DateTimeOffset? LastLoginAt,
    bool Disabled);

/// <summary>Who a session belongs to. The stamp ties the session to the account as it was at sign-in.</summary>
public sealed record SessionUser(long Id, string Username, string DisplayName, Role Role, Guid SecurityStamp);

/// <summary>What an admin changes on an account; null leaves that part as it is.</summary>
public sealed record UserChanges(string? DisplayName = null, Role? Role = null, bool? Disabled = null, string? NewPassword = null);

/// <summary>Signing in, and the accounts the admins manage.</summary>
public sealed class UserService(PyroLensDbContext db, TimeProvider clock)
{
    public const string WrongCredentials = "Wrong username or password.";

    // Account changes run one at a time, so two admins cannot demote each other at the same moment and leave none.
    private const long AccountsLockKey = 7_212_003;

    public async Task<OperationResult<SessionUser>> SignInAsync(string? username, string? password, CancellationToken ct)
    {
        var name = AccountRules.NormalizeUsername(username);
        var account = name is null ? null : await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.Username == name, ct);

        if (account is null || string.IsNullOrEmpty(password) || password.Length > AccountRules.MaxPasswordLength)
        {
            // As slow as a real check, so the answer time does not tell which usernames exist.
            PasswordHasher.Verify(password ?? "", PasswordHasher.Decoy);
            return OperationResult<SessionUser>.Rejected(WrongCredentials);
        }

        var check = PasswordHasher.Verify(password, account.PasswordHash);
        if (check == PasswordCheck.Wrong)
        {
            return OperationResult<SessionUser>.Rejected(WrongCredentials);
        }

        // Only said once the password is right, so it reveals nothing to someone guessing.
        if (account.DisabledAt is not null)
        {
            return OperationResult<SessionUser>.Rejected("This account is switched off. Ask an admin to switch it back on.");
        }

        var now = clock.GetUtcNow();
        var rehashed = check == PasswordCheck.RightButOutdated ? PasswordHasher.Hash(password) : null;
        await db.Users
            .Where(u => u.Id == account.Id)
            .ExecuteUpdateAsync(s => s
                .SetProperty(u => u.LastLoginAt, now)
                .SetProperty(u => u.PasswordHash, u => rehashed ?? u.PasswordHash), ct);

        return OperationResult<SessionUser>.Success(ToSession(account));
    }

    /// <summary>The account behind a session, if it is still active and unchanged since the session began.</summary>
    public async Task<SessionUser?> FindSessionAsync(long id, Guid securityStamp, CancellationToken ct)
    {
        var account = await db.Users.AsNoTracking()
            .SingleOrDefaultAsync(u => u.Id == id && u.SecurityStamp == securityStamp && u.DisabledAt == null, ct);
        return account is null ? null : ToSession(account);
    }

    public async Task<List<UserView>> ListAsync(CancellationToken ct)
    {
        var accounts = await db.Users.AsNoTracking()
            .OrderBy(u => u.DisabledAt != null)
            .ThenBy(u => u.DisplayName)
            .ThenBy(u => u.Username)
            .ToListAsync(ct);
        return accounts.Select(ToView).ToList();
    }

    public async Task<OperationResult<UserView>> CreateAsync(
        string? username, string? displayName, Role role, string? password, CancellationToken ct)
    {
        var name = AccountRules.NormalizeUsername(username);
        if (name is null)
        {
            return OperationResult<UserView>.Rejected(
                "A username is 3 to 32 characters: letters a–z, digits, dot, underscore or hyphen.");
        }

        var shown = AccountRules.CleanDisplayName(displayName);
        if (shown is null)
        {
            return OperationResult<UserView>.Rejected($"Give a name of 1 to {AccountRules.MaxDisplayNameLength} characters.");
        }

        if (AccountRules.PasswordProblem(password, name) is { } problem)
        {
            return OperationResult<UserView>.Rejected(problem);
        }

        var hash = PasswordHasher.Hash(password!);
        var roleText = PyroLensDbContext.ToSnakeCase(role);
        var now = clock.GetUtcNow();

        // The unique username decides, not a check beforehand: two admins adding the same name at once get one account.
        var inserted = await db.Database.SqlQuery<long>($"""
            INSERT INTO users (username, display_name, role, password_hash, created_at)
            VALUES ({name}, {shown}, {roleText}, {hash}, {now})
            ON CONFLICT (username) DO NOTHING
            RETURNING id AS "Value"
            """).ToListAsync(ct);

        if (inserted.Count == 0)
        {
            return OperationResult<UserView>.Conflicted($"The username '{name}' is taken.");
        }

        var account = await db.Users.AsNoTracking().SingleAsync(u => u.Id == inserted[0], ct);
        return OperationResult<UserView>.Success(ToView(account));
    }

    /// <summary>
    /// An admin changes someone's account. Admins cannot demote or switch off themselves, and the change only goes
    /// through while the acting admin is still an active admin, so there is always at least one admin left.
    /// A new role, a new password or switching the account off ends that person's sessions.
    /// </summary>
    public async Task<OperationResult<UserView>> UpdateAsync(long id, UserChanges changes, long actingAdminId, CancellationToken ct)
    {
        string? shown = null;
        if (changes.DisplayName is not null && (shown = AccountRules.CleanDisplayName(changes.DisplayName)) is null)
        {
            return OperationResult<UserView>.Rejected($"Give a name of 1 to {AccountRules.MaxDisplayNameLength} characters.");
        }

        if (id == actingAdminId && changes.Role is { } newRole && newRole != Role.Admin)
        {
            return OperationResult<UserView>.Rejected("You cannot take away your own admin role. Another admin can.");
        }

        if (id == actingAdminId && changes.Disabled == true)
        {
            return OperationResult<UserView>.Rejected("You cannot switch off your own account. Another admin can.");
        }

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({AccountsLockKey})", ct);

        if (!await db.Users.AnyAsync(u => u.Id == actingAdminId && u.Role == Role.Admin && u.DisabledAt == null, ct))
        {
            return OperationResult<UserView>.Conflicted("Your own account changed in the meantime. Sign in again.");
        }

        var account = await db.Users.SingleOrDefaultAsync(u => u.Id == id, ct);
        if (account is null)
        {
            return OperationResult<UserView>.Missing($"Account {id} does not exist.");
        }

        if (changes.NewPassword is not null && AccountRules.PasswordProblem(changes.NewPassword, account.Username) is { } problem)
        {
            return OperationResult<UserView>.Rejected(problem);
        }

        var endSessions = false;

        if (shown is not null)
        {
            account.DisplayName = shown;
        }

        if (changes.Role is { } role && role != account.Role)
        {
            account.Role = role;
            endSessions = true;
        }

        if (changes.Disabled is { } disabled && disabled != (account.DisabledAt is not null))
        {
            account.DisabledAt = disabled ? clock.GetUtcNow() : null;
            endSessions = true;
        }

        if (changes.NewPassword is not null)
        {
            account.PasswordHash = PasswordHasher.Hash(changes.NewPassword);
            endSessions = true;
        }

        if (endSessions)
        {
            account.SecurityStamp = Guid.NewGuid();
        }

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return OperationResult<UserView>.Success(ToView(account));
    }

    /// <summary>
    /// Someone changes their own password. Their other sessions end; the returned session (with the new stamp)
    /// keeps this one going.
    /// </summary>
    public async Task<OperationResult<SessionUser>> ChangePasswordAsync(
        long id, string? currentPassword, string? newPassword, CancellationToken ct)
    {
        var account = await db.Users.SingleOrDefaultAsync(u => u.Id == id && u.DisabledAt == null, ct);
        if (account is null)
        {
            return OperationResult<SessionUser>.Missing("Your account is no longer active.");
        }

        if (string.IsNullOrEmpty(currentPassword) || currentPassword.Length > AccountRules.MaxPasswordLength
            || PasswordHasher.Verify(currentPassword, account.PasswordHash) == PasswordCheck.Wrong)
        {
            return OperationResult<SessionUser>.Rejected("The current password is not right.");
        }

        if (AccountRules.PasswordProblem(newPassword, account.Username) is { } problem)
        {
            return OperationResult<SessionUser>.Rejected(problem);
        }

        if (newPassword == currentPassword)
        {
            return OperationResult<SessionUser>.Rejected("The new password is the same as the current one.");
        }

        account.PasswordHash = PasswordHasher.Hash(newPassword!);
        account.SecurityStamp = Guid.NewGuid();
        await db.SaveChangesAsync(ct);
        return OperationResult<SessionUser>.Success(ToSession(account));
    }

    /// <summary>
    /// Creates the first admin from configuration, so a new installation can be signed in to. Does nothing when that
    /// username exists, whatever its password: change passwords in the app, not in the settings.
    /// </summary>
    public async Task<OperationResult<UserView>> EnsureAdminAsync(string username, string password, CancellationToken ct)
    {
        var name = AccountRules.NormalizeUsername(username);
        if (name is not null && await db.Users.AnyAsync(u => u.Username == name, ct))
        {
            return OperationResult<UserView>.Conflicted($"The account '{name}' exists already; left as it is.");
        }

        return await CreateAsync(username, "Administrator", Role.Admin, password, ct);
    }

    public Task<bool> AnyActiveAdminAsync(CancellationToken ct) =>
        db.Users.AnyAsync(u => u.Role == Role.Admin && u.DisabledAt == null, ct);

    private static SessionUser ToSession(UserAccount a) => new(a.Id, a.Username, a.DisplayName, a.Role, a.SecurityStamp);

    private static UserView ToView(UserAccount a) =>
        new(a.Id, a.Username, a.DisplayName, a.Role, a.CreatedAt, a.LastLoginAt, a.DisabledAt is not null);
}
