using Xunit.Abstractions;

namespace Tankstat.Infrastructure.UnitTests;

/// <summary>
/// The real database servers a provider's tests run on, the one place that reads them from the environment: a connection string per
/// provider, <c>{db}</c> standing for the name of a new database each test makes (on a throwaway server: databases can stay behind):
/// <code>
/// TANKSTAT_TEST_POSTGRESQL="Host=localhost;Port=55432;Database={db};Username=postgres;Password=secret"
/// TANKSTAT_TEST_SQLSERVER="Server=localhost,51433;Database={db};User Id=sa;Password=...;TrustServerCertificate=True;Encrypt=False"
/// </code>
/// Without it a provider's tests pass and say so, unless <c>TANKSTAT_TEST_REQUIRE</c> names the provider (<c>PostgreSql,SqlServer</c>):
/// then they fail, so CI's <c>providers</c> job cannot pass on tests that did not run (docs/development.md has the docker lines).
/// </summary>
internal static class ProviderServers
{
    private const string Require = "TANKSTAT_TEST_REQUIRE";

    /// <summary>The connection string of the provider's server with its <c>{db}</c>, or null (said in the output) when none is named. Never asked for SQLite, which needs no server.</summary>
    public static string? Template(string provider, ITestOutputHelper output)
    {
        var variable = VariableOf(provider);
        var template = Environment.GetEnvironmentVariable(variable);
        if (!string.IsNullOrEmpty(template)) return template;
        if (IsRequired(provider, Environment.GetEnvironmentVariable(Require))) Assert.Fail($"{provider}: {Require} asks for its tests, but {variable} is not set.");
        output.WriteLine($"{provider}: not run, {variable} is not set.");
        return null;
    }

    internal static string VariableOf(string provider) => $"TANKSTAT_TEST_{provider.ToUpperInvariant()}";

    /// <summary>Whether the comma-separated list names the provider, in any case.</summary>
    internal static bool IsRequired(string provider, string? required) =>
        (required ?? "").Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).Contains(provider, StringComparer.OrdinalIgnoreCase);
}
