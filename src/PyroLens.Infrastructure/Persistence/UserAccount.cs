using PyroLens.Core.Users;

namespace PyroLens.Infrastructure.Persistence;

/// <summary>A row of <c>users</c>.</summary>
public sealed class UserAccount
{
    public long Id { get; set; }
    public required string Username { get; set; }
    public required string DisplayName { get; set; }
    public Role Role { get; set; }
    public required string PasswordHash { get; set; }
    public Guid SecurityStamp { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? LastLoginAt { get; set; }
    public DateTimeOffset? DisabledAt { get; set; }
}
