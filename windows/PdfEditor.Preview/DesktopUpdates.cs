using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Windows.Threading;
using Microsoft.Win32;

namespace PdfEditor.Preview;

internal sealed class DesktopUpdates
{
    private const string Key = @"HKEY_CURRENT_USER\Software\DaydayPDF\Updates";
    private static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    private readonly string _cache;
    private string Setup => Path.Combine(_cache, "anfyPDF.Setup.exe");
    private readonly HttpClient _http;
    private readonly Func<ProcessStartInfo, bool> _launch;
    private readonly DispatcherTimer _timer = new() { Interval = TimeSpan.FromHours(12) };
    private readonly Version _installed;
    private CancellationTokenSource? _check;
    private WindowsRelease? _offered;
    private WindowsRelease? _ready;
    internal bool CanInstall => Available && _status == "ready" && _ready is not null;
    private string _status = "off";
    private long _received;
    internal int? DownloadPercent => _status == "downloading" && _offered is { Size: > 0 } release
        ? (int)Math.Clamp(100L * _received / release.Size, 0, 100) : null;

    internal string? ActivityText => _status switch
    {
        "checking" => "업데이트 확인 중…",
        "downloading" => DownloadPercent is int percent ? $"업데이트 다운로드 {percent}%" : "업데이트 다운로드 중…",
        "verifying" => "업데이트 파일 검증 중…",
        "ready" when Enabled => "종료 시 업데이트",
        "installing" => "업데이트 설치 준비 중…",
        _ => null
    };
    private DateTimeOffset? _checkedAt;
    private bool _autoInstalled;
    private Version? _failedInstall;
    private string CheckStamp => Path.Combine(_cache, "last-check");
    internal event Action? Changed;
    internal bool Enabled { get; private set; }
    internal bool Available { get; }

