using System.IO;

namespace PdfEditor.Preview;

internal static class ClosedRecoveryTabs
{
    private static string Folder => Path.Combine(DesktopRecoveryStore.DataFolder, "closed-recovery-tabs");

    internal static void Record(IEnumerable<Guid> ids)
    {
        foreach (var id in ids.Distinct())
        {
            if (id == Guid.Empty) continue;
            Directory.CreateDirectory(Folder);
            using var marker = new FileStream(Path.Combine(Folder, id.ToString("N")), FileMode.OpenOrCreate, FileAccess.Write, FileShare.Read);
        }
    }

    internal static Guid[] Read() => Directory.Exists(Folder)
        ? Directory.EnumerateFiles(Folder).Select(Path.GetFileName)
            .Select(s => Guid.TryParseExact(s, "N", out Guid id) ? id : Guid.Empty).Where(id => id != Guid.Empty).ToArray()
        : [];

    internal static void Complete(IEnumerable<Guid> ids)
    {
        foreach (var id in ids) File.Delete(Path.Combine(Folder, id.ToString("N")));
    }
}
