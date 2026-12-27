using Tankstat.Application.Access;
using Tankstat.Application.Auth;
using Tankstat.Application.Setup;
using Tankstat.Domain;

namespace Tankstat.Application.Backups;

/// <summary>
/// Who may use the Backups page (#349): an administrator, or with sign-in off anyone, as everything else of the app is open then. Not while
/// a new instance's setup waits: until it is completed the backups in the folder are what the one-time code guards (the setup page's own
/// list, details and upload), with sign-in off too. What replaces data from a backup needs the code from the server's log besides, since
/// there is no administrator to ask.
/// </summary>
public sealed class BackupAccess(AccessService access, SetupGate setup, OneTimeCode code)
{
    /// <summary>The administrator, or <see cref="Principal.Anonymous"/> with sign-in off; anyone else is refused (<c>auth.adminRequired</c>).</summary>
    public async Task<Principal> RequireAsync(CancellationToken ct)
    {
        var principal = await access.RequirePrincipalAsync(ct);
        return principal.IsAnonymous && !await setup.WaitsAsync(ct) ? principal : await access.RequireAdminAsync(ct);
    }

    /// <summary>The same, and with sign-in off the one-time code too (<c>backup.codeRequired</c>); an administrator needs none.</summary>
    public async Task<Principal> RequireWithCodeAsync(string? typedCode, CancellationToken ct)
    {
        var principal = await RequireAsync(ct);
        if (principal.IsAnonymous && !code.Matches(typedCode))
            throw new ForbiddenException("backup.codeRequired", "The one-time code from the server's log is needed.");
        return principal;
    }
}
