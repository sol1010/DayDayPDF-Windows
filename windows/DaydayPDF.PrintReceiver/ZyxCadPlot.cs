using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using DaydayPDF.Printing;

namespace DaydayPDF.PrintReceiver;

internal static class ZyxCadPlot
{
    internal static bool IsDrawing(string title) => Path.IsPathFullyQualified(title) &&
        (Path.GetExtension(title).Equals(".dwg", StringComparison.OrdinalIgnoreCase) ||
         Path.GetExtension(title).Equals(".dxf", StringComparison.OrdinalIgnoreCase));

    private static bool LayoutTitle(string title) => title.Length is > 2 and <= 512 && title.Contains(' ') &&
        title.IndexOfAny(Path.GetInvalidFileNameChars()) < 0;

    private static bool HasCadWindow(string title)
    {
        if (!LayoutTitle(title)) return false;
        using var current = Process.GetCurrentProcess();
        int sessionId = current.SessionId;
        bool match = false;
        bool model = title.EndsWith(" 모형", StringComparison.Ordinal) || title.EndsWith(" Model", StringComparison.OrdinalIgnoreCase);
        foreach (var process in Process.GetProcessesByName("ZYXCAD"))
        {
            using (process)
            {
                if (model && process.SessionId == sessionId) { match = true; continue; }
                string caption = process.MainWindowTitle;
                for (int i = title.IndexOf(' '); i > 0; i = title.IndexOf(' ', i + 1))
                {
                    string stem = title[..i];
                    if (caption.Contains(stem + ".dwg", StringComparison.OrdinalIgnoreCase) ||
                        caption.Contains(stem + ".dxf", StringComparison.OrdinalIgnoreCase)) { match = true; break; }
                }
            }
        }
        return match;
    }

