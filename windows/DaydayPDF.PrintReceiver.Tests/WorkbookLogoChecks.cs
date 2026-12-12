extern alias receiver;
using System.IO.Compression;
using Pictures = receiver::DaydayPDF.PrintReceiver.WorkbookPictures;
using Logos = receiver::DaydayPDF.PrintReceiver.WorkbookLogoReplay;
using Images = receiver::DaydayPDF.PrintReceiver.ReplayImages;

namespace DaydayPDF.PrintReceiver;

internal static class WorkbookLogoChecks
{
    private const string Original = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAMCAYAAAADFL+5AAAAN0lEQVR4nGMUcFvwn4EwaPywK6GBkCIBtwUgNfUMJAAmhgEGTKMOYBiNggEGTKMOYBiNAoaBBQA/mwcNHgqu4gAAAABJRU5ErkJggg==";
    private const string Similar = "iVBORw0KGgoAAAANSUhEUgAAACAAAAAMCAYAAAADFL+5AAAAQklEQVR4nGMUcFvwn4EwaPywK6GBkCIBtwUgNfUMJAAmhgEGTIPGAUwD7YB/A+2AgQJMA2bzqAOggIlhgAHTiHcAAD/ZCA3jJTzCAAAAAElFTkSuQmCC";

    internal static void Run()
    {
        string file = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N") + ".xlsx");
        try
        {
            void Add(string name, string png)
            {
                using var archive = ZipFile.Open(file, ZipArchiveMode.Update);
                using var output = archive.CreateEntry("xl/media/" + name).Open();
                output.Write(Convert.FromBase64String(png));
            }
            Add("one.png", Original);
            var records = new List<byte[]> { new byte[88] };
            void Set(byte[] bytes, int at, int value) => BitConverter.TryWriteBytes(bytes.AsSpan(at), value);
            for (int y = 0; y < 12; y++)
            foreach (var (x, width) in new[] { (0, 10), (19, 13) })
            {
                var r = new byte[120 + (3 * width + 3) / 4 * 4];
                Set(r, 0, 81); Set(r, 4, r.Length); Set(r, 24, x * 2); Set(r, 28, y * 2);
                Set(r, 40, width); Set(r, 44, 1); Set(r, 48, 80); Set(r, 52, 40);
                Set(r, 56, 120); Set(r, 60, r.Length - 120); Set(r, 68, 0xCC0020); Set(r, 72, width * 2); Set(r, 76, 2);
                Set(r, 80, 40); Set(r, 84, width); Set(r, 88, 1); Set(r, 92, 0x180001);
                for (int i = 0; i < width; i++)
                {
                    bool edge = x + i is 9 or 19;
                    r[120 + 3 * i] = edge ? (byte)207 : (byte)160;
                    r[121 + 3 * i] = edge ? (byte)162 : (byte)70;
                    r[122 + 3 * i] = edge ? (byte)135 : (byte)16;
                }
                records.Add(r);
            }
            byte[] eof = new byte[20]; Set(eof, 0, 14); Set(eof, 4, 20); records.Add(eof);
            Set(records[0], 0, 1); Set(records[0], 4, 88); Set(records[0], 52, records.Count);
            var page = records.SelectMany(r => r).ToArray(); Set(page, 48, page.Length);
            byte[] Restore(byte[] input)
            {
                using var output = new MemoryStream();
                return Logos.Rewrite(input, output, new Pictures(() => file), new Images(), default) ? output.ToArray() : input;
            }
            var restored = Restore(page);
            if (BitConverter.ToInt32(restored, 52) != 3 || BitConverter.ToInt32(restored, 88) != 114 ||
                BitConverter.ToInt32(restored, 88 + 32) != 64 || BitConverter.ToInt32(restored, 88 + 36) != 24 ||
                restored[88 + 148 + 4 * 9 + 3] != 128) throw new Exception("Original alpha or image bounds lost");
            var different = page.ToArray();
            Array.Fill(different, (byte)0, 88 + 120, 30);
            if (!ReferenceEquals(different, Restore(different))) throw new Exception("Different print image replaced");
            Add("similar.png", Similar);
            if (!ReferenceEquals(page, Restore(page))) throw new Exception("Ambiguous workbook images replaced");
            File.Delete(file);
            if (!ReferenceEquals(page, Restore(page))) throw new Exception("Missing workbook changed printing");
            Console.WriteLine("PASS Excel logo alpha, placement, mismatch, ambiguity and missing source");
        }
        finally { File.Delete(file); }
    }
}
