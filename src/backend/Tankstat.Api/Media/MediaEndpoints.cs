using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Options;
using Tankstat.Api.Auth;
using Tankstat.Application;
using Tankstat.Application.Access;
using Tankstat.Application.Auth;
using Tankstat.Application.Runs;
using Tankstat.Application.Backups;
using Tankstat.Application.Images;
using Tankstat.Application.Photos;
using Tankstat.Application.Recognition;
using Tankstat.Domain;
using Tankstat.Domain.Photos;
using Tankstat.Domain.Recognition;

namespace Tankstat.Api.Media;

/// <summary>
/// Binary pictures cannot travel through GraphQL, so uploads and downloads are plain HTTP (the one exception to "GraphQL only").
/// They use the same session cookie and the same access rules as everything else. An upload is the raw image as the request body
/// of a PUT or DELETE: a browser cannot send those cross-site without a CORS preflight, and no CORS policy is configured (adding
/// one would need the uploads protected separately).
/// </summary>
public static class MediaEndpoints
{
    /// <summary>The header the setup page sends the one-time code in with a backup's upload while the setup waits.</summary>
    public const string SetupCodeHeader = "X-Setup-Code";

    public static void MapMediaEndpoints(this WebApplication app)
    {
        var media = app.MapGroup("/media").AddEndpointFilter(TranslateErrors);

        media.MapGet("/{id:guid}", async (Guid id, ImageService images, HttpContext http, CancellationToken ct) =>
        {
            var image = await images.OpenAsync(id, ct);
            if (image is null) return Results.NotFound();

            var headers = http.Response.Headers;
            headers.CacheControl = "private, max-age=31536000, immutable";
            headers.XContentTypeOptions = "nosniff";
            headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
            headers.ContentDisposition = "inline";
            return Results.Stream(image.Content, image.ContentType);
        });

        media.MapPut("/me/avatar", async (HttpRequest request, ImageService images, CancellationToken ct) =>
            Uploaded(await images.SetAvatarAsync(await ReadBodyAsync(request, ct), ct)));
        media.MapDelete("/me/avatar", async (ImageService images, CancellationToken ct) =>
        {
            await images.RemoveAvatarAsync(ct);
            return Results.NoContent();
        });

        media.MapPut("/vehicles/{vehicleId:guid}/picture", async (Guid vehicleId, HttpRequest request, ImageService images, CancellationToken ct) =>
            Uploaded(await images.SetVehiclePictureAsync(vehicleId, await ReadBodyAsync(request, ct), ct)));
        media.MapDelete("/vehicles/{vehicleId:guid}/picture", async (Guid vehicleId, ImageService images, CancellationToken ct) =>
        {
            await images.RemoveVehiclePictureAsync(vehicleId, ct);
            return Results.NoContent();
        });

        // Photos picked for a log that is not saved yet: stored at once as drafts of the uploader, attached when the log is saved. With
        // `form` (refueling or expense: what the photo may show) and `locale`, the photo is also queued for reading, when that is set up.
        media.MapPut("/vehicles/{vehicleId:guid}/photo-drafts", async (
            Guid vehicleId, string? form, string? locale, HttpRequest request, PhotoDraftService drafts, RecognitionService recognition, ILoggerFactory logs, CancellationToken ct) =>
        {
            var id = await drafts.UploadAsync(vehicleId, await ReadBodyAsync(request, ct), ct);
            if (Enum.TryParse<ReadingPurpose>(form, ignoreCase: true, out var purpose) && Enum.IsDefined(purpose))
            {
                try
                {
                    await recognition.QueueForDraftAsync(id, purpose, locale, ct);
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    // Reading is a bonus: the photo is uploaded either way, and the user can still type the values.
                    logs.CreateLogger(typeof(MediaEndpoints)).LogWarning(e, "The photo {Id} could not be queued for reading", id);
                }
            }
            return Uploaded(id);
        });
        media.MapDelete("/photo-drafts/{id:guid}", async (Guid id, PhotoDraftService drafts, CancellationToken ct) =>
        {
            await drafts.RemoveAsync(id, ct);
            return Results.NoContent();
        });

        // Backups (administrators, or everyone with sign-in off, BackupAccess): a backup file uploaded into the backups folder, streamed to disk; a restore point downloaded. Under /media
        // so the service worker and the dev proxy leave them to the server, like the pictures. An upload also takes the one-time code while
        // the setup waits (the setup page restores a backup the new server has no copy of yet), in a header: a query string ends up in
        // the access logs of the proxies in front of the server.
        media.MapPut("/backups", async (string? name, HttpRequest request, BackupAdminService backups, IOptionsSnapshot<BackupOptions> options, CancellationToken ct) =>
        {
            var code = request.Headers[SetupCodeHeader].FirstOrDefault();
            // Whom the Backups page is for (or the code) only, before anything else: nobody else learns the limit, or has a body read past the server's own.
            await backups.RequireUploaderAsync(code, ct);
            var max = options.Value.MaxUploadBytes;
            if (request.ContentLength > max) throw new DomainException("backup.tooLarge", "The backup is larger than an upload may be.", new { MaxMb = options.Value.MaxUploadMb });
            // Kestrel's own limit (30 MB) is lifted before anything is read: the store counts every byte and answers past ours. Any limit of
            // Kestrel's would answer first for a body sent in chunks (it counts what arrives, ahead of what was read), with a bare 413.
            if (request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit) limit.MaxRequestBodySize = null;
            var point = await backups.UploadAsync(request.Body, name, code, ct);
            return Results.Json(new { file = point.File, bytes = point.Bytes });
        });
        media.MapGet("/backups/{file}", async (string file, BackupAdminService backups, HttpContext http, CancellationToken ct) =>
        {
            var content = await backups.DownloadAsync(file, ct);
            http.Response.Headers.CacheControl = "no-store";
            http.Response.Headers.XContentTypeOptions = "nosniff";
            return Results.Stream(content, "application/zip", fileDownloadName: file);
        });
        // A person's export (#341): only for the person who made it (anyone else's looks non-existent), never cached.
        media.MapGet("/exports/{id:guid}", async (Guid id, Tankstat.Application.Exports.ExportService exports, HttpContext http, CancellationToken ct) =>
        {
            var (content, name) = await exports.DownloadAsync(id, ct);
            http.Response.Headers.CacheControl = "no-store";
            http.Response.Headers.XContentTypeOptions = "nosniff";
            return Results.Stream(content, "application/zip", fileDownloadName: name);
        });
        // Whether it can be downloaded, asked by the page first: a file gone since (expired, replaced) is said on the page. Nothing is read.
        media.MapMethods("/exports/{id:guid}", [HttpMethods.Head], async (Guid id, Tankstat.Application.Exports.ExportService exports, CancellationToken ct) =>
        {
            var (content, _) = await exports.DownloadAsync(id, ct);
            await content.DisposeAsync();
            return Results.Ok();
        });
        // Whether a backup can be downloaded, asked by the page first: a refusal (a file gone since the list, a session that ended) is then
        // said on the page instead of replacing it. Nothing is read.
        media.MapMethods("/backups/{file}", [HttpMethods.Head], async (string file, BackupAdminService backups, CancellationToken ct) =>
        {
            await backups.CheckDownloadAsync(file, ct);
            return Results.Ok();
        });

        // Photos of logs: PUT adds one (up to ten per log), DELETE removes one by its image id. With `form` (the log's kind) and `locale`,
        // an added photo is also queued for reading, as in the add dialogs: the edit dialog fills in what is still empty from it.
        foreach (var (segment, logType) in new[] { ("expenses", LogType.Expense), ("refuelings", LogType.Refueling) })
        {
            media.MapPut($"/{segment}/{{logId:guid}}/photos", async (
                Guid logId, string? form, string? locale, HttpRequest request, LogPhotoService photos, RecognitionService recognition, ILoggerFactory logs, CancellationToken ct) =>
            {
                var id = await photos.AddAsync(logType, logId, await ReadBodyAsync(request, ct), ct);
                if (Enum.TryParse<ReadingPurpose>(form, ignoreCase: true, out var purpose) && purpose.ToString() == logType.ToString())
                {
                    try
                    {
                        await recognition.QueueForLogPhotoAsync(logType, logId, id, locale, ct);
                    }
                    catch (Exception e) when (e is not OperationCanceledException)
                    {
                        // Reading is a bonus: the photo is added either way, and the user can still type the values.
                        logs.CreateLogger(typeof(MediaEndpoints)).LogWarning(e, "The photo {Id} could not be queued for reading", id);
                    }
                }
                return Uploaded(id);
            });
            media.MapDelete($"/{segment}/{{logId:guid}}/photos/{{imageId:guid}}", async (Guid logId, Guid imageId, LogPhotoService photos, CancellationToken ct) =>
            {
                await photos.RemoveAsync(logType, logId, imageId, ct);
                return Results.NoContent();
            });
        }
    }

