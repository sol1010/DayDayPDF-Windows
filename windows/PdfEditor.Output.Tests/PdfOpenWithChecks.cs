using System.IO;
using DaydayPDF.Setup;
using Microsoft.Win32;

internal static class PdfOpenWithChecks
{
    private static void CheckLegacyFolder()
    {
        var temporary = Directory.CreateTempSubdirectory("anfy-migration-");
        try
        {
            var old = new LegacyInstallation(temporary.FullName);
            Directory.CreateDirectory(old.Root);
            File.WriteAllText(old.Editor, "old");
            string other = Path.Combine(old.Root, "keep.txt");
            File.WriteAllText(other, "keep");
            old.Retire();
            if (!File.Exists(old.Editor)) throw new Exception("Unowned folder changed");
            File.WriteAllText(Path.Combine(old.Root, "installed-by-daydaypdf.txt"), "DaydayPDF.Setup.v1");
            File.WriteAllText(old.Receiver, "old");
            old.Retire(); old.Retire();
            if (old.Owned || File.Exists(old.Editor) || File.Exists(old.Receiver) || !File.Exists(other)) throw new Exception("Legacy install cleanup");
        }
        finally { temporary.Delete(true); }
    }

    internal static void Run()
    {
        string fixture = @"Software\anfyPDF.Tests\OpenWith-" + Guid.NewGuid().ToString("N");
        try
        {
            using var user = Registry.CurrentUser.CreateSubKey(fixture);
            void Set(string path, string name, string value) { using var k = user.CreateSubKey(path); k.SetValue(name, value); }
            string? Value(string path, string name) { using var k = user.OpenSubKey(path); return k?.GetValue(name) as string; }
            void Expect(string path, string name, string? value)
            { if (Value(path, name) != value) throw new Exception(path + ": " + name); }
            const string cls = PdfOpenWith.Classes, apps = cls + @"\Applications\", recent = PdfOpenWith.FileExt + @"\OpenWithList";
            const string installed = @"C:\Applications\anfyPDF\anfyPDF.exe";
            const string previous = @"C:\Applications\DaydayPDF\DaydayPDF.exe";
            string stale = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"), "PdfEditor.exe");
            string vendor = Path.Combine(Environment.SystemDirectory, "notepad.exe");
            Set(apps + @"PdfEditor.exe\shell\open\command", "", $"\"{stale}\" \"%1\"");
            Set(PdfOpenWith.Mui, stale + ".ApplicationCompany", "PdfEditor.Preview");
            Set(PdfOpenWith.Mui, installed + ".FriendlyAppName", "PdfEditor.Preview");
            Set(PdfOpenWith.Mui, installed + ".ApplicationCompany", "PdfEditor.Preview");
            Set(apps + @"PdfEditors.exe\shell\open\command", "", $"\"{vendor}\" \"%1\"");
            Set(PdfOpenWith.Mui, vendor + ".FriendlyAppName", "PdfEditor.Preview");
            Set(apps + @"PdfEditor.exe\SupportedTypes", ".pdf", "");
            Set(apps + @"PdfEditor.exe\SupportedTypes", ".other", "");
            Set(recent, "a", "PdfEditor.exe"); Set(recent, "b", "ALPDF.exe");
            Set(recent, "c", "DaydayPDF.Setup_DEV_26.09.17.02_x64.exe"); Set(recent, "d", "PdfEditors.exe");
            Set(recent, "e", "PdfEditor.Preview (1).exe"); Set(recent, "MRUList", "ceadb");
            Set(cls + @"\.pdf\OpenWithList\PdfEditor.Preview.exe", "", "");
            Set(cls + @"\OldPdfAlias\shell\open\command", "", $"\"{stale}\" \"%1\"");
            foreach (string pdf in new[] { cls + @"\.pdf", PdfOpenWith.FileExt, cls + @"\SystemFileAssociations\.pdf" })
                foreach (string id in new[] { "OldPdfAlias", @"Applications\PdfEditor.exe", "DaydayPDF.Document", "Hpdf.Document.pdf.120", "WhalePDF" })
                    Set(pdf + @"\OpenWithProgids", id, "");
            string choice = PdfOpenWith.FileExt + @"\UserChoice";
            Set(choice, "ProgId", "OldPdfAlias"); Set(choice, "Hash", "original-choice");
            PdfOpenWith.Clean(user, installed);
            PdfOpenWith.Clean(user, installed);
            Expect(recent, "MRUList", "db"); Expect(recent, "a", null); Expect(recent, "c", null); Expect(recent, "e", null);
            Expect(apps + "PdfEditor.exe", "NoOpenWith", ""); Expect(apps + "PdfEditors.exe", "NoOpenWith", null);
            Expect(apps + @"PdfEditor.exe\SupportedTypes", ".pdf", null); Expect(apps + @"PdfEditor.exe\SupportedTypes", ".other", "");
            foreach (string pdf in new[] { cls + @"\.pdf", PdfOpenWith.FileExt, cls + @"\SystemFileAssociations\.pdf" })
            {
                string ids = pdf + @"\OpenWithProgids";
                Expect(ids, "OldPdfAlias", null); Expect(ids, @"Applications\PdfEditor.exe", null);
                Expect(ids, "DaydayPDF.Document", ""); Expect(ids, "Hpdf.Document.pdf.120", ""); Expect(ids, "WhalePDF", "");
            }
            Expect(choice, "Hash", "original-choice"); Expect(choice, "ProgId", "OldPdfAlias");
            Expect(cls + @"\OldPdfAlias\shell\open\command", "", $"\"{installed}\" \"%1\"");
            Expect(PdfOpenWith.Mui, installed + ".FriendlyAppName", "anfyPDF");
            Expect(PdfOpenWith.Mui, installed + ".ApplicationCompany", "anfyPDF");
            Expect(PdfOpenWith.Mui, vendor + ".FriendlyAppName", "PdfEditor.Preview");
            Set(choice, "ProgId", "Hpdf.Document.pdf.120"); PdfOpenWith.Clean(user, installed);
            Expect(choice, "ProgId", "Hpdf.Document.pdf.120"); Expect(choice, "Hash", "original-choice");
            Set(apps + @"DaydayPDF.exe\shell\open\command", "", $"\"{previous}\" \"%1\"");
            Set(apps + @"DaydayPDF.exe\shell\open\command", "", $"\"{previous}\" \"%1\"");
            PdfOpenWith.Clean(user, installed, previous);
            Expect(choice, "ProgId", "Hpdf.Document.pdf.120"); Expect(choice, "Hash", "original-choice");
            Expect(apps + @"DaydayPDF.exe\shell\open\command", "", $"\"{installed}\" \"%1\"");
            Expect(apps + @"DaydayPDF.exe\DefaultIcon", "", installed + ",0");
            Expect(apps + @"DaydayPDF.exe\Application", "ApplicationIcon", installed + ",0");
            Set(choice, "ProgId", @"Applications\DaydayPDF.exe");
            Set(recent, "f", "DaydayPDF.exe");
            for (int pass = 0; pass < 2; pass++) PdfOpenWith.Clean(user, installed, previous);
            Expect(recent, "f", null);
            Expect(choice, "Hash", "original-choice");
            Expect(choice, "ProgId", @"Applications\DaydayPDF.exe");
            Expect(apps + "DaydayPDF.exe", "NoOpenWith", "");
            Expect(apps + @"DaydayPDF.exe\shell\open\command", "", $"\"{installed}\" \"%1\"");
            CheckLegacyFolder();
            Console.WriteLine("PASS PDF menu migration, legacy default, vendor preservation and repeated updates");
        }
        finally { Registry.CurrentUser.DeleteSubKeyTree(fixture, false); }
    }
}
