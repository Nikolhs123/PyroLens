using System.Text.RegularExpressions;

namespace PyroLens.Core.Users;

/// <summary>What a signed-in person may do. Anyone can look at the board without an account.</summary>
public enum Role
{
    /// <summary>A dispatcher: changes fire statuses, sends units, books airspace, reviews reports.</summary>
    User,

    /// <summary>Everything a dispatcher does, and manages the accounts.</summary>
    Admin,
}

/// <summary>Rules for accounts, kept out of the API and the database code so they are easy to test.</summary>
public static partial class AccountRules
{
    public const int MinPasswordLength = 10;
    public const int MaxPasswordLength = 128;
    public const int MaxDisplayNameLength = 40;

    /// <summary>
    /// The username as stored: trimmed and lower-case, so "Nick.M" and "nick.m" are the same person.
    /// Null when it is not 3 to 32 characters of a–z, 0–9, dot, underscore or hyphen.
    /// </summary>
    public static string? NormalizeUsername(string? username)
    {
        var normalized = username?.Trim().ToLowerInvariant();
        return normalized is not null && UsernamePattern().IsMatch(normalized) ? normalized : null;
    }

    /// <summary>
    /// The name shown in the timeline ("Nick M."): trimmed, control characters dropped, runs of spaces collapsed.
    /// Null when nothing is left or it is longer than <see cref="MaxDisplayNameLength"/>.
    /// </summary>
    public static string? CleanDisplayName(string? name)
    {
        if (name is null)
        {
            return null;
        }

        var visible = new string(name.Select(c => char.IsWhiteSpace(c) ? ' ' : c).Where(c => !char.IsControl(c)).ToArray());
        var cleaned = string.Join(' ', visible.Split(' ', StringSplitOptions.RemoveEmptyEntries));
        return cleaned.Length is > 0 and <= MaxDisplayNameLength ? cleaned : null;
    }

    /// <summary>Why a new password is not accepted, or null when it is fine. Length matters more than symbols.</summary>
    public static string? PasswordProblem(string? password, string username)
    {
        if (string.IsNullOrEmpty(password) || password.Length < MinPasswordLength)
        {
            return $"Use at least {MinPasswordLength} characters. A few words in a row are easy to remember.";
        }

        if (password.Length > MaxPasswordLength)
        {
            return $"Use at most {MaxPasswordLength} characters.";
        }

        if (password.Trim().Equals(username, StringComparison.OrdinalIgnoreCase))
        {
            return "The password cannot be the username.";
        }

        return null;
    }

    [GeneratedRegex("^[a-z0-9._-]{3,32}$")]
    private static partial Regex UsernamePattern();
}
