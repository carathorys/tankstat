using Microsoft.EntityFrameworkCore;
using Tankstat.Application.Sync;
using Tankstat.Infrastructure.Persistence;
using Tankstat.Infrastructure.Persistence.Repositories;

namespace Tankstat.Infrastructure.UnitTests;

/// <summary>
/// The offline feed pages by (UpdatedAt, Id). Each provider orders uuids its own way, which is fine as long as the database both orders and
/// compares them: these check that every provider translates the comparison into SQL (never evaluated in memory) next to the ORDER BY.
/// </summary>
public class OfflineFeedTranslationTests
{
    public static TheoryData<DatabaseProvider> Providers => new(Enum.GetValues<DatabaseProvider>());

    private static AppDbContext Context(DatabaseProvider provider)
    {
        var builder = new DbContextOptionsBuilder<AppDbContext>();
        _ = provider switch
        {
            DatabaseProvider.Sqlite => builder.UseSqlite("Data Source=x.db"),
            DatabaseProvider.PostgreSql => builder.UseNpgsql("Host=x"),
            DatabaseProvider.SqlServer => builder.UseSqlServer("Server=x"),
            DatabaseProvider.MySql => builder.UseTankstatMySql("Server=x"),
            _ => throw new NotSupportedException(provider.ToString()),
        };
        return new AppDbContext(builder.Options);
    }

    [Theory]
    [MemberData(nameof(Providers))]
    public void APageAfterAKey_ComparesAndOrdersTheIdsInTheDatabase(DatabaseProvider provider)
    {
        using var db = Context(provider);
        var rows = new OfflineRows(Guid.NewGuid(), null, DateTimeOffset.UtcNow, new OfflineKey(DateTimeOffset.UtcNow, Guid.NewGuid()), 201);

        foreach (var sql in new[] { OfflineFeedRepository.RefuelingRows(db, rows).ToQueryString(), OfflineFeedRepository.ExpenseRows(db, rows).ToQueryString() })
        {
            Assert.Contains("ORDER BY", sql, StringComparison.OrdinalIgnoreCase);
            Assert.Matches(@"""?Id[""`\]]?\s*>\s*@", sql); // the id comparison is SQL, against the key's parameter
        }
    }

    [Theory]
    [MemberData(nameof(Providers))]
    public void TheTyreTrash_IsOneQuery_OverSetsAndInstallations_PagedInTheDatabase(DatabaseProvider provider)
    {
        using var db = Context(provider);
        var scope = Tankstat.Application.Access.OwnerScope.Of([Guid.NewGuid()], [Guid.NewGuid()]);

        var sql = TyreRepository.Trash(db, scope).OrderByDescending(r => r.DeletedAt).ThenBy(r => r.Id).Skip(10).Take(50).ToQueryString();

        Assert.Contains("UNION ALL", sql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("ORDER BY", sql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("TyreInstallations", sql);
    }

    [Theory]
    [MemberData(nameof(Providers))]
    public void TheRefuelingCountsOfAPageOfVehicles_AreOneGroupedQuery(DatabaseProvider provider)
    {
        using var db = Context(provider);

        var sql = RefuelingRepository.CountsByVehicle(db, [Guid.NewGuid(), Guid.NewGuid()]).ToQueryString();

        Assert.Contains("GROUP BY", sql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("COUNT(", sql, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [MemberData(nameof(Providers))]
    public void TheSwapRemindersReads_TranslateToSql(DatabaseProvider provider)
    {
        // #292: the home page's cards and the notification read several vehicles' sets at once; nothing may be evaluated in memory.
        using var db = Context(provider);
        Guid[] ids = [Guid.NewGuid(), Guid.NewGuid()];
        var scope = Tankstat.Application.Access.OwnerScope.Of([Guid.NewGuid()], [Guid.NewGuid()]);

        foreach (var sql in new[]
        {
            TyreRepository.ReminderSets(db, ids).ToQueryString(), TyreRepository.ReminderInstallations(db, ids).ToQueryString(),
            TyreRepository.ReminderVehicleIds(db, scope).ToQueryString(),
        })
            Assert.Contains("WHERE", sql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("DISTINCT", TyreRepository.ReminderVehicleIds(db, scope).ToQueryString(), StringComparison.OrdinalIgnoreCase);
    }
}
