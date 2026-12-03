using System.Text.Json;
using Tankstat.Domain.Tyres;

namespace Tankstat.Domain.UnitTests;

/// <summary>
/// The swap reminder's own-period clause, from <c>contracts/tyre-reminder/tyre-reminder.json</c>: the same file the frontend's
/// <c>TyreReplay.unit</c> reads over <c>quietFor</c>, so a period kept on a device clears a reminder as the server will (#342).
/// </summary>
public class TyreReminderContractTests
{
    private static readonly JsonElement Fixture =
        JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contracts", "tyre-reminder", "tyre-reminder.json"))).RootElement;

    private static readonly Guid Owner = Guid.NewGuid();

    public static TheoryData<string> Cases()
    {
        var data = new TheoryData<string>();
        foreach (var c in Fixture.GetProperty("cases").EnumerateArray()) data.Add(c.GetProperty("name").GetString()!);
        return data;
    }

    [Theory, MemberData(nameof(Cases))]
    public void TheServer_AnswersEveryCase_AsTheContractSays(string name)
    {
        var c = Fixture.GetProperty("cases").EnumerateArray().Single(x => x.GetProperty("name").GetString() == name);
        var today = DateOnly.Parse(c.GetProperty("today").GetString()!);
        var month = c.GetProperty("month").GetInt32();
        var season = DateOnly.Parse(c.GetProperty("season").GetString()!);
        // The device takes the season as the server gave it: the server must work out the same one.
        Assert.Equal(season, TyreReminder.SeasonOf(month, today));
        // A winter set whose reminder was set well before the season, so only its own periods decide.
        var set = TyreSet.Create(Owner, Owner, Guid.NewGuid(), "Continental", TyreSeason.Winter, null, new DateOnly(2022, 11, 1), null, null, 0, null,
            reminderMonth: month, today: new DateOnly(2025, 9, 10));
        var own = c.GetProperty("own").EnumerateArray()
            .Select(p => (DateOnly.Parse(p[0].GetString()!), p[1].ValueKind == JsonValueKind.Null ? (DateOnly?)null : DateOnly.Parse(p[1].GetString()!)))
            .ToList();

        var due = TyreReminder.DueSeason(set, own, [], today);

        Assert.Equal(c.GetProperty("quiet").GetBoolean() ? null : season, due);
    }
}
