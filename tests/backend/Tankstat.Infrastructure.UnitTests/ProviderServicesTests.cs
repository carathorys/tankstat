using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Tankstat.Application.Auth;
using Tankstat.Application.Expenses;
using Tankstat.Application.Recurring;
using Tankstat.Application.Refuelings;
using Tankstat.Application.Stats;
using Tankstat.Application.Tyres;
using Tankstat.Application.Vehicles;
using Tankstat.Domain.Vehicles;
using Tankstat.Domain.Charts;
using Tankstat.Domain.Measurements;
using Tankstat.Domain.Recurring;
using Tankstat.Domain.Tyres;
using Tankstat.Infrastructure.Persistence;
using Xunit.Abstractions;

namespace Tankstat.Infrastructure.UnitTests;

/// <summary>
/// The app's own services on every database (#345): what a person does with a car's dated logs, saved and read back through the real
/// registrations. Oracle's MySQL connector reads a <c>date</c> as a <c>DateTime</c>, which once made every read of a dated row fail there
/// (<c>MySqlDates</c>). SQLite runs always, a server when <c>TANKSTAT_TEST_POSTGRESQL</c>, <c>_SQLSERVER</c> or <c>_MYSQL</c> names one
/// (see <see cref="ProviderRoundTripTests"/>; without it the server's case passes and says so).
/// </summary>
public sealed class ProviderServicesTests(ITestOutputHelper output) : IAsyncDisposable
{
    private static readonly DateOnly March = new(2026, 3, 1);
    private static readonly DateOnly April = new(2026, 4, 1);
    private static readonly DateOnly MidApril = new(2026, 4, 10);
    private static readonly DateOnly May = new(2026, 5, 1);
    private static readonly DateOnly June = new(2026, 6, 1);
    private static readonly DateOnly July = new(2026, 7, 1);
    private static readonly DateOnly Retired = new(2026, 7, 2);

    private readonly string _root = Path.Combine(Path.GetTempPath(), $"tankstat-services-{Guid.NewGuid():N}");
    private TestDatabase? _database;
    private bool _server;

    public static TheoryData<string> Providers => new("Sqlite", "PostgreSql", "SqlServer", "MySql");

    private sealed class Anonymous : ICurrentUser
    {
        public Principal? Principal => Application.Auth.Principal.Anonymous;
        public Task<Principal?> GetPrincipalAsync(CancellationToken ct) => Task.FromResult<Principal?>(Application.Auth.Principal.Anonymous);
    }

    public async ValueTask DisposeAsync()
    {
        if (_database is not null)
        {
            if (_server)
                await using (var context = await _database.Get<IDbContextFactory<AppDbContext>>().CreateDbContextAsync()) await context.Database.EnsureDeletedAsync();
            await _database.DisposeAsync();
        }
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }

    private TestDatabase? Database(string provider)
    {
        var settings = new Dictionary<string, string?>
        {
            ["Auth:Mode"] = "None",
            ["Storage:Path"] = Path.Combine(_root, "uploads"), ["DataProtection:KeysPath"] = Path.Combine(_root, "keys"), ["Backups:Path"] = Path.Combine(_root, "backups"),
        };
        if (provider != "Sqlite")
        {
            if (Environment.GetEnvironmentVariable($"TANKSTAT_TEST_{provider.ToUpperInvariant()}") is not { Length: > 0 } template)
            {
                output.WriteLine($"{provider}: not run, TANKSTAT_TEST_{provider.ToUpperInvariant()} is not set.");
                return null;
            }
            settings["Database:Provider"] = provider;
            settings["Database:ConnectionString"] = template.Replace("{db}", $"tankstat_svc_{Guid.NewGuid():N}"[..40]);
            _server = true;
        }
        return _database = new TestDatabase(settings, services => services.AddSingleton<ICurrentUser>(new Anonymous()));
    }

    /// <summary>Each step in a request's scope of its own, so every read comes from the database, never from a context's memory.</summary>
    private async Task<T> InScopeAsync<T>(Func<IServiceProvider, Task<T>> act)
    {
        await using var scope = _database!.Services.CreateAsyncScope();
        return await act(scope.ServiceProvider);
    }

