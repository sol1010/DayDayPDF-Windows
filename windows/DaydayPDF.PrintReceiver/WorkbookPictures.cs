using System.Buffers.Binary;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using PdfSharp.Internal.Png.BigGustave;

namespace DaydayPDF.PrintReceiver;

internal sealed record WorkbookLogo(int Width, int Height, byte[] Rgba)
{
    internal static WorkbookLogo? Read(byte[] bytes)
    {
        if (bytes.Length < 33 || !bytes.AsSpan(0, 8).SequenceEqual(new byte[] {137,80,78,71,13,10,26,10}) ||
            !bytes.AsSpan(12, 4).SequenceEqual("IHDR"u8)) return null;
        int w = BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(16)), h = BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(20));
        if (w < 8 || h < 4 || (long)w * h > 524288 || bytes[24] != 8 || bytes[25] != 6 || bytes[28] != 0) return null;
        var png = Png.Open(bytes, (IChunkVisitor?)null);
        int left = w, right = -1, top = h, bottom = -1, translucent = 0;
        for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++)
        {
            byte alpha = png.GetPixel(x, y).A;
            if (alpha == 0) continue;
            if (alpha < 255) translucent++;
            left = Math.Min(left, x); right = Math.Max(right, x); top = Math.Min(top, y); bottom = y;
        }
        if (translucent < 4 || right - left < 7 || bottom - top < 3) return null;
        int width = right - left + 1, height = bottom - top + 1;
        var pixels = new byte[width * height * 4];
        for (int y = 0, at = 0; y < height; y++)
        for (int x = 0; x < width; x++, at += 4)
        {
            var p = png.GetPixel(left + x, top + y);
            pixels[at] = p.R; pixels[at + 1] = p.G; pixels[at + 2] = p.B; pixels[at + 3] = p.A;
        }
        return new(width, height, pixels);
    }
}

internal sealed class WorkbookPictures
{
    [DllImport("ole32.dll")] private static extern int GetRunningObjectTable(uint reserved, out IRunningObjectTable table);
    [DllImport("ole32.dll")] private static extern int CreateBindCtx(uint reserved, out IBindCtx context);
    private static readonly SemaphoreSlim Readers = new(2);
    private readonly Func<string?> locate;
    private IReadOnlyList<WorkbookLogo>? cached;
    internal WorkbookPictures(Func<string?> locate) => this.locate = locate;

    internal static WorkbookPictures? ForJob(string title)
    {
        string name = Path.GetFileName(title);
        if (!(Path.GetExtension(name).ToLowerInvariant() is ".xlsx" or ".xlsm") ||
            name.Length > 255 || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return null;
        return new(() => Locate(name));
    }

    private static string? Locate(string name)
    {
        var files = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (GetRunningObjectTable(0, out var table) >= 0)
        {
            try
            {
                if (CreateBindCtx(0, out var context) >= 0)
                {
                    try
                    {
                        table.EnumRunning(out var list);
                        try
                        {
                            var item = new IMoniker[1];
                            while (list.Next(1, item, IntPtr.Zero) == 0)
                            {
                                try
                                {
                                    item[0].IsSystemMoniker(out int kind);
                                    if (kind != 2) continue;
                                    item[0].GetDisplayName(context, null, out string path);
                                    if (Path.IsPathFullyQualified(path) && name.Equals(Path.GetFileName(path), StringComparison.OrdinalIgnoreCase))
                                        files.Add(path);
                                }
                                catch (COMException) { }
                                finally { Marshal.ReleaseComObject(item[0]); }
                            }
                        }
                        finally { Marshal.ReleaseComObject(list); }
                    }
                    finally { Marshal.ReleaseComObject(context); }
                }
            }
            finally { Marshal.ReleaseComObject(table); }
        }
        if (files.Count != 0) return files.Count == 1 ? files.Single() : null;
        string link = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Recent), name + ".lnk");
        if (!File.Exists(link) || Type.GetTypeFromProgID("WScript.Shell") is not { } type) return null;
        dynamic shell = Activator.CreateInstance(type)!;
        try
        {
            dynamic shortcut = shell.CreateShortcut(link);
            try
            {
                string path = shortcut.TargetPath;
                return Path.IsPathFullyQualified(path) && name.Equals(Path.GetFileName(path), StringComparison.OrdinalIgnoreCase) ? path : null;
            }
            finally { Marshal.ReleaseComObject(shortcut); }
        }
        finally { Marshal.ReleaseComObject(shell); }
    }

    internal IReadOnlyList<WorkbookLogo> Get(CancellationToken stop)
    {
        if (cached != null) return cached;
        if (!Readers.Wait(0)) return cached = [];
        var read = Task.Run(() =>
        {
            try { return Load(locate()); }
            catch (Exception ex) when (ex is not OutOfMemoryException) { return []; }
            finally { Readers.Release(); }
        });
        return cached = read.Wait(TimeSpan.FromSeconds(3), stop) ? read.Result : [];
    }

    private static List<WorkbookLogo> Load(string? path)
    {
        List<WorkbookLogo> result = [];
        if (path == null) return result;
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        if (file.Length > 256L * 1024 * 1024) return result;
        using var archive = new ZipArchive(file, ZipArchiveMode.Read);
        int stored = 0, count = 0;
        long input = 0;
        foreach (var e in archive.Entries)
        {
            if (!e.FullName.StartsWith("xl/media/", StringComparison.Ordinal) ||
                !e.Name.EndsWith(".png", StringComparison.OrdinalIgnoreCase) || e.Length is < 33 or > 4194304) continue;
            if (++count > 32 || (input += e.Length) > 16 * 1024 * 1024) return [];
            using var stream = e.Open();
            var bytes = new byte[(int)e.Length]; stream.ReadExactly(bytes);
            if (WorkbookLogo.Read(bytes) is not { } logo) continue;
            if ((stored += logo.Rgba.Length) > 16 * 1024 * 1024) return [];
            if (!result.Any(p => p.Width == logo.Width && p.Height == logo.Height && p.Rgba.AsSpan().SequenceEqual(logo.Rgba)))
                result.Add(logo);
        }
        return result;
    }
}
