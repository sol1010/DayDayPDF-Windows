extern alias receiver;
using System.Buffers.Binary;
using PdfSharp.Drawing;
using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;
using IPageReplay = receiver::DaydayPDF.PrintReceiver.IPageReplay;
using PageConversion = receiver::DaydayPDF.PrintReceiver.PageConversion;
using Staging = receiver::DaydayPDF.PrintReceiver.PrintStaging;

namespace DaydayPDF.PrintReceiver;

internal static class PageConversionChecks
{
    private static byte[] Mode(byte id)
    {
        var mode = new byte[166];
        mode[0] = id;
        mode[68] = 166;
        mode[84] = 100;
        return mode;
    }

    private static byte[] Spool(string routes)
    {
        using var spool = new MemoryStream();
        using var writer = new BinaryWriter(spool);
        writer.Write(65536); writer.Write(16); writer.Write(0L);
        for (byte id = 1; id <= routes.Length; id++)
        {
            bool incompatible = routes[id - 1] == 'W';
            var page = new byte[88 + 132 + (incompatible ? 16 : 0) + 20];
            void Put(int offset, int value) => BinaryPrimitives.WriteInt32LittleEndian(page.AsSpan(offset), value);
            Put(0, 1); Put(4, 88); Put(8, id); Put(40, 0x464D4520);
            Put(48, page.Length); Put(52, incompatible ? 4 : 3); Put(56, 1); Put(72, 10); Put(76, 10);
            // An image emitted before a rejected record must not reach the next page.
            int[] dib = [81,132,0,0,7,0,1,1,0,0,8,1,80,48,128,4,0,0xCC0020,8,1,40,8,1,0x10001];
            Buffer.BlockCopy(dib, 0, page, 88, dib.Length * sizeof(int));
            Put(88 + 124, 0xFFFFFF); Put(88 + 128, id);
            if (incompatible) { Put(220, 70); Put(224, 16); Put(228, 4); Put(232, 123); }
            Put(page.Length - 20, 14); Put(page.Length - 16, 20); Put(page.Length - 4, 20);
            long start = spool.Position;
            writer.Write(12); writer.Write(page.Length); writer.Write(page);
            var mode = Mode(id);
            writer.Write(3); writer.Write(mode.Length); writer.Write(mode);
            long distance = spool.Position - start;
            writer.Write(13); writer.Write(8); writer.Write(distance);
        }
        return spool.ToArray();
    }

    private sealed class TestReplay(string path, int total, bool fail) : IPageReplay
    {
        private readonly PdfDocument output = new();
        internal readonly List<int> Fonts = [], Played = [];
        internal bool Finished, Disposed;

        private static int Consume(Stream input, int length)
        {
            byte[] page = new byte[length];
            input.ReadExactly(page);
            return page[8];
        }

        public void ReadFonts(Stream input, int length, byte[] mode, CancellationToken stop)
        {
            stop.ThrowIfCancellationRequested();
            if (Played.Count != 0) throw new Exception("Font pass after replay started");
            Fonts.Add(Consume(input, length));
        }

        public void Page(Stream input, int length, byte[] mode, CancellationToken stop)
        {
            stop.ThrowIfCancellationRequested();
            int id = Consume(input, length);
            if (id != mode[0] || !Fonts.SequenceEqual(Enumerable.Range(1, total)))
                throw new Exception("Missing page mode or incomplete job font pass");
            Played.Add(id);
            var page = output.AddPage();
            double rounding = total == 100 || total == 6 ? 0.044 : 0;
            page.MediaBox = new PdfRectangle(new XPoint(0, 0), new XPoint(200 + id + rounding, 400 + id));
            if (rounding != 0)
                page.CropBox = new PdfRectangle(new XPoint(0, 0), new XPoint(200 + id + rounding + 0.001, 400 + id));
            if (total == 6)
                page.CropBox = new PdfRectangle(new XPoint(5, 5), new XPoint(195 + id, 395 + id));
            page.Contents.AppendContent().CreateStream("0 0 8 8 re f\n"u8.ToArray());
        }

        public void Finish(CancellationToken stop)
        {
            stop.ThrowIfCancellationRequested();
            if (Finished || Played.Count == 0) throw new Exception("Unexpected replay completion");
            if (fail) throw new IOException("test-replay");
            output.Save(path);
            Finished = true;
        }

        public void Dispose() { Disposed = true; output.Dispose(); }
    }

