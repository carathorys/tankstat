using System.Data.Common;
using System.Linq.Expressions;
using System.Reflection;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace Tankstat.Infrastructure.Persistence;

/// <summary>
/// MySQL with dates that read (#345): Oracle's connector reports a <c>date</c> column as a <c>DateTime</c> and throws on
/// <c>GetFieldValue&lt;DateOnly&gt;</c>, which is how EF Core materialises a <see cref="DateOnly"/>, so every read of a dated row failed.
/// A <see cref="DateOnly"/> is mapped to the same <c>date</c> column, read with <c>GetDateTime</c> and turned into a date: no converter,
/// so the model, the migrations and what a backup writes (<c>TableDump</c>, <c>yyyy-MM-dd</c>) stay as they were. The run-time, design-time
/// and test models all go through <see cref="UseTankstatMySql{TBuilder}"/>, so they are built alike.
/// </summary>
public static class MySqlDates
{
    /// <summary><c>UseMySQL</c> with the date mapping; the only way the app, <c>dotnet ef</c> and the tests choose MySQL.</summary>
    public static TBuilder UseTankstatMySql<TBuilder>(this TBuilder builder, string connectionString, string? migrationsAssembly = null)
        where TBuilder : DbContextOptionsBuilder
    {
        builder.UseMySQL(connectionString, o => { if (migrationsAssembly is not null) o.MigrationsAssembly(migrationsAssembly); });
        ((IDbContextOptionsBuilderInfrastructure)builder).AddOrUpdateExtension(new Extension());
        return builder;
    }

    /// <summary>A <c>date</c> read as a <c>DateTime</c>, the only way the connector reads it, and handed on as a <see cref="DateOnly"/>.</summary>
    internal sealed class DateMapping : DateOnlyTypeMapping
    {
        private static readonly MethodInfo GetDateTime = typeof(DbDataReader).GetMethod(nameof(DbDataReader.GetDateTime), [typeof(int)])!;
        private static readonly MethodInfo FromDateTime = typeof(DateOnly).GetMethod(nameof(DateOnly.FromDateTime), [typeof(DateTime)])!;

        public DateMapping() : base("date", System.Data.DbType.Date) { }

        private DateMapping(RelationalTypeMappingParameters parameters) : base(parameters) { }

        protected override RelationalTypeMapping Clone(RelationalTypeMappingParameters parameters) => new DateMapping(parameters);

        public override MethodInfo GetDataReaderMethod() => GetDateTime;

        public override Expression CustomizeDataReaderExpression(Expression expression) => Expression.Call(FromDateTime, expression);
    }

    /// <summary>Asked before the provider's own mappings: every <see cref="DateOnly"/> on a <c>date</c> column (or none named) is ours.</summary>
    private sealed class Plugin : IRelationalTypeMappingSourcePlugin
    {
        public RelationalTypeMapping? FindMapping(in RelationalTypeMappingInfo mappingInfo) =>
            mappingInfo.ClrType == typeof(DateOnly)
            && (mappingInfo.StoreTypeNameBase is not { } name || name.Equals("date", StringComparison.OrdinalIgnoreCase))
                ? new DateMapping()
                : null;
    }

    private sealed class Extension : IDbContextOptionsExtension
    {
        public DbContextOptionsExtensionInfo Info => new ExtensionInfo(this);

        public void ApplyServices(IServiceCollection services) => services.AddSingleton<IRelationalTypeMappingSourcePlugin, Plugin>();

        public void Validate(IDbContextOptions options) { }

        private sealed class ExtensionInfo(IDbContextOptionsExtension extension) : DbContextOptionsExtensionInfo(extension)
        {
            public override bool IsDatabaseProvider => false;
            public override string LogFragment => "using Tankstat's MySQL dates ";
            public override int GetServiceProviderHashCode() => 0;
            public override bool ShouldUseSameServiceProvider(DbContextOptionsExtensionInfo other) => other is ExtensionInfo;
            public override void PopulateDebugInfo(IDictionary<string, string> debugInfo) => debugInfo["Tankstat:MySqlDates"] = "1";
        }
    }
}