    internal DesktopUpdates() : this(
        new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) { Timeout = TimeSpan.FromMinutes(20) },
        Path.Combine(Local, "anfyPDF", "Updates"), typeof(DesktopUpdates).Assembly.GetName().Version!,
        string.Equals(Environment.ProcessPath, Path.Combine(Local, "Programs", "anfyPDF", "anfyPDF.exe"), StringComparison.OrdinalIgnoreCase),
        start => { using var process = Process.Start(start); return process is not null; }) { }

    internal DesktopUpdates(HttpClient http, string cache, Version installed, bool available, Func<ProcessStartInfo, bool> launch)
    {
        _http = http;
        _cache = cache;
        _installed = installed;
        Available = available;
        _launch = launch;
    }

    internal static string DisplayVersion(Version version)
    {
        if (version.Major != 27) return $"{version.Major}.{version.Minor:D2}.{version.Build:D2}.{version.Revision}";
        return version.Revision == 0 ? $"{version.Minor}.{version.Build}" : $"{version.Minor}.{version.Build}.{version.Revision}";
    }

    internal object Snapshot => new
    {
        cmd = "update-state", enabled = Enabled, available = Available, status = _status,
        version = (_ready ?? _offered) is { } release ? DisplayVersion(release.Version) : null,
        installedVersion = DisplayVersion(_installed), autoInstalled = _autoInstalled, checkedAt = _checkedAt,
        previousInstallFailed = _failedInstall is not null && _failedInstall > _installed && (_offered is null || _offered.Version == _failedInstall),
        receivedBytes = _received, totalBytes = _offered?.Size ?? 0
    };

    internal void Start()
    {
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("anfyPDF-Windows/" + _installed);
        _timer.Tick += (_, _) => { if (Enabled) _ = Check(download: true); };
        if (Available)
        {
            _autoInstalled = Equals(Registry.GetValue(Key, "LastAutoInstalledVersion", null), _installed.ToString());
            Version.TryParse(Registry.GetValue(Key, "LastAutoFailedVersion", null) as string, out _failedInstall);
            if (File.Exists(CheckStamp)) _checkedAt = File.GetLastWriteTimeUtc(CheckStamp);
        }
        Enabled = Available && Equals(Registry.GetValue(Key, "Automatic", 0), 1);
        if (Enabled) { _timer.Start(); _ = Check(download: true); }
        else if (Available) Discard();
    }

    internal void SetEnabled(bool enabled)
    {
        if (!Available || Enabled == enabled) return;
        Registry.SetValue(Key, "Automatic", enabled ? 1 : 0, RegistryValueKind.DWord);
        Enabled = enabled;
        if (enabled) { Changed?.Invoke(); _timer.Start(); _ = Check(download: true); }
        else
        {
            _timer.Stop();
            _check?.Cancel();
            _check = null;
            _ready = _offered = null;
            Discard();
            SetStatus("off");
        }
    }

    private void Discard()
    {
        try { File.Delete(Setup); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    private void SetStatus(string status) { _status = status; Changed?.Invoke(); }

    internal Task Check(bool download = false) =>
        Available && _check is null && _status != "installing" ? CheckAsync(download) : Task.CompletedTask;

    private async Task CheckAsync(bool download)
    {
        using var check = new CancellationTokenSource(TimeSpan.FromMinutes(20));
        _check = check;
        string? temp = null;
        try
        {
            _received = 0;
            SetStatus("checking");
            var feed = new GitHubReleaseFeed(_http);
            var release = await feed.LatestAsync(_installed, check.Token);
            check.Token.ThrowIfCancellationRequested();
            _checkedAt = DateTimeOffset.UtcNow;
            try { Directory.CreateDirectory(_cache); File.WriteAllBytes(CheckStamp, []); }
            catch (IOException) { } catch (UnauthorizedAccessException) { }
            _offered = release;
            if (release is null) { _ready = null; Discard(); SetStatus("current"); return; }
            if (_ready == release && File.Exists(Setup)) { SetStatus("ready"); return; }
            _ready = null;
            if (!download && !Enabled) { SetStatus("available"); return; }
            Directory.CreateDirectory(_cache);
            foreach (var partial in Directory.EnumerateFiles(_cache, "*.partial"))
            {
                if (Guid.TryParseExact(Path.GetFileNameWithoutExtension(partial), "N", out _) &&
                    File.GetLastWriteTimeUtc(partial) < DateTime.UtcNow.AddDays(-1))
                    try { File.Delete(partial); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
            if (File.Exists(Setup) && new FileInfo(Setup).Length == release.Size)
            {
                SetStatus("verifying");
                using var previous = File.OpenRead(Setup);
                var digest = await SHA256.HashDataAsync(previous, check.Token);
                check.Token.ThrowIfCancellationRequested();
                if (Convert.ToHexString(digest).Equals(release.Digest, StringComparison.OrdinalIgnoreCase) &&
                    Version.TryParse(FileVersionInfo.GetVersionInfo(Setup).FileVersion, out var version) && version == release.Version)
                {
                    _ready = release;
                    SetStatus("ready");
                    return;
                }
            }
            SetStatus("downloading");
            IProgress<long> progress = new Progress<long>(value =>
            {
                if (_check != check || _status != "downloading" || value <= _received) return;
                _received = value;
                Changed?.Invoke();
            });
            temp = Path.Combine(_cache, Guid.NewGuid().ToString("N") + ".partial");
            await using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                128 * 1024, FileOptions.Asynchronous | FileOptions.SequentialScan))
                await feed.DownloadAsync(release, file, check.Token, progress.Report);
            check.Token.ThrowIfCancellationRequested();
            _received = release.Size;
            SetStatus("verifying");
            if (!Version.TryParse(FileVersionInfo.GetVersionInfo(temp).FileVersion, out var embedded) || embedded != release.Version)
                throw new InvalidDataException();
            File.Move(temp, Setup, true);
            _ready = release;
            SetStatus("ready");
        }
        catch (Exception) when (_check != check) { }
        catch (Exception) { SetStatus(_ready is not null ? "ready" : _status == "checking" ? "failed" : "download-failed"); }
        finally
        {
            if (temp is not null) try { File.Delete(temp); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            if (_check == check) _check = null;
        }
    }

    internal bool StartManualInstaller()
    {
        if (!CanInstall) return false;
        if (StartInstaller(manual: true)) { SetStatus("installing"); return true; }
        _ready = _offered = null;
        SetStatus("install-failed");
        return false;
    }

    internal void Exit(bool normal)
    {
        _timer.Stop();
        _check?.Cancel();
        if (normal && Enabled && _status != "installing") StartInstaller(manual: false);
    }

    private bool StartInstaller(bool manual)
    {
        if (_ready is not { } release) return false;
        try
        {
            using var file = File.Open(Setup, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (file.Length != release.Size || !Convert.ToHexString(SHA256.HashData(file)).Equals(release.Digest, StringComparison.OrdinalIgnoreCase)) return false;
            var start = new ProcessStartInfo(Setup) { UseShellExecute = false, CreateNoWindow = true };
            start.ArgumentList.Add(manual ? "--manual-after-exit" : "--apply-after-exit");
            start.ArgumentList.Add(Environment.ProcessId.ToString(System.Globalization.CultureInfo.InvariantCulture));
            return _launch(start);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        catch (System.ComponentModel.Win32Exception) { }
        return false;
    }
}