    private enum Fault { None, Incomplete, Cancel, Truncated, Replay }

    private static void Check(string routes, Fault fault = Fault.None)
    {
        string root = Directory.CreateTempSubdirectory("anfy-pages-").FullName;
        string target = Path.Combine(root, $"print_{Guid.NewGuid():N}.pdf"), staging = Staging.New(target);
        var bytes = Spool(routes);
        if (fault == Fault.Truncated) bytes = bytes[..^1];
        using var stop = new CancellationTokenSource();
        TestReplay? replay = null;
        void Read(Action<Stream> action)
        {
            using var stream = new MemoryStream(bytes, writable: false);
            action(stream);
        }
        void Complete(int count)
        {
            if (count != routes.Length) throw new Exception("Wrong job count");
            if (fault == Fault.Incomplete) throw new IOException("test-incomplete");
            if (fault == Fault.Cancel) stop.Cancel();
        }
        IPageReplay CreateReplay(string path)
        {
            if (replay != null) throw new Exception("Multiple Windows jobs for one document");
            return replay = new(path, routes.Length, fault == Fault.Replay);
        }
        try
        {
            try
            {
                int count = PageConversion.Convert(target, staging, Read, Mode(0), (uint)routes.Length,
                    mode => new(10, 10, (routes[mode[0] - 1] == 'D' ? 100 : 200) + mode[0], 400 + mode[0], "q 1 0 0 -1 0 10 cm\n"),
                    Complete, CreateReplay, stop.Token);
                if (fault != Fault.None || count != routes.Length) throw new Exception("Incorrect conversion result");
                int[] expected = Enumerable.Range(1, count).Where(i => routes[i - 1] == 'W').ToArray();
                if (expected.Length == 0 ? replay != null :
                    replay is not { Finished: true } || !replay.Played.SequenceEqual(expected))
                    throw new Exception("Wrong pages sent to Windows");
                using var pdf = PdfReader.Open(staging, PdfDocumentOpenMode.Import);
                if (pdf.PageCount != count) throw new Exception("Missing pages after merge");
                for (int i = 0; i < count; i++)
                {
                    var page = pdf.Pages[i];
                    bool direct = routes[i] == 'D';
                    if (!direct && count == 6 && page.CropBox.X1 != 5)
                        throw new Exception("Explicit cropping changed");
                    double width = (direct ? 100 : 200) + i + 1 + (!direct && count == 6 ? 0.044 : 0);
                    if (Math.Abs(page.MediaBox.Width - width) > 0.0001 || page.MediaBox.Height != 401 + i)
                        throw new Exception($"Page {i + 1}/{count} media changed to {page.MediaBox.Width} x {page.MediaBox.Height}");
                    var resources = page.Resources.Elements.GetDictionary("/XObject");
                    if (direct && (resources?.Elements.Count != 1 ||
                        resources.Elements.GetDictionary(resources.Elements.Keys.First())?.Stream.UnfilteredValue[0] != i + 1))
                        throw new Exception("Image missing or leaked from rejected page");
                }
            }
            catch (IOException ex) when (fault == Fault.Incomplete && ex.Message == "test-incomplete") { }
            catch (IOException ex) when (fault == Fault.Replay && ex.Message == "test-replay") { }
            catch (OperationCanceledException) when (fault == Fault.Cancel && stop.IsCancellationRequested) { }
            catch (Exception ex) when (fault == Fault.Truncated && ex is EndOfStreamException or InvalidDataException) { }
            if (fault is Fault.Incomplete or Fault.Cancel or Fault.Truncated && replay != null)
                throw new Exception("Unfinished job sent to Windows");
            if (replay is { Disposed: false } || File.Exists(target) || Directory.EnumerateFiles(root).Any(f => f != staging))
                throw new Exception("Premature publish or leaked staging files");
        }
        finally
        {
            File.Delete(staging);
            File.Delete(target);
            Directory.Delete(root);
        }
    }

    public static void Run()
    {
        Check("DDD");
        Check("WWW");
        Check("DWDWD");
        Check("WDDW");
        Check("DWDWDD");
        Check(new string('D', 89) + "W" + new string('D', 10));
        foreach (var fault in new[] { Fault.Incomplete, Fault.Cancel, Fault.Truncated, Fault.Replay })
            Check("DWD", fault);
        Console.WriteLine("PASS per-page conversion, replay order, late paper mode, fonts, cancellation and failure cleanup");
    }
}
