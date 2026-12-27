using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Tankstat.Application.Backups;
using Tankstat.Application.Runs;
using Tankstat.Application.Setup;

namespace Tankstat.Api.IntegrationTests;

/// <summary>
/// <i>Restore cars</i> over the wire with sign-in off (#349): the one-time code from the log opens a restore point and starts the restore,
/// and the token of an opened one, which everyone can read, is not enough. A host of its own: a run locks SQLite.
/// </summary>
public sealed class CarRestoreSignInOffTests : IDisposable
{
    private readonly TestApp _app = new(new() { ["Auth:Mode"] = "None" }, s => s.AddSingleton(new RunTimings { Settle = TimeSpan.Zero, BusyWait = TimeSpan.FromSeconds(1) }));

    public void Dispose() => _app.Dispose();

    private static async Task<JsonElement> Until(Func<Task<JsonElement>> ask, Func<JsonElement, bool> done)
    {
        for (var i = 0; i < 600; i++)
        {
            var answer = await ask();
            if (done(answer)) return answer;
            await Task.Delay(50);
        }
        throw new TimeoutException("It did not come.");
    }

    [Fact]
    public async Task ACarComesBackWithTheCode_AskedForAgainAtTheStart_AndTheBellSaysSo()
    {
        const string Open = "mutation($f: String!, $c: String) { openCarRestore(file: $f, code: $c) { token state } }";
        const string Start = "mutation($i: StartCarRestoreInput!) { startCarRestore(input: $i) { id kind startedByName } }";
        var client = _app.NewClient();
        var car = (await client.Gql("mutation { addVehicle(input: { name: \"Golf\", fuelType: PETROL }) { id } }")).Data().GetProperty("addVehicle").GetProperty("id").GetString()!;
        var file = Path.GetFileName((await _app.Factory.Services.GetRequiredService<IBackupWriter>().WriteAsync(new BackupRequest(), default)).Path);
        (await client.Gql("mutation($id: UUID!) { deleteVehicle(id: $id) { id } }", new { id = car })).Data();
        (await client.Gql("mutation { emptyTrash }")).Data();
        var code = (string)Assert.Single(_app.Log.From<OneTimeCode.RestoreLine>(), e => e.Values.ContainsKey("Code")).Values["Code"]!;
        _app.Log.Clear(); // the start's own line holds the code; nothing after it may

        Assert.Equal("backup.codeRequired", (await client.Gql(Open, new { f = file })).ErrorKey());
        Assert.Equal("backup.codeRequired", (await client.Gql(Open, new { f = file, c = "WRONG" })).ErrorKey());
        var token = (await client.Gql(Open, new { f = file, c = code })).Data().GetProperty("openCarRestore").GetProperty("token").GetString();
        await Until(async () => (await client.Gql("query($t: String!) { carRestore(token: $t) { state } }", new { t = token })).Data().GetProperty("carRestore"),
            a => a.GetProperty("state").GetString() != "OPENING");

        var cars = new[] { new { carId = car } };
        Assert.Equal("backup.codeRequired", (await client.Gql(Start, new { i = new { token, cars } })).ErrorKey());
        var run = (await client.Gql(Start, new { i = new { token, cars, code } })).Data().GetProperty("startCarRestore");
        Assert.Equal("RESTORE", run.GetProperty("kind").GetString());
        Assert.Equal(JsonValueKind.Null, run.GetProperty("startedByName").ValueKind); // nobody by name: the page says "someone"
        var ended = await Until(async () => (await client.Gql("{ myRestoreRun { state report { restore { ownerName } } fileToken } }")).Data().GetProperty("myRestoreRun"),
            a => a.GetProperty("state").GetString() is "DONE" or "NOT_FINISHED");
        Assert.Equal("DONE", ended.GetProperty("state").GetString());
        Assert.Equal([car], (await client.Gql("{ myVehicles { id } }")).Data().GetProperty("myVehicles").EnumerateArray().Select(v => v.GetProperty("id").GetString()));
        await Until(async () => (await client.Gql("{ notifications { kind } }")).Data().GetProperty("notifications"),
            a => a.EnumerateArray().Any(n => n.GetProperty("kind").GetString() == "RESTORE_FINISHED"));
        Assert.False(_app.Log.Mentions(code));
    }

    [Fact]
    public async Task TheTokenOfAnOpenedRestorePoint_StartsNothingWithoutTheCode()
    {
        var client = _app.NewClient();
        var car = (await client.Gql("mutation { addVehicle(input: { name: \"Golf\", fuelType: PETROL }) { id } }")).Data().GetProperty("addVehicle").GetProperty("id").GetString()!;
        var file = Path.GetFileName((await _app.Factory.Services.GetRequiredService<IBackupWriter>().WriteAsync(new BackupRequest(), default)).Path);
        var code = _app.Factory.Services.GetRequiredService<OneTimeCode>().Value;
        var token = (await client.Gql("mutation($f: String!, $c: String) { openCarRestore(file: $f, code: $c) { token } }", new { f = file, c = code })).Data().GetProperty("openCarRestore").GetProperty("token").GetString();

        // myRestoreRun answers a run's token to everyone: whoever has only that starts neither a restore nor an import.
        var other = _app.NewClient();
        Assert.Equal("backup.codeRequired", (await other.Gql("mutation($i: StartCarRestoreInput!) { startCarRestore(input: $i) { id } }", new { i = new { token, cars = new[] { new { carId = car } } } })).ErrorKey());
        Assert.Equal("import.expired", (await other.Gql("mutation($i: StartBackupImportInput!) { startBackupImport(input: $i) { id } }", new { i = new { token, cars = new[] { new { carId = car } } } })).ErrorKey());
    }
}
