using PyroLens.Core.Users;

namespace PyroLens.UnitTests;

public sealed class AccountRulesTests
{
    [Theory]
    [InlineData("nick.m", "nick.m")]
    [InlineData("  Nick.M ", "nick.m")]
    [InlineData("maria_k-2", "maria_k-2")]
    [InlineData("abc", "abc")]
    [InlineData("ab", null)]                                  // too short
    [InlineData("a234567890123456789012345678901234", null)] // 34: too long
    [InlineData("nick m", null)]                              // space
    [InlineData("νίκος", null)]                               // only a–z, so it is easy to type anywhere
    [InlineData("", null)]
    [InlineData(null, null)]
    public void Usernames_are_lower_case_and_plain(string? input, string? expected) =>
        Assert.Equal(expected, AccountRules.NormalizeUsername(input));

    [Theory]
    [InlineData("  Maria   K. ", "Maria K.")]
    [InlineData("Νίκος Μ.", "Νίκος Μ.")]
    [InlineData("tab\there", "tab here")]
    [InlineData("bell\u0007", "bell")]
    [InlineData("   ", null)]
    [InlineData(null, null)]
    public void Display_names_are_tidied(string? input, string? expected) =>
        Assert.Equal(expected, AccountRules.CleanDisplayName(input));

    [Fact]
    public void Display_names_over_40_characters_are_refused() =>
        Assert.Null(AccountRules.CleanDisplayName(new string('a', 41)));

    [Theory]
    [InlineData("correct horse battery", "nick", true)]
    [InlineData("short", "nick", false)]
    [InlineData("nick.marmaras", "nick.marmaras", false)]
    [InlineData(" NICK.MARMARAS ", "nick.marmaras", false)]
    [InlineData("", "nick", false)]
    [InlineData(null, "nick", false)]
    public void Passwords_need_length_and_cannot_be_the_username(string? password, string username, bool ok) =>
        Assert.Equal(ok, AccountRules.PasswordProblem(password, username) is null);

    [Fact]
    public void Passwords_over_128_characters_are_refused() =>
        Assert.NotNull(AccountRules.PasswordProblem(new string('a', 129), "nick"));
}

public sealed class PasswordHasherTests
{
    // Few iterations keep the tests fast; the format and checks are the same.
    private const int Fast = 1_000;

    [Fact]
    public void The_right_password_verifies_and_a_wrong_one_does_not()
    {
        var stored = PasswordHasher.Hash("correct horse battery", Fast);

        Assert.StartsWith("pbkdf2-sha512$1000$", stored);
        Assert.Equal(PasswordCheck.RightButOutdated, PasswordHasher.Verify("correct horse battery", stored));
        Assert.Equal(PasswordCheck.Wrong, PasswordHasher.Verify("correct horse batterY", stored));
        Assert.Equal(PasswordCheck.Wrong, PasswordHasher.Verify("", stored));
    }

    [Fact]
    public void Todays_iteration_count_is_not_outdated()
    {
        var stored = PasswordHasher.Hash("correct horse battery");

        Assert.Contains($"${PasswordHasher.Iterations}$", stored);
        Assert.Equal(PasswordCheck.Right, PasswordHasher.Verify("correct horse battery", stored));
    }

    [Fact]
    public void The_same_password_gets_a_different_hash_each_time() =>
        Assert.NotEqual(PasswordHasher.Hash("correct horse battery", Fast), PasswordHasher.Hash("correct horse battery", Fast));

    [Theory]
    [InlineData("")]
    [InlineData("plain text")]
    [InlineData("pbkdf2-sha512$abc$AAAA$AAAA")]
    [InlineData("pbkdf2-sha512$0$AAAA$AAAA")]
    [InlineData("pbkdf2-sha512$1000$not base64!$AAAA")]
    [InlineData("md5$1000$AAAA$AAAA")]
    public void Malformed_hashes_never_match(string stored) =>
        Assert.Equal(PasswordCheck.Wrong, PasswordHasher.Verify("anything", stored));

    [Fact]
    public void Nothing_matches_the_decoy() =>
        Assert.Equal(PasswordCheck.Wrong, PasswordHasher.Verify("", PasswordHasher.Decoy));
}