    private static IResult Uploaded(Guid id) => Results.Json(new { id, url = MediaUrls.Image(id) });

    /// <summary>Reads the body, giving up as soon as it is larger than a picture may be (never buffers more than the limit).</summary>
    private static async Task<ReadOnlyMemory<byte>> ReadBodyAsync(HttpRequest request, CancellationToken ct)
    {
        var limit = ImageFormat.MaxBytes;
        if (request.ContentLength > limit) throw TooLarge();

        using var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        int read;
        while ((read = await request.Body.ReadAsync(chunk, ct)) > 0)
        {
            if (buffer.Length + read > limit) throw TooLarge();
            buffer.Write(chunk, 0, read);
        }
        return buffer.ToArray();
    }

    private static DomainException TooLarge() =>
        new("image.tooLarge", $"The picture can be at most {ImageFormat.MaxBytes / 1024} KB.", new { MaxKb = ImageFormat.MaxBytes / 1024 });

    /// <summary>
    /// A refusal is a Warning; everything else a client can do wrong (a missing record, a picture that is too large) a Debug line. The route
    /// is the endpoint's own pattern, never the path of the request: the path can hold what the client typed.
    /// </summary>
    private static void Log(HttpContext http, KeyedException e, int status)
    {
        var route = (http.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? "(unknown route)";
        var logger = http.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(MediaEndpoints));
        if (e is ForbiddenException) logger.LogWarning("{Method} {Route} was refused for user {UserId}: {Key}", http.Request.Method, route, RequestUser.Id(http.User), e.Key);
        else logger.LogDebug("{Method} {Route} failed for user {UserId}: {Key} ({Status})", http.Request.Method, route, RequestUser.Id(http.User), e.Key, status);
    }

    /// <summary>The same stable keys as in GraphQL errors, as JSON with a matching HTTP status.</summary>
    internal static async ValueTask<object?> TranslateErrors(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        try
        {
            try
            {
                return await next(context);
            }
            catch (Exception raw) when (raw is not KeyedException && context.HttpContext.RequestServices.GetRequiredService<IBusyFailures>().IsBusy(raw))
            {
                throw new BusyException(); // the database itself refused the save because a run holds it (#335)
            }
        }
        catch (KeyedException e)
        {
            var status = e switch
            {
                UnauthenticatedException => StatusCodes.Status401Unauthorized,
                ForbiddenException => StatusCodes.Status403Forbidden,
                NotFoundException => StatusCodes.Status404NotFound,
                // A run (#335) holds the car. Not 503: a client reads that as a server it cannot reach, and this one answered.
                BusyException => StatusCodes.Status409Conflict,
                _ when e.Key.EndsWith(".tooLarge", StringComparison.Ordinal) => StatusCodes.Status413PayloadTooLarge,
                _ => StatusCodes.Status400BadRequest,
            };
            Log(context.HttpContext, e, status);
            return Results.Json(new { key = e.Key, args = e.Args, message = e.Message }, statusCode: status);
        }
    }
}
