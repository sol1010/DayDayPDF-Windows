using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using DaydayPDF.Printing;
using Microsoft.Win32;

namespace PdfEditor.Preview;

internal static class PrintReceiverRecovery
{
    internal static async Task WatchAsync(CancellationToken stop)
    {
        string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "anfyPDF");
        if (!string.Equals(Environment.ProcessPath, Path.Combine(root, "anfyPDF.exe"), StringComparison.OrdinalIgnoreCase)) return;
        string receiver = Path.Combine(root, "anfyPDF.PrintReceiver.exe");
        string user = PrintInbox.UserKey;
        try
        {
            using var editor = Process.GetCurrentProcess();
            long? lastStart = null;
            while (!stop.IsCancellationRequested)
            {
                Check(user, () => Installed(root, receiver), () =>
                {
                    long now = Environment.TickCount64;
                    if (stop.IsCancellationRequested || lastStart is long last && now - last < 60000) return;
                    using var process = Process.Start(new ProcessStartInfo(receiver, "--recover")
                    {
                        UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden
                    });
                    lastStart = now;
                });
                var processes = Process.GetProcessesByName("anfyPDF.PrintReceiver");
                try
                {
                    var local = processes.Where(p => BelongsToEditor(p, editor.SessionId, receiver)).ToArray();
                    if (local.Length == 0) return;
                    await Task.WhenAll(local.Select(p => p.WaitForExitAsync(stop))).ConfigureAwait(false);
                    if (local.All(p => p.ExitCode == 0)) return;
                }
                finally
                {
                    foreach (var process in processes) process.Dispose();
                }
                await Task.Delay(TimeSpan.FromSeconds(2), stop).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or Win32Exception
            or System.Security.SecurityException or WaitHandleCannotBeOpenedException or InvalidOperationException)
        {
            Trace.WriteLine($"Print receiver recovery: {e.GetType().Name}");
        }
    }

    private static bool BelongsToEditor(Process process, int session, string path)
    {
        try
        {
            return process.SessionId == session && string.Equals(process.MainModule?.FileName, path, StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception e) when (e is InvalidOperationException or Win32Exception) { return false; }
    }

    private static bool Installed(string root, string receiver)
    {
        string marker = Path.Combine(root, "installed-by-anfypdf.txt");
        if (!File.Exists(receiver) || !File.Exists(marker) ||
            File.GetAttributes(root).HasFlag(FileAttributes.ReparsePoint) ||
            File.GetAttributes(receiver).HasFlag(FileAttributes.ReparsePoint) ||
            File.GetAttributes(marker).HasFlag(FileAttributes.ReparsePoint) ||
            File.ReadAllText(marker) != "anfyPDF.Setup.v1") return false;
        const string run = @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run";
        return string.Equals(Registry.GetValue(run, "anfyPDF Print Receiver", null) as string,
            $"\"{receiver}\"", StringComparison.OrdinalIgnoreCase);
    }

    internal static void Check(string user, Func<bool> installed, Action start)
    {
        string prefix = @"Local\DaydayPDF.PrintReceiver." + user;
        if (Exists(prefix + ".Mutex") || Exists(prefix + ".Worker") || !installed()) return;
        if (!Exists(@"Local\DayDayPDF.Setup." + user)) start();
    }

    private static bool Exists(string name)
    {
        if (!Mutex.TryOpenExisting(name, out var mutex)) return false;
        mutex.Dispose();
        return true;
    }
}