    [Theory]
    [MemberData(nameof(Providers))]
    public async Task ACarsDatedLogs_AreSavedAndReadBack_ThroughTheServices(string provider)
    {
        if (Database(provider) is null) return;

        // The logs: two full fill-ups, an expense between them, a fill-up added between the two (its neighbours are read), and an edit of each kind.
        var car = await InScopeAsync(async sp => (await sp.GetRequiredService<VehicleService>().AddAsync("Golf", null, FuelType.Petrol, MeasurementUnits.Metric, default)).Id);
        var first = await InScopeAsync(sp => sp.GetRequiredService<RefuelingService>().LogAsync(car, new(March, 41, 62, "EUR", 20_000, true, null), default));
        await InScopeAsync(sp => sp.GetRequiredService<RefuelingService>().LogAsync(car, new(May, 40, 60, "EUR", 21_000, true, null), default));
        var oil = await InScopeAsync(sp => sp.GetRequiredService<ExpenseService>().AddAsync(car, new ExpenseInput(MidApril, "Oil", "Service", 80, "EUR", 20_500, null), default));
        var between = await InScopeAsync(sp => sp.GetRequiredService<RefuelingService>().LogAsync(car, new(April, 20, 30, "EUR", 20_400, false, null), default));
        await InScopeAsync(sp => sp.GetRequiredService<RefuelingService>().UpdateAsync(first.Id, new(March, 41, 62, "EUR", 20_000, true, "edited"), default));
        await InScopeAsync(sp => sp.GetRequiredService<ExpenseService>().UpdateAsync(oil.Id, new ExpenseInput(MidApril, "Oil", "Service", 85, "EUR", 20_500, "edited"), default));

        // A schedule marked done, which logs its expense.
        var schedule = await InScopeAsync(sp => sp.GetRequiredService<RecurringExpenseService>().AddAsync(
            car, new RecurringExpenseInput("Inspection", "Service", null, RecurrenceKind.Time, 12, null, March, null, 30, null), default));
        await InScopeAsync(sp => sp.GetRequiredService<RecurringExpenseService>().MarkDoneAsync([schedule.Item.Id], new MarkDoneInput(June, 21_500, 50, "EUR"), default));

        // Tyres: a summer set fitted, a winter set stored, a swap, the summer set retired, a spare set trashed.
        var tyres = (Func<IServiceProvider, TyreService>)(sp => sp.GetRequiredService<TyreService>());
        await InScopeAsync(sp => tyres(sp).AddSetAsync(new NewTyreSet(car, new TyreSetInput("Summer", TyreSeason.Summer, "205/55 R16", March, null, null), true, March, null, null), default));
        await InScopeAsync(sp => tyres(sp).AddSetAsync(new NewTyreSet(car, new TyreSetInput("Winter", TyreSeason.Winter, "205/55 R16", March, null, null), false, March, null, null), default));
        var overview = await InScopeAsync(sp => tyres(sp).AddSetAsync(new NewTyreSet(car, new TyreSetInput("Spare", TyreSeason.Winter, null, March, null, null), false, March, null, null), default));
        Guid SetOf(TyreOverview o, string name) => o.Sets.Single(s => s.Set.Name == name).Set.Id;
        var (summer, winter, spare) = (SetOf(overview, "Summer"), SetOf(overview, "Winter"), SetOf(overview, "Spare"));
        await InScopeAsync(sp => tyres(sp).SwapAsync(new TyreSwapInput(car, winter, July, null, false, null, null), default));
        await InScopeAsync(sp => tyres(sp).RetireAsync(summer, Retired, default));
        await InScopeAsync(sp => tyres(sp).TrashSetAsync(spare, default));

        // A saved chart over a range of days.
        await InScopeAsync(sp => sp.GetRequiredService<ChartService>().CreateAsync(
            car, new ChartInput("Spring", new ChartConfig(ChartMetric.TotalSpend, ChartGrouping.Month, ChartKind.Bar, ChartRange.Custom, false, March, June), false), default));

        // Everything read back.
        var logs = await InScopeAsync(async sp =>
        {
            var refuelings = sp.GetRequiredService<RefuelingService>();
            return (First: await refuelings.FindAsync(first.Id, default), Between: await refuelings.FindAsync(between.Id, default),
                Oil: await sp.GetRequiredService<ExpenseService>().FindAsync(oil.Id, default));
        });
        Assert.Equal((March, "edited"), (logs.First!.Date, logs.First.Note));
        Assert.Equal(April, logs.Between!.Date);
        Assert.Equal((MidApril, "edited"), (logs.Oil!.Date, logs.Oil.Note));

        var schedules = await InScopeAsync(sp => sp.GetRequiredService<RecurringExpenseService>().ListAsync(car, default));
        Assert.Equal(June, schedules.Single().Item.LastDoneDate);

        var read = (await InScopeAsync(sp => tyres(sp).OverviewAsync(car, default)))!;
        var summerSet = read.Sets.Single(s => s.Set.Id == summer);
        Assert.Equal(Retired, summerSet.Set.RetiredOn);
        Assert.Equal(March, summerSet.Installations.Single().Installation.From);
        Assert.NotNull(summerSet.Installations.Single().Installation.Until);
        Assert.Equal(July, read.Sets.Single(s => s.Set.Id == winter).Installations.Single().Installation.From);
        Assert.DoesNotContain(read.Sets, s => s.Set.Id == spare);

        var trash = await InScopeAsync(sp => tyres(sp).ListTrashAsync(0, 10, default));
        Assert.Equal(spare, Assert.Single(trash).Id);

        var summary = await InScopeAsync(sp => sp.GetRequiredService<StatsService>().SummaryAsync(car, default));
        Assert.NotNull(summary);

        var chart = Assert.Single(await InScopeAsync(sp => sp.GetRequiredService<ChartService>().ListAsync(car, default)));
        Assert.Equal((March, June), (chart.RangeFrom, chart.RangeTo));

        // No line of the app's at Warning, and none of anyone's at Error (EF Core's own migration warnings on SQLite are not the app's).
        Assert.DoesNotContain(_database!.Log.From("Tankstat"), e => e.Level >= LogLevel.Warning);
        Assert.Empty(_database.Log.AtLeast(LogLevel.Error));
    }
}
