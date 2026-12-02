using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Tankstat.Application.Exports;
using Tankstat.Domain;

namespace Tankstat.Infrastructure.Exports;

/// <summary>
/// Builds exports in the background (#341, the owner's decision 1: always), several people's side by side (they only read), one per person:
/// a new one cancels the person's under way. When the file is written the person's earlier one is deleted (only then, so a failed or
/// cancelled export leaves it), the record says ready and until when it is kept, and the person and the administrators are told. A
/// failure or a cancel keeps nothing. Its progress is in memory, like a backup run's status; a restart leaves the record "building",
/// which the sweep then says was cut short. The closing notifications are a write: one that cannot be saved (told busy during a run on
/// SQLite, say) is a Warning, never a failed export.
/// </summary>
internal sealed class ExportRunner(
    IExportWriter writer, IExportFiles files, IServiceScopeFactory scopes, IOptionsMonitor<ExportOptions> options, TimeProvider clock, ILogger<ExportRunner> logger,
    IHostApplicationLifetime? lifetime = null) : IExportRunner, IHostedService
{
    private sealed class Running(ExportJob job, CancellationTokenSource stop)
    {
        public ExportJob Job { get; } = job;
        public CancellationTokenSource Stop { get; } = stop;
        public ExportProgress? Progress { get; set; }
        public Task Task { get; set; } = Task.CompletedTask;
        public volatile bool Forgotten;
        /// <summary>
        /// Its record holds how it ended (ready, failed, cancelled): nothing is under way any more, so there is no cancel and no progress, and
        /// the record is never saved again (#399). It stays in the table until it has told those concerned, so a deleted account still
        /// reaches it (<see cref="Forget"/>).
        /// </summary>
        public volatile bool Ended;
        /// <summary>Held while a cancel looks at <see cref="Ended"/> and while the run saves how it ended, so a cancel that answers true always is one.</summary>
        public Lock Gate { get; } = new();
    }

    private readonly ConcurrentDictionary<Guid, Running> _byOwner = new();

    public DateTimeOffset Since { get; } = clock.GetUtcNow();

    public void Start(ExportJob job)
    {
        var stop = CancellationTokenSource.CreateLinkedTokenSource(lifetime?.ApplicationStopping ?? CancellationToken.None);
        var running = new Running(job, stop);
        // One per person: a run still under way (two starts at once, from two tabs) gives way, never left running out of reach of Cancel.
        _byOwner.AddOrUpdate(job.Record.OwnerId, running, (_, earlier) =>
        {
            StopRun(earlier);
            return running;
        });
        running.Task = Task.Run(() => RunAsync(running));
    }

    public bool Cancel(Guid ownerId)
    {
        if (!_byOwner.TryGetValue(ownerId, out var running)) return false;
        lock (running.Gate)
        {
            if (running.Ended) return false;
            StopRun(running);
            return true;
        }
    }

    public void Forget(Guid ownerId)
    {
        if (!_byOwner.TryGetValue(ownerId, out var running)) return;
        running.Forgotten = true;
        StopRun(running);
    }

    /// <summary>Asks a run to stop; one that ended meanwhile has disposed of its token source and needs nothing.</summary>
    private static void StopRun(Running running)
    {
        try
        {
            running.Stop.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }
    }

    public ExportProgress? ProgressOf(Guid id) => _byOwner.Values.FirstOrDefault(r => r.Job.Record.Id == id && !r.Ended)?.Progress;

    /// <summary>Whether an export of that id is under way (tests): one whose record says how it ended is not.</summary>
    public bool IsRunning(Guid id) => _byOwner.Values.Any(r => r.Job.Record.Id == id && !r.Ended);

    /// <summary>Waits for every export under way (tests; a stop of the host).</summary>
    public Task WhenIdleAsync() => Task.WhenAll(_byOwner.Values.Select(r => r.Task));

    private async Task RunAsync(Running running)
    {
        var (job, record) = (running.Job, running.Job.Record);
        try
        {
            try
            {
                var written = await writer.WriteAsync(job.Request, p => running.Progress = p, running.Stop.Token);
                var now = clock.GetUtcNow();
                var ready = record with { State = ExportState.Ready, ReadyAt = now, KeptUntil = now + options.CurrentValue.Keep, Bytes = written.Bytes };
                lock (running.Gate)
                {
                    // A stop asked for before the record says ready is a cancel (#399), even one the writer no longer saw.
                    running.Stop.Token.ThrowIfCancellationRequested();
                    files.Save(ready);
                    running.Ended = true;
                }
                record = ready; // only once saved: a failed save leaves no ready fields on the record that says so
                logger.LogInformation("User {UserId} exported {Cars} cars in export {ExportId}: {Bytes} bytes, {Encryption}",
                    record.OwnerId, written.Cars, record.Id, written.Bytes, record.Encrypted ? "encrypted" : "in plain");
            }
            // A stop, whatever it surfaced as (SqlClient reports a cancelled read as a SqlException); never one that came once the record
            // said ready (#399): that export is kept.
            catch (Exception) when (running.Stop.IsCancellationRequested && !running.Ended)
            {
                var interrupted = lifetime?.ApplicationStopping.IsCancellationRequested == true;
                DeleteOwnFile(record.Id); // a stop that came after the file was moved into place: nothing of it is kept either
                lock (running.Gate)
                {
                    files.Save(record with { State = interrupted ? ExportState.Interrupted : ExportState.Cancelled });
                    running.Ended = true;
                }
                logger.LogInformation("Export {ExportId} of user {UserId} was {End}; nothing of it was kept", record.Id, record.OwnerId, interrupted ? "interrupted" : "cancelled");
                return;
            }
            catch (Exception e) when (!running.Ended)
            {
                var key = e is KeyedException keyed ? keyed.Key : "export.failed";
                record = record with { State = ExportState.Failed, FailureKey = key };
                DeleteOwnFile(record.Id); // a failure after the file was moved into place (its record not saved) leaves no file the sweep never meets
                lock (running.Gate)
                {
                    files.Save(record);
                    running.Ended = true;
                }
                // The type only: a database error quotes values, here someone's cars.
                logger.LogError("Export {ExportId} of user {UserId} failed ({Failure}); nothing of it was kept", record.Id, record.OwnerId, e.GetType().Name);
                logger.LogDebug(e, "Export {ExportId}: the failure", record.Id);
                if (!running.Forgotten) await TellAsync(n => n.FailedAsync(record, CancellationToken.None), record); // a deleted account is told nothing
                return;
            }

            // Ready and recorded: from here the run never saves the record again (the person may delete it meanwhile, #399). The person's
            // earlier export goes now, never before; a newer one being built (it could not stop this one in time) stays. One that cannot be
            // deleted now is no failure of this one: the sweep or the next export takes it.
            try
            {
                foreach (var old in files.Records().Where(r => r.OwnerId == record.OwnerId && r.Id != record.Id && r.State != ExportState.Building))
                {
                    files.DeleteFile(old.Id);
                    files.DeleteRecord(old.Id);
                }
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                logger.LogWarning("Export {ExportId} is ready, but the earlier export could not be deleted ({Failure})", record.Id, e.GetType().Name);
            }
            if (!running.Forgotten) await TellAsync(n => n.ReadyAsync(record, CancellationToken.None), record);
        }
        // Something unexpected after the record said how it ended: the export stays as recorded, never rewritten (#399).
        catch (Exception e) when (running.Ended)
        {
            // The type only: an error can quote values, here someone's cars.
            logger.LogWarning("Export {ExportId} ended as recorded, but what came after it failed ({Failure})", record.Id, e.GetType().Name);
            logger.LogDebug(e, "Export {ExportId}: what failed after its end", record.Id);
        }
        // How it ended could not be saved (the folder failing as it ended, say): its record still says building until a restart's sweep.
        catch (Exception e)
        {
            logger.LogError("Export {ExportId} of user {UserId} ended, but how could not be recorded ({Failure})", record.Id, record.OwnerId, e.GetType().Name);
            logger.LogDebug(e, "Export {ExportId}: the failure to record its end", record.Id);
        }
        finally
        {
            if (running.Forgotten)
            {
                // The account was deleted meanwhile: nothing of its export stays, however the run ended.
                files.DeleteFile(record.Id);
                files.DeleteRecord(record.Id);
            }
            _byOwner.TryRemove(new KeyValuePair<Guid, Running>(record.OwnerId, running));
            running.Stop.Dispose();
        }
    }

    private void DeleteOwnFile(Guid id)
    {
        try
        {
            files.DeleteFile(id);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning("Export {ExportId} ended without a file, but what it wrote could not be deleted ({Failure})", id, e.GetType().Name);
        }
    }

    private async Task TellAsync(Func<ExportNotifier, Task> tell, ExportRecord record)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            await tell(scope.ServiceProvider.GetRequiredService<ExportNotifier>());
        }
        catch (Exception e)
        {
            logger.LogWarning("Export {ExportId} ended, but who is told of it could not be saved ({Failure})", record.Id, e.GetType().Name);
        }
    }

    /// <summary>At start: what a stopped server left (a record still building, half-written files) is put right, and files past their time go.</summary>
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            scope.ServiceProvider.GetRequiredService<ExportService>().Sweep();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException)
        {
            logger.LogWarning(e, "The exports' folder could not be swept at start");
        }
    }

    public async Task StopAsync(CancellationToken cancellationToken)
    {
        foreach (var running in _byOwner.Values) StopRun(running); // one ending meanwhile has disposed of its token source
        await WhenIdleAsync().WaitAsync(cancellationToken).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
    }
}
