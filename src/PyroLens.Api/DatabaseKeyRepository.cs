using System.Xml.Linq;
using Microsoft.AspNetCore.DataProtection.Repositories;
using Microsoft.EntityFrameworkCore;
using PyroLens.Infrastructure.Persistence;

namespace PyroLens.Api;

/// <summary>
/// Keeps the keys that encrypt and sign the session cookie in the database (table <c>data_protection_keys</c>).
/// The free web service starts on a fresh disk after every deploy and every sleep; with the keys on disk, every
/// restart would sign everyone out. The keys are stored as ASP.NET Core writes them: whoever can read the database
/// can read them, which is no new exposure, because the database already holds everything they protect.
/// </summary>
public sealed class DatabaseKeyRepository(IServiceScopeFactory scopes) : IXmlRepository
{
    public IReadOnlyCollection<XElement> GetAllElements()
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<PyroLensDbContext>();
        return db.Database
            .SqlQuery<string>($"""SELECT xml AS "Value" FROM data_protection_keys ORDER BY id""")
            .AsEnumerable()
            .Select(XElement.Parse)
            .ToList();
    }

    public void StoreElement(XElement element, string friendlyName)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<PyroLensDbContext>();
        var xml = element.ToString(SaveOptions.DisableFormatting);
        db.Database.ExecuteSql($"INSERT INTO data_protection_keys (friendly_name, xml) VALUES ({friendlyName}, {xml})");
    }
}
