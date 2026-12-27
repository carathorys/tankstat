namespace Tankstat.Infrastructure.UnitTests;

/// <summary>
/// When a provider's tests must run (<see cref="ProviderServers"/>). Facts, not theories over a <c>provider</c>: CI's <c>providers</c> job
/// counts the passed rows named after one, and these need no server.
/// </summary>
public sealed class ProviderServersTests
{
    [Fact]
    public void AProviderIsRequired_OnlyWhenTheListNamesIt_InAnyCaseAndSpacing()
    {
        Assert.True(ProviderServers.IsRequired("PostgreSql", "PostgreSql,SqlServer"));
        Assert.True(ProviderServers.IsRequired("SqlServer", "PostgreSql,SqlServer"));
        Assert.True(ProviderServers.IsRequired("SqlServer", " postgresql , SQLSERVER ,"));

        Assert.False(ProviderServers.IsRequired("SqlServer", "PostgreSql"));
        Assert.False(ProviderServers.IsRequired("SqlServer", "SqlServer2022"));
        Assert.False(ProviderServers.IsRequired("PostgreSql", null));
        Assert.False(ProviderServers.IsRequired("PostgreSql", ""));
        Assert.False(ProviderServers.IsRequired("PostgreSql", " , "));
    }

    [Fact]
    public void AProvidersVariable_IsItsNameInCapitals()
    {
        Assert.Equal("TANKSTAT_TEST_POSTGRESQL", ProviderServers.VariableOf("PostgreSql"));
        Assert.Equal("TANKSTAT_TEST_SQLSERVER", ProviderServers.VariableOf("SqlServer"));
    }

    /// <summary>A test that read the variables itself could skip unseen, whatever the switch says.</summary>
    [Fact]
    public void OnlyProviderServers_ReadsTheServersFromTheEnvironment()
    {
        var tests = Path.Combine(RepositoryRoot(), "tests", "backend");
        string[] allowed = [$"{nameof(ProviderServers)}.cs", $"{nameof(ProviderServersTests)}.cs"];

        var others = Directory.EnumerateFiles(tests, "*.cs", SearchOption.AllDirectories)
            .Select(file => Path.GetRelativePath(tests, file))
            .Where(file => !file.Split(Path.DirectorySeparatorChar).Any(part => part is "bin" or "obj") && !allowed.Contains(Path.GetFileName(file)))
            .Where(file => File.ReadAllText(Path.Combine(tests, file)).Contains("TANKSTAT_TEST_"));

        Assert.Empty(others);
    }

    private static string RepositoryRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Tankstat.slnx"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Tankstat.slnx not found above the test output directory.");
    }
}
