using Tankstat.Application.Auth;
using Tankstat.Application.Backups;
using Tankstat.Domain;
using Tankstat.Domain.Instance;

namespace Tankstat.Application.UnitTests;

/// <summary>Who may use the Backups page (#349): an administrator, or anyone with sign-in off once the setup is completed.</summary>
public class BackupAccessTests
{
    private static BackupAccess Access(World w) => new(w.Access, w.SetupGate, w.Code);

    [Fact]
    public async Task WithSignInOff_AnyoneMay_AndWhatReplacesDataNeedsTheCode()
    {
        var w = new World(AuthMode.None);

        Assert.True((await Access(w).RequireAsync(default)).IsAnonymous);
        Assert.Equal("backup.codeRequired", (await Assert.ThrowsAsync<ForbiddenException>(() => Access(w).RequireWithCodeAsync(null, default))).Key);
        Assert.Equal("backup.codeRequired", (await Assert.ThrowsAsync<ForbiddenException>(() => Access(w).RequireWithCodeAsync("ABCD-EFGH-JKLM", default))).Key);
        Assert.True((await Access(w).RequireWithCodeAsync(w.Code.Value.ToLowerInvariant(), default)).IsAnonymous);
    }

    [Fact]
    public async Task WithSignInOff_WhileTheSetupWaits_NobodyMay_NotEvenWithTheCode()
    {
        var w = new World(AuthMode.None);
        w.SetupStatus.Set(true);
        w.SetupStore.Phase = SetupPhase.Pending;

        Assert.Equal("auth.adminRequired", (await Assert.ThrowsAsync<ForbiddenException>(() => Access(w).RequireAsync(default))).Key);
        Assert.Equal("auth.adminRequired", (await Assert.ThrowsAsync<ForbiddenException>(() => Access(w).RequireWithCodeAsync(w.Code.Value, default))).Key);
    }

    [Fact]
    public async Task WithSignIn_OnlyAnAdministratorMay_AndNeedsNoCode()
    {
        var w = new World();
        var root = w.AddUser("root@x.co", admin: true);
        w.Current.SignInAs(root);
        Assert.Equal(root.Id, (await Access(w).RequireWithCodeAsync(null, default)).Id);

        w.Current.SignInAs(w.AddUser("bob@x.co"));
        Assert.Equal("auth.adminRequired", (await Assert.ThrowsAsync<ForbiddenException>(() => Access(w).RequireAsync(default))).Key);
        Assert.Equal("auth.adminRequired", (await Assert.ThrowsAsync<ForbiddenException>(() => Access(w).RequireWithCodeAsync(w.Code.Value, default))).Key);
    }
}