    internal static bool MatchesLayout(string title, string path, string layout, bool model)
    {
        if (IsDrawing(title)) return title.Equals(path, StringComparison.OrdinalIgnoreCase);
        string prefix = Path.GetFileNameWithoutExtension(path) + " ";
        if (!title.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
        string label = title[prefix.Length..];
        return label.Equals(layout, StringComparison.OrdinalIgnoreCase) || model && label == "모형";
    }

    internal static void TryRestore(string drawing, DateTime submitted, byte[] mode, string staging, string target, CancellationToken stop)
    {
        string candidate = PrintStaging.New(target);
        try
        {
            if (!IsDrawing(drawing) && !HasCadWindow(drawing)) return;
            int dpi = IsDrawing(drawing) ? 0 : FastPrinter.DeviceCaps(mode)[2];
            var command = new ProcessStartInfo(Environment.ProcessPath!)
                { UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden };
            foreach (string arg in new[] { "--zyx-plot", drawing, submitted.Ticks.ToString(CultureInfo.InvariantCulture), staging, candidate, dpi.ToString(CultureInfo.InvariantCulture) })
                command.ArgumentList.Add(arg);
            using var child = Process.Start(command);
            if (child is null) return;
            try
            {
                long start = Environment.TickCount64;
                while (!child.WaitForExit(200))
                {
                    stop.ThrowIfCancellationRequested();
                    if (Environment.TickCount64 - start >= 60000) return;
                    ReceiverProgress.Advanced();
                }
                stop.ThrowIfCancellationRequested();
                if (child.ExitCode == 0) PrintStaging.Publish(candidate, staging, stop, replace: true);
            }
            finally
            {
                if (!child.HasExited) { child.Kill(); child.WaitForExit(3000); }
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception or InvalidOperationException) { }
        finally { PrintStaging.Delete(candidate); }
    }

    private static bool IsStaging(string path, out string key)
    {
        key = "";
        if (!Path.IsPathFullyQualified(path) || !string.Equals(Path.GetDirectoryName(Path.GetFullPath(path)),
            PrintInbox.Root, StringComparison.OrdinalIgnoreCase)) return false;
        string[] parts = Path.GetFileName(path).Split('.');
        if (parts is not [var job, var nonce, "partial", "pdf"] || !Guid.TryParseExact(job, "N", out _) ||
            !Guid.TryParseExact(nonce, "N", out _)) return false;
        key = job;
        return true;
    }

    internal static int Run(string drawing, long ticks, string spool, string native, int dpi)
    {
        if (!(IsDrawing(drawing) || LayoutTitle(drawing)) || !IsStaging(spool, out var job) || !IsStaging(native, out var other) ||
            job != other || !PrintInbox.HasSafeDirectory(PrintInbox.Root) || !File.Exists(spool) || File.Exists(native) ||
            File.GetAttributes(spool).HasFlag(FileAttributes.ReparsePoint)) return 1;
        int result = 1;
        var thread = new Thread(() =>
        {
            try
            {
                int? rotation = ExportWhenIdle(drawing, native, new DateTime(ticks, DateTimeKind.Utc));
                if (rotation is null) { result = 2; return; }
                for (int i = 0; i < 40; i++)
                {
                    try
                    {
                        bool complete;
                        using (var file = File.Open(native, FileMode.Open, FileAccess.Read, FileShare.Read))
                            complete = WindowsPdfReplay.CompletePdf(file);
                        if (complete)
                        {
                            result = CadPlotComparison.MatchOrAlign(spool, native, rotation.Value, dpi) ? 0 : 3;
                            return;
                        }
                    }
                    catch (IOException) { }
                    Thread.Sleep(125);
                }
            }
            catch (Exception) { }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        return result;
    }

    [DllImport("ole32.dll")] private static extern int GetRunningObjectTable(uint reserved, out IRunningObjectTable table);
    [DllImport("ole32.dll")] private static extern int CreateBindCtx(uint reserved, out IBindCtx context);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    private static object? OpenDrawing(string title, out string path)
    {
        path = "";
        if (GetRunningObjectTable(0, out var table) < 0 || CreateBindCtx(0, out var context) < 0) return null;
        table.EnumRunning(out var entries);
        IMoniker[] item = new IMoniker[1];
        object? found = null;
        while (entries.Next(1, item, IntPtr.Zero) == 0)
        {
            try
            {
                item[0].IsSystemMoniker(out int kind);
                if (kind != 2) continue;
                item[0].GetDisplayName(context, null, out string name);
                if (!IsDrawing(name)) continue;
                if (IsDrawing(title) ? !title.Equals(name, StringComparison.OrdinalIgnoreCase) :
                    !title.StartsWith(Path.GetFileNameWithoutExtension(name) + " ", StringComparison.OrdinalIgnoreCase)) continue;
                if (found != null || table.GetObject(item[0], out found) < 0) return null;
                path = name;
            }
            catch (COMException) { }
            finally { Marshal.ReleaseComObject(item[0]); }
        }
        return found;
    }

    private static int? ExportWhenIdle(string title, string native, DateTime submitted)
    {
        long start = Environment.TickCount64;
        while (true)
        {
            bool retry = false;
            try
            {
                var rotation = Export(title, native, submitted, out retry);
                if (rotation.HasValue || !retry) return rotation;
            }
            catch (COMException e) when (e.HResult is unchecked((int)0x80010001) or unchecked((int)0x8001010A) or unchecked((int)0x80020009)) { }
            if (File.Exists(native) || Environment.TickCount64 - start >= 15000) return null;
            Thread.Sleep(300);
        }
    }

    private static int? Export(string title, string native, DateTime submitted, out bool retry)
    {
        retry = false;
        dynamic? doc = OpenDrawing(title, out string drawing);
        if (doc is null) { retry = true; return null; }
        dynamic app = doc.Application;
        GetWindowThreadProcessId((IntPtr)(long)app.HWND, out uint pid);
        using var cad = Process.GetProcessById(checked((int)pid));
        if (!cad.ProcessName.Equals("ZYXCAD", StringComparison.OrdinalIgnoreCase) ||
            !drawing.Equals((string)app.ActiveDocument.FullName, StringComparison.OrdinalIgnoreCase) ||
            !drawing.Equals((string)doc.FullName, StringComparison.OrdinalIgnoreCase)) return null;
        if (File.GetLastWriteTimeUtc(drawing) > submitted.AddSeconds(1)) return null;
        dynamic layout = doc.ActiveLayout;
        int rotation = (int)layout.PlotRotation;
        string layoutName = (string)layout.Name;
        if (!MatchesLayout(title, drawing, layoutName, (bool)layout.ModelType)) return null;
        if (rotation is < 0 or > 3) return null;
        if ((Convert.ToInt32(doc.GetVariable("CMDACTIVE")) & 1) != 0) { retry = true; return null; }
        int modified = Convert.ToInt32(doc.GetVariable("DBMOD"));
        if (!(bool)doc.Plot.PlotToFile(native, "DWG to PDF.pc5")) { retry = true; return null; }
        if (!drawing.Equals((string)app.ActiveDocument.FullName, StringComparison.OrdinalIgnoreCase) ||
            layoutName != (string)doc.ActiveLayout.Name || modified != Convert.ToInt32(doc.GetVariable("DBMOD"))) return null;
        return rotation;
    }
}
