namespace DaydayPDF.PrintReceiver;

internal static class PrintStaging
{
    internal static string New(string target) => Path.Combine(Path.GetDirectoryName(target)!,
        Path.GetFileNameWithoutExtension(target)[^32..] + "." + Guid.NewGuid().ToString("N") + ".partial.pdf");

    internal static void Delete(string file)
    {
        try { File.Delete(file); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    internal static void ClearPrevious(string target)
    {
        Delete(target + ".partial.pdf");
        string key = Path.GetFileNameWithoutExtension(target)[^32..];
        try
        {
            foreach (string file in Directory.EnumerateFiles(Path.GetDirectoryName(target)!, key + ".*.partial.pdf"))
            {
                string name = Path.GetFileName(file);
                if (name.Length == key.Length + 1 + 32 + ".partial.pdf".Length &&
                    Guid.TryParseExact(name.AsSpan(key.Length + 1, 32), "N", out _)) Delete(file);
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    internal static void Publish(string file, string target, CancellationToken stop, bool replace = false)
    {
        for (int attempt = 0; ; attempt++)
        {
            stop.ThrowIfCancellationRequested();
            try { File.Move(file, target, replace); return; }
            catch (IOException ex) when ((ex.HResult & 0xffff) is 32 or 33 && attempt < 6)
            {
                stop.WaitHandle.WaitOne(50 << attempt);
            }
        }
    }
}
