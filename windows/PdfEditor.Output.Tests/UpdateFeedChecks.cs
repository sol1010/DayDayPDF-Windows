using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.IO;
using PdfEditor.Preview;
using System.Printing;
using DaydayPDF.Setup;

internal static class UpdateFeedChecks
{
    private sealed class Replies(Func<HttpRequestMessage, HttpResponseMessage> reply) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        { token.ThrowIfCancellationRequested(); return Task.FromResult(reply(request)); }
    }

    private sealed class SlowStream(byte[] payload) : MemoryStream(payload)
    {
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default)
        {
            await Task.Delay(280, token);
            return await base.ReadAsync(buffer[..Math.Min(buffer.Length, 8)], token);
        }
    }

    internal static async Task Run()
    {
        var current = new Version(26, 12, 8, 6);
        var next = new Version(27, 0, 1, 0);
        if (DesktopUpdates.DisplayVersion(current) != "26.12.08.6" || DesktopUpdates.DisplayVersion(next) != "0.1" ||
            DesktopUpdates.DisplayVersion(new Version(27, 0, 1, 1)) != "0.1.1")
            throw new Exception("Incorrect release label");
        var tag = "v" + next;
        byte[] content = Encoding.UTF8.GetBytes("DayDayPDF update test");
        string digest = Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant();
        string url = $"{GitHubReleaseFeed.Repository}/releases/download/{tag}/anfyPDF.Setup.exe";
        string json = "";
        var target = new Uri("https://release-assets.githubusercontent.com/test");
        bool slow = true;
        using var http = new HttpClient(new Replies(request => {
            if (request.RequestUri!.Host == "api.github.com") return new(HttpStatusCode.OK) { Content = new StringContent(json) };
            if (request.RequestUri.AbsoluteUri == url) return new(HttpStatusCode.Found) { Headers = { Location = target } };
            return new(HttpStatusCode.OK) { Content = slow ? new StreamContent(new SlowStream(content)) : new ByteArrayContent(content) };
        }));
        var feed = new GitHubReleaseFeed(http);
        string Metadata(bool draft = false, bool prerelease = false, string? hash = null) => JsonSerializer.Serialize(new {
            tag_name = tag, draft, prerelease, assets = new[] { new { name = "anfyPDF.Setup.exe", state = "uploaded",
                size = content.Length, browser_download_url = url, digest = "sha256:" + (hash ?? digest) } } });
        json = Metadata();
        var release = await feed.LatestAsync(current, default) ?? throw new Exception("Update missing");
        using var output = new MemoryStream();
        var progress = new List<long>();
        await feed.DownloadAsync(release, output, default, progress.Add);
        if (!progress.SequenceEqual(new long[] { 8, 16, content.Length })) throw new Exception("Incorrect download progress");
        slow = false;
        if (!output.ToArray().SequenceEqual(content) || release.Version != next) throw new Exception("Unexpected payload");
        if (await feed.LatestAsync(next, default) != null || await feed.LatestAsync(new Version(30,0,0,0), default) != null)
            throw new Exception("Downgrade offered");
        tag = "v" + current;
        json = Metadata();
        if (await feed.LatestAsync(next, default) != null) throw new Exception("Legacy release offered to 0.1");
        tag = "v" + next;
        foreach (var flags in new[] { (true, false), (false, true) }) {
            json = Metadata(flags.Item1, flags.Item2);
            if (await feed.LatestAsync(current, default) != null) throw new Exception("Unpublished version offered");
        }
        async Task Reject(Func<Task> check) { try { await check(); } catch (InvalidDataException) { return; } throw new Exception("Invalid update accepted"); }
        json = Metadata(hash: "bad");
        await Reject(() => feed.LatestAsync(current, default));
        await Reject(() => feed.DownloadAsync(release with { Digest = new string('0', 64) }, Stream.Null, default));
        await Reject(() => feed.DownloadAsync(release with { Size = content.Length + 1 }, Stream.Null, default));
        target = new Uri("https://example.org/file");
        await Reject(() => feed.DownloadAsync(release, Stream.Null, default));
        using var canceled = new CancellationTokenSource();
        canceled.Cancel();
        try { await feed.DownloadAsync(release, Stream.Null, canceled.Token); throw new Exception("Cancellation ignored"); }
        catch (OperationCanceledException) { }
        CheckInstallerQueue();
        CheckReceiverRecovery();
        await CheckManualUpdates();
        Console.WriteLine("PASS stable feed, version, redirect, digest, length and cancellation");
    }

    private static void CheckReceiverRecovery()
    {
        string user = "anfyPDF.Test." + Guid.NewGuid().ToString("N");
        string receiver = @"Local\DaydayPDF.PrintReceiver." + user;
        int starts = 0;
        void Check(bool installed = true) => PrintReceiverRecovery.Check(user, () => installed, () => starts++);
        Check(false);
        using (new Mutex(false, @"Local\DayDayPDF.Setup." + user)) Check();
        using (new Mutex(false, receiver + ".Mutex")) Check();
        using (new Mutex(false, receiver + ".Worker")) Check();
        if (starts != 0) throw new Exception("Receiver started during setup, recovery or outside an installation");
        Check();
        using (new Mutex(false, receiver + ".Mutex")) Check();
        if (starts != 1) throw new Exception("Missing receiver was not started exactly once");
        Console.WriteLine("PASS missing receiver recovery, active worker and setup guards");
    }

    private static void CheckInstallerQueue()
    {
        if (SetupPrintGate.NeedsQueueCheck(true, false) || !SetupPrintGate.NeedsQueueCheck(true, true) ||
            !SetupPrintGate.NeedsQueueCheck(false, false)) throw new Exception("Incorrect receiver or queue preflight");
        foreach (var state in new[] { PrintJobStatus.None, PrintJobStatus.Spooling, PrintJobStatus.Printing,
            PrintJobStatus.Printed, PrintJobStatus.Printed | PrintJobStatus.Retained | PrintJobStatus.Completed,
            PrintJobStatus.Retained, PrintJobStatus.Error, PrintJobStatus.Deleting, PrintJobStatus.Paused | PrintJobStatus.Completed })
            if (!SetupPrintGate.Blocks(state, true)) throw new Exception($"Pending job ignored: {state}");
        foreach (var state in new[] { PrintJobStatus.Completed, PrintJobStatus.Deleted, PrintJobStatus.Completed | PrintJobStatus.Retained })
            if (SetupPrintGate.Blocks(state, true) || !SetupPrintGate.Blocks(state, false)) throw new Exception($"Unsafe queue change: {state}");

        var prompts = new List<string>();
        int poll = 0;
        SetupPrintGate.Wait(() => ++poll < 3 ? "DaydayPDF 작업 12" : null, prompts.Add, default, 0);
        if (poll != 3 || prompts.Count != 2 || !prompts[0].Contains("12")) throw new Exception("Installer did not resume");
        using var canceled = new CancellationTokenSource();
        try { SetupPrintGate.Wait(() => "busy", _ => canceled.Cancel(), canceled.Token, 0); throw new Exception("Installer ignored cancellation"); }
        catch (OperationCanceledException) when (canceled.IsCancellationRequested) { }
        try { SetupPrintGate.Wait(() => "pending", null, default); throw new Exception("Unattended update ignored active job"); }
        catch (IOException error) when (error.Message == "pending") { }
        Console.WriteLine("PASS manual setup waits, resumes and preserves pending receiver jobs");
    }

    private static async Task CheckManualUpdates()
    {
        string source = typeof(UpdateFeedChecks).Assembly.Location;
        byte[] bytes = await File.ReadAllBytesAsync(source);
        var version = Version.Parse(FileVersionInfo.GetVersionInfo(source).FileVersion!);
        string tag = "v" + version;
        string url = $"{GitHubReleaseFeed.Repository}/releases/download/{tag}/anfyPDF.Setup.exe";
        var digest = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        var cache = Directory.CreateTempSubdirectory("DaydayPDF-update-test-");
        int downloads = 0, launches = 0;
        bool offline = false;
        using var http = new HttpClient(new Replies(request =>
        {
            if (offline) throw new HttpRequestException("offline");
            if (request.RequestUri!.AbsoluteUri == url)
            {
                downloads++;
                return new(HttpStatusCode.OK) { Content = new ByteArrayContent(bytes) };
            }
            return new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new
            {
                tag_name = tag, draft = false, prerelease = false,
                assets = new[] { new { name = "anfyPDF.Setup.exe", state = "uploaded", size = bytes.Length,
                    browser_download_url = url, digest = "sha256:" + digest } }
            })) };
        }));
        bool Launch(ProcessStartInfo start)
        {
            if (start.FileName != Path.Combine(cache.FullName, "anfyPDF.Setup.exe") ||
                !start.ArgumentList.SequenceEqual(new[] { "--manual-after-exit", Environment.ProcessId.ToString() }))
                throw new Exception("Wrong manual installer command");
            launches++;
            return true;
        }
        var updates = new DesktopUpdates(http, cache.FullName, new Version(0, 0, 0, 0), true, Launch);
        void Expect(string status)
        {
            if (updates.Enabled || JsonSerializer.SerializeToElement(updates.Snapshot).GetProperty("status").GetString() != status)
                throw new Exception("Unexpected manual update state, expected " + status);
        }
        try
        {
            offline = true;
            await updates.Check();
            Expect("failed");
            offline = false;
            await updates.Check();
            Expect("available");
            if (downloads != 0 || updates.StartManualInstaller()) throw new Exception("Check applied an update");
            var states = new System.Collections.Concurrent.ConcurrentQueue<string>();
            var labels = new System.Collections.Concurrent.ConcurrentQueue<(string State, string? Label, int? Percent)>();
            updates.Changed += () => {
                var state = JsonSerializer.SerializeToElement(updates.Snapshot).GetProperty("status").GetString()!;
                states.Enqueue(state);
                labels.Enqueue((state, updates.ActivityText, updates.DownloadPercent));
            };
            await updates.Check(download: true);
            Expect("ready");
            var snapshot = JsonSerializer.SerializeToElement(updates.Snapshot);
            if (snapshot.GetProperty("receivedBytes").GetInt64() != bytes.Length ||
                snapshot.GetProperty("totalBytes").GetInt64() != bytes.Length ||
                snapshot.GetProperty("checkedAt").GetDateTimeOffset() == default ||
                !states.Distinct().SequenceEqual(new[] { "checking", "downloading", "verifying", "ready" }))
                throw new Exception("Incomplete update progress");
            if (labels.Any(item => item.State switch {
                "checking" => item.Label != "업데이트 확인 중…" || item.Percent.HasValue,
                "downloading" => item.Percent is not (>= 0 and <= 100) || item.Label != $"업데이트 다운로드 {item.Percent}%",
                "verifying" => item.Label != "업데이트 파일 검증 중…" || item.Percent.HasValue,
                "ready" => item.Label != null || item.Percent.HasValue,
                _ => true
            })) throw new Exception("Unexpected editor update indicator");
            var cached = new DesktopUpdates(http, cache.FullName, new Version(0, 0, 0, 0), true, Launch);
            var cachedStates = new List<string>();
            cached.Changed += () => cachedStates.Add(JsonSerializer.SerializeToElement(cached.Snapshot).GetProperty("status").GetString()!);
            await cached.Check(download: true);
            if (!cachedStates.SequenceEqual(new[] { "checking", "verifying", "ready" }) || downloads != 1)
                throw new Exception("Cached installer incorrectly reported as downloading");
            updates.Exit(normal: true);
            if (downloads != 1 || launches != 0) throw new Exception("Manual download installed on exit");
            File.WriteAllBytes(Path.Combine(cache.FullName, "anfyPDF.Setup.exe"), [0]);
            if (updates.StartManualInstaller() || launches != 0) throw new Exception("Tampered installer launched");
            Expect("install-failed");
            await updates.Check(download: true);
            if (!updates.StartManualInstaller()) throw new Exception("Manual install refused");
            Expect("installing");
            if (updates.ActivityText != "업데이트 설치 준비 중…" || updates.DownloadPercent.HasValue) throw new Exception("Missing install handoff indicator");
            await updates.Check(download: true);
            updates.Exit(normal: true);
            if (updates.StartManualInstaller() || launches != 1 || downloads != 2) throw new Exception("Duplicate installation");
            var current = new DesktopUpdates(http, cache.FullName, version, true, Launch);
            await current.Check();
            if (JsonSerializer.SerializeToElement(current.Snapshot).GetProperty("status").GetString() != "current")
                throw new Exception("Latest version not reported");
            Console.WriteLine("PASS manual check with auto off, download, retry, integrity, explicit install and restart command");
        }
        finally { cache.Delete(recursive: true); }
    }

    internal static async Task VerifyPublic(Version expected)
    {
        using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        http.DefaultRequestHeaders.UserAgent.ParseAdd("DayDayPDF-release-check");
        var feed = new GitHubReleaseFeed(http);
        var release = await feed.LatestAsync(new Version(0,0,0,0), default);
        if (release?.Version != expected) throw new Exception("Unexpected public release");
        await feed.DownloadAsync(release, Stream.Null, default);
        Console.WriteLine($"Verified public stable v{release.Version} ({release.Size} bytes)");
    }
}
