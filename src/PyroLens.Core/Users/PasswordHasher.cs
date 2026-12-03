using System.Security.Cryptography;

namespace PyroLens.Core.Users;

public enum PasswordCheck
{
    Wrong,
    Right,

    /// <summary>Right, but hashed with fewer iterations than today's: hash it again while the password is at hand.</summary>
    RightButOutdated,
}

/// <summary>
/// Passwords are never stored, only a slow, salted hash of them: PBKDF2 with HMAC-SHA512 (the same construction as
/// ASP.NET Core Identity), with the iteration count OWASP recommends. Stored as
/// <c>pbkdf2-sha512$210000$salt$hash</c> (Base64), so the count can be raised later and old hashes still verify.
/// </summary>
public static class PasswordHasher
{
    public const int Iterations = 210_000;
    private const string Scheme = "pbkdf2-sha512";
    private const int SaltBytes = 16;
    private const int HashBytes = 32;

    /// <summary>A hash no password matches. Checking a password against it when the username does not exist makes
    /// "no such user" take as long as "wrong password", so the response time does not reveal which usernames exist.</summary>
    public static string Decoy => LazyDecoy.Value;

    private static readonly Lazy<string> LazyDecoy = new(() => Hash(Convert.ToBase64String(RandomNumberGenerator.GetBytes(24))));

    /// <param name="iterations">Only tests pass a smaller number, to run fast.</param>
    public static string Hash(string password, int iterations = Iterations)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(iterations, 1);
        var salt = RandomNumberGenerator.GetBytes(SaltBytes);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA512, HashBytes);
        return $"{Scheme}${iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public static PasswordCheck Verify(string password, string stored)
    {
        var parts = stored.Split('$');
        if (parts.Length != 4 || parts[0] != Scheme || !int.TryParse(parts[1], out var iterations) || iterations < 1)
        {
            return PasswordCheck.Wrong;
        }

        byte[] salt, expected;
        try
        {
            salt = Convert.FromBase64String(parts[2]);
            expected = Convert.FromBase64String(parts[3]);
        }
        catch (FormatException)
        {
            return PasswordCheck.Wrong;
        }

        var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA512, expected.Length);

        // Compares every byte whatever the first difference, so timing says nothing about how close a guess was.
        if (!CryptographicOperations.FixedTimeEquals(actual, expected))
        {
            return PasswordCheck.Wrong;
        }

        return iterations < Iterations ? PasswordCheck.RightButOutdated : PasswordCheck.Right;
    }
}
