using System.IO;

namespace DaydayPDF.Setup;

internal sealed class LegacyInstallation
{
    internal const string Name = "DaydayPDF";
    internal readonly string Root;
    internal string Editor => Path.Combine(Root, Name + ".exe");
    internal string Receiver => Path.Combine(Root, Name + ".PrintReceiver.exe");
    private string Marker => Path.Combine(Root, "installed-by-daydaypdf.txt");

    internal LegacyInstallation(string programs) => Root = Path.Combine(programs, Name);

    internal bool Owned => Directory.Exists(Root) &&
        !File.GetAttributes(Root).HasFlag(FileAttributes.ReparsePoint) &&
        File.Exists(Marker) && !File.GetAttributes(Marker).HasFlag(FileAttributes.ReparsePoint) &&
        File.ReadAllText(Marker) == "DaydayPDF.Setup.v1";

    internal void Retire()
    {
        if (!Owned) return;
        foreach (string name in new[] { Name + ".exe", Name + ".PrintReceiver.exe", Name + ".Setup.exe", "pdf.ico" })
            File.Delete(Path.Combine(Root, name));
        File.Delete(Marker);
        if (!Directory.EnumerateFileSystemEntries(Root).Any()) Directory.Delete(Root);
    }
}
