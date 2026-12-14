extern alias receiver;
using System.Buffers.Binary;
using PdfSharp.Drawing;
using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;
using Staging = receiver::DaydayPDF.PrintReceiver.PrintStaging;
using ReplaySheet = receiver::DaydayPDF.PrintReceiver.ReplaySheet;
using Retry = receiver::DaydayPDF.PrintReceiver.FastPrinter.Retry;
using Fast = receiver::DaydayPDF.PrintReceiver.FastPrinter;

namespace DaydayPDF.PrintReceiver;

internal static class ConversionChecks
{
    internal static async Task CheckEditorDelivery()
    {
        string pipeName = "DaydayPDF-test-" + Guid.NewGuid().ToString("N");
        string file = Path.Combine(receiver::DaydayPDF.Printing.PrintInbox.Root,
            $"print_20260101_120000_{Guid.NewGuid():N}.pdf");
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        var programTimeout = TimeSpan.FromSeconds(2);
        void Send(Action<string> launch) =>
            receiver::DaydayPDF.PrintReceiver.Program.DeliverToEditor(file, pipeName, launch, programTimeout, stop.Token);

        Send(path => receiver::DaydayPDF.Printing.PrintInbox.ConfirmOpen(path));
        foreach (bool confirm in new[] { false, true })
        {
            using var server = new System.IO.Pipes.NamedPipeServerStream(pipeName, System.IO.Pipes.PipeDirection.InOut, 1,
                System.IO.Pipes.PipeTransmissionMode.Byte, System.IO.Pipes.PipeOptions.Asynchronous | System.IO.Pipes.PipeOptions.CurrentUserOnly);
            var listening = server.WaitForConnectionAsync(stop.Token);
            var delivery = Task.Run(() => Send(_ => throw new Exception("Existing editor was launched twice")));
            await listening;
            using var reader = new StreamReader(server, leaveOpen: true);
            using var request = System.Text.Json.JsonDocument.Parse((await reader.ReadLineAsync(stop.Token))!);
            if (request.RootElement.GetProperty("Files")[0].GetString() != file) throw new Exception("Wrong document");
            server.Disconnect();
            if (confirm) receiver::DaydayPDF.Printing.PrintInbox.ConfirmOpen(file);
            else receiver::DaydayPDF.Printing.PrintInbox.ConfirmOpen(Path.Combine(Path.GetDirectoryName(file)!,
                $"other_20260101_120000_{Guid.NewGuid():N}.pdf"));
            try { await delivery; if (!confirm) throw new Exception("Unconfirmed document was acknowledged"); }
            catch (IOException) when (!confirm) { }
        }
        Console.WriteLine("Confirmed cold start, existing tab and missing document acknowledgement.");
    }

    internal static void ConvertSpoolFile(string spool, string modeFile, string output, uint expected = 1)
    {
        using var source = File.OpenRead(spool);
        var mode = File.ReadAllBytes(modeFile);
        var pdf = new FileStream(output, FileMode.CreateNew);
        try
        {
            using (pdf)
            {
                int pages = receiver::DaydayPDF.PrintReceiver.FastPrinter.ConvertSpool(source, pdf, mode,
                    settings => receiver::DaydayPDF.PrintReceiver.Paper.From(settings, receiver::DaydayPDF.PrintReceiver.FastPrinter.DeviceCaps(settings)), expected, default);
                if (pages != expected) throw new IOException($"Expected {expected} pages, converted {pages}");
            }
            Console.WriteLine("Converted with the fast vector renderer");
        }
        catch (InvalidDataException)
        {
            File.Delete(output);
            Replay(spool, modeFile, output);
            Console.WriteLine("Converted with Windows EMF replay");
        }
    }

    internal static void Replay(string spool, string modeFile, string output, receiver::DaydayPDF.PrintReceiver.WorkbookPictures? workbook = null)
    {
        if (File.Exists(output)) throw new IOException("Output already exists");
        var mode = File.ReadAllBytes(modeFile);
        using var replay = new receiver::DaydayPDF.PrintReceiver.WindowsPdfReplay(output, "DaydayPDF replay", workbook);
        using var input = File.OpenRead(spool);
        receiver::DaydayPDF.PrintReceiver.FastPrinter.ReadPages(input, mode, 0, replay.ReadFonts, default, ignoreModeChanges: true);
        input.Position = 0;
        receiver::DaydayPDF.PrintReceiver.FastPrinter.ReadPages(input, mode, 0, replay.Page, default, true);
        replay.Finish(default);
    }

    private static void MixedVectorChecks()
    {
        static byte[] Escape(string part)
        {
            byte[] bytes = System.Text.Encoding.ASCII.GetBytes(part);
            var record = new byte[(18 + bytes.Length + 3) & ~3];
            BitConverter.GetBytes(106).CopyTo(record, 0);
            BitConverter.GetBytes(record.Length).CopyTo(record, 4);
            BitConverter.GetBytes(19).CopyTo(record, 8);
            BitConverter.GetBytes(bytes.Length + 2).CopyTo(record, 12);
            BitConverter.GetBytes((ushort)bytes.Length).CopyTo(record, 16);
            bytes.CopyTo(record, 18);
            return record;
        }
        static byte[] Page(params byte[][] items)
        {
            var header = new byte[88]; BitConverter.GetBytes(1).CopyTo(header, 0);
            BitConverter.GetBytes(88).CopyTo(header, 4); " EMF"u8.CopyTo(header.AsSpan(40));
            BitConverter.GetBytes((ushort)1).CopyTo(header, 56);
            byte[] eof = [14, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 0, 0, 0];
            var source = items.Prepend(header).Append(eof).SelectMany(x => x).ToArray();
            BitConverter.GetBytes(source.Length).CopyTo(source, 48);
            BitConverter.GetBytes(items.Length + 2).CopyTo(source, 52);
            return source;
        }
        static byte[] Prepare(byte[] page)
        {
            using var output = new MemoryStream();
            return receiver::DaydayPDF.PrintReceiver.MixedEmfPage.Rewrite(page, output, default) ? output.ToArray() : page;
        }
        byte[] marker = [25, 0, 0, 0, 12, 0, 0, 0, 255, 255, 255, 0];
        byte[] ordinary = Page(marker);
        if (!ReferenceEquals(ordinary, Prepare(ordinary))) throw new Exception("Ordinary EMF was rewritten");
        foreach (byte type in new byte[] { 8, 91 })
        {
            var empty = new byte[32]; empty[0] = type; empty[4] = 32;
            byte[] actual = Page(empty, marker, empty, marker, empty), expected = Page(marker, marker);
            if (!Prepare(actual).AsSpan().SequenceEqual(expected)) throw new Exception("Empty polygon changed adjacent records or object handles");
            var occupied = new byte[type == 91 ? 48 : 60]; occupied[0] = type; occupied[4] = (byte)occupied.Length;
            occupied[24] = 1; occupied[28] = 3; occupied[32] = 3;
            var polygon = Page(occupied);
            if (!ReferenceEquals(polygon, Prepare(polygon))) throw new Exception("Nonempty polygon removed");
        }
        var dib = new byte[132];
        void Field(int offset, int value) => BinaryPrimitives.WriteInt32LittleEndian(dib.AsSpan(offset), value);
        Field(0, 81); Field(4, dib.Length); Field(24, 1); Field(28, 1); Field(40, 8); Field(44, 1);
        Field(48, 80); Field(52, 48); Field(56, 128); Field(60, 4); Field(68, 0xCC0020);
        Field(72, 8); Field(76, 1); Field(80, 40); Field(84, 8); Field(88, 1); Field(92, 0x10001);
        Field(124, 0xFFFFFF); dib[128] = 0xAA;
        var unmasked = Page(dib);
        BinaryPrimitives.WriteInt32LittleEndian(unmasked.AsSpan(72), 10);
        BinaryPrimitives.WriteInt32LittleEndian(unmasked.AsSpan(76), 10);
        using var bitmapPdf = new MemoryStream();
        var pdf = new receiver::DaydayPDF.PrintReceiver.VectorPdf(bitmapPdf);
        pdf.Start();
        new receiver::DaydayPDF.PrintReceiver.EmfPage(pdf, new(10, 10, 10, 10, "q 1 0 0 -1 0 10 cm\n"))
            .Render(new MemoryStream(unmasked), unmasked.Length, default);
        pdf.Finish();
        bitmapPdf.Position = 0;
        using var document = PdfReader.Open(bitmapPdf, PdfDocumentOpenMode.Import);
        if (document.PageCount != 1 || document.Pages[0].Resources.Elements.GetDictionary("/XObject")?.Elements.Count != 1)
            throw new Exception("Unclipped monochrome bitmap missing from output");

        var move = new byte[16]; move[0] = 27; move[4] = 16; move[8] = 1; move[12] = 1;
        var lines = new byte[44]; lines[0] = 89; lines[4] = 44; lines[24] = 4;
        short[] corners = [7, 1, 7, 7, 1, 7, 1, 1];
        Buffer.BlockCopy(corners, 0, lines, 28, 16);
        var stroke = new byte[24]; stroke[0] = 64; stroke[4] = 24;
        var border = Page([59,0,0,0,8,0,0,0], move, lines, [61,0,0,0,8,0,0,0], [60,0,0,0,8,0,0,0], stroke);
        try
        {
            new receiver::DaydayPDF.PrintReceiver.EmfPage(pdf, new(0, 0, 10, 10, "q\n"))
                .Render(new MemoryStream(border), border.Length, default);
            throw new Exception("Visible border accepted as an empty fast page");
        }
        catch (InvalidDataException) { }
        if (!ReferenceEquals(border, Prepare(border))) throw new Exception("Native border replay changed");

        static byte[] Driver(int code, byte[] data)
        {
            var r = new byte[(16 + data.Length + 3) & ~3];
            BitConverter.GetBytes(106).CopyTo(r, 0);
            BitConverter.GetBytes(r.Length).CopyTo(r, 4);
            BitConverter.GetBytes(code).CopyTo(r, 8);
            BitConverter.GetBytes(data.Length).CopyTo(r, 12);
            data.CopyTo(r, 16);
            return r;
        }
        var saveClip = Driver(4097, [0, 0, 0, 0]);
        var restoreClip = Driver(4097, [1, 0, 0, 0]);
        var clipImage = new[] { saveClip, Driver(4096, []), new byte[] {59,0,0,0,8,0,0,0}, move, lines,
            new byte[] {61,0,0,0,8,0,0,0}, new byte[] {60,0,0,0,8,0,0,0}, stroke,
            Driver(4098, Convert.FromHexString("000001010500000000000000000001000000000000000000000000000000")),
            Driver(4097, [2,0,1,0]), dib, restoreClip };
        var clipped = Prepare(Page(clipImage.Append(marker).ToArray()));
        var expectedClip = Page([33,0,0,0,8,0,0,0], clipImage[2], move, lines, clipImage[5], clipImage[6],
            [67,0,0,0,12,0,0,0,1,0,0,0], dib, [34,0,0,0,12,0,0,0,255,255,255,255], marker);
        if (!clipped.AsSpan().SequenceEqual(expectedClip)) throw new Exception("Bitmap clip geometry or restoration changed");
        var alternate = clipImage.ToArray();
        alternate[9] = Driver(4097, [2,0,0,0]);
        if (!Prepare(Page(alternate.Append(marker).ToArray())).AsSpan().SequenceEqual(expectedClip))
            throw new Exception("Alternate image clip changed its geometry");
        var nestedClip = Page([.. clipImage[..^1], .. clipImage, dib, restoreClip, marker]);
        var nativeClip = new[] { new byte[] {33,0,0,0,8,0,0,0}, clipImage[2], move, lines, clipImage[5], clipImage[6],
            new byte[] {67,0,0,0,12,0,0,0,1,0,0,0}, dib };
        byte[] restoreDc = [34,0,0,0,12,0,0,0,255,255,255,255];
        if (!Prepare(nestedClip).AsSpan().SequenceEqual(Page([.. nativeClip, .. nativeClip, restoreDc, dib, restoreDc, marker])))
            throw new Exception("Nested image clipping discarded a bitmap or its enclosing clip");

        static byte[] Direct(params byte[][] records)
        {
            var page = Page(records);
            BitConverter.GetBytes(10).CopyTo(page, 72);
            BitConverter.GetBytes(10).CopyTo(page, 76);
            using var target = new MemoryStream();
            var result = new receiver::DaydayPDF.PrintReceiver.VectorPdf(target);
            result.Start();
            new receiver::DaydayPDF.PrintReceiver.EmfPage(result, new(10, 10, 10, 10, "q 1 0 0 -1 0 10 cm\n"))
                .Render(new MemoryStream(page), page.Length, default);
            result.Finish();
            return target.ToArray();
        }
        byte[][] Clip(short left, short right)
        {
            var path = clipImage[..^2];
            path[3] = move.ToArray();
            BitConverter.GetBytes((int)left).CopyTo(path[3], 8);
            path[4] = lines.ToArray();
            short[] points = [right, 1, right, 7, left, 7, left, 1];
            Buffer.BlockCopy(points, 0, path[4], 28, 16);
            return path;
        }
        var row = new byte[144];
        int[] values = [81,144,0,0,7,0,1,3,0,0,8,1,80,40,120,24,0,0xCC0020,8,1,40,8,1,0x180001];
        Buffer.BlockCopy(values, 0, row, 0, values.Length * sizeof(int));
        for (int i = 120; i < row.Length; i++) row[i] = (byte)i;
        foreach (var image in new[] { dib, row })
        {
            var actual = Direct([.. Clip(1, 7), .. Clip(4, 9), image, restoreClip, restoreClip]);
            if (!actual.AsSpan().SequenceEqual(Direct([.. Clip(4, 7), image, restoreClip])))
                throw new Exception("Nested clip differs from intersection");
            var restored = Direct([.. Clip(1, 7), .. Clip(8, 9), image, restoreClip, image, restoreClip]);
            if (!restored.AsSpan().SequenceEqual(Direct([.. Clip(1, 7), image, restoreClip])))
                throw new Exception("Disjoint image visible or enclosing clip lost");
        }
        foreach (byte[][] broken in new byte[][][] {
            [restoreClip], [.. Clip(1, 7), dib], [saveClip, dib, restoreClip],
            [.. Clip(1, 7), .. Clip(4, 9), row, restoreClip], [clipImage[9]],
            [.. Enumerable.Range(0, 33).SelectMany(_ => Clip(1, 7)), dib, .. Enumerable.Repeat(restoreClip, 33)]
        })
        {
            try { Direct(broken); throw new Exception("Malformed or excessive bitmap clip accepted"); }
            catch (InvalidDataException) { }
        }
        Console.WriteLine("PASS nested bitmap intersection, empty clips, restore and malformed input");
        try { Prepare(Page([.. clipImage[..^1], .. clipImage])); throw new Exception("Unclosed outer clip accepted"); }
        catch (InvalidDataException) { }
        try { Prepare(Page(clipImage[..^1])); throw new Exception("Missing clip restore accepted"); }
        catch (InvalidDataException) { }

        var alpha = new byte[164];
        int[] alphaHeader = [114,164,0,0,2,2,0,0,2,2,0x01ff0000,0,0,0x3f800000,0,0,0x3f800000,0,0,0,0,
            108,40,148,16,2,2,40,2,-2,0x200001,0,16];
        Buffer.BlockCopy(alphaHeader, 0, alpha, 0, alphaHeader.Length * sizeof(int));
        for (int i = 148; i < alpha.Length; i += 4) { alpha[i + 2] = 128; alpha[i + 3] = 128; }
        if (!Prepare(Page([.. clipImage[..^2], alpha, restoreClip])).AsSpan()
            .SequenceEqual(Page([.. nativeClip[..^1], alpha, restoreDc])))
            throw new Exception("Clipped alpha bitmap changed");
        const string rect = "NP 0 0 m 20 0 l 20 20 l 0 20 l CP ";
        var pixels = new byte[64 * 64 * 3];
        pixels[0] = 255;
        var pattern = rect + "eoclip\r\n/readimage {currentfile exch string readhexstring pop} def\r\n12288 readimage\r\n" +
            Convert.ToHexString(pixels) + "\r\n/datasrc exch def\r\n/languagelevel where {pop languagelevel} {1} ifelse 1 eq\r\n" +
            "{0 0 0 SC}\r\n{/pd 20 dict def\r\npd /PaintType 1 put\r\npd /PatternType 1 put\r\npd /TilingType 1 put\r\n" +
            "pd /BBox [0 0 64 64] put\r\npd /XStep 64 put\r\npd /YStep 64 put\r\n" +
            "pd /PaintProc {begin 64 64 8 [1 0 0 1 0 0] datasrc false 3 colorimage end} put\r\n" +
            "pd [0.75 0 0 0.5 0 0] makepattern\r\nsetpattern\r\n} ifelse\r\n" + rect + "eofill\r\n";
        var patternPage = Prepare(Page(Escape("GpPBeg1\r\n" + pattern + "GSE\r\n")));
        int bitmapOffset = 0;
        while (bitmapOffset < patternPage.Length && BitConverter.ToInt32(patternPage, bitmapOffset) != 81)
            bitmapOffset += BitConverter.ToInt32(patternPage, bitmapOffset + 4);
        var bitmap = patternPage.AsSpan(bitmapOffset);
        if (bitmap.Length < 129 || BitConverter.ToInt32(bitmap[72..]) != 6144 || BitConverter.ToInt32(bitmap[76..]) != 4096 ||
            BitConverter.ToInt32(bitmap[120..]) != 0xFF0000 || bitmap[128] != 0x7F || bitmap[136] != 0x7F)
            throw new Exception("Pattern matrix, palette, or repetition changed");
        try { Prepare(Page(Escape("GpPBeg1\r\n" + pattern.Replace("datasrc false", "datasrc true") + "GSE\r\n"))); throw new Exception("Unknown pattern accepted"); }
        catch (InvalidDataException) { }

        string mask = "1 0 0 setrgbcolor NP 0 0 m 0 4 l 4 4 l 4 0 l CP eoclip /ds <8040> def " +
            "0 0 translate 0 2 2 { 0 2 2 { 1 index gsave translate 2 2 scale 2 2 true [2 0 0 -2 0 2] ds  imagemask grestore } for pop } for";
        byte[] Stencil(string body) => Prepare(Page(Escape("GpPBeg1\r\n" + body + "\r\nGSE\r\n")));
        foreach (bool positive in new[] { true, false })
        {
            byte[] rendered = Stencil(positive ? mask : mask.Replace("true", "false"));
            var paintedCorners = new List<(int, int)>();
            int fills = 0, brush = -1;
            for (int at = 0; at < rendered.Length; at += BitConverter.ToInt32(rendered, at + 4))
            {
                int type = BitConverter.ToInt32(rendered, at);
                if (type == 27) paintedCorners.Add((BitConverter.ToInt32(rendered, at + 8), BitConverter.ToInt32(rendered, at + 12)));
                if (type == 39) brush = BitConverter.ToInt32(rendered, at + 16);
                if (type == 62) fills++;
            }
            (int, int)[] first = positive ? [(0, 16), (16, 0)] : [(16, 16), (0, 0)];
            if (brush != 255 || fills != 4 || paintedCorners.Count != 8 || !paintedCorners.Take(2).SequenceEqual(first) ||
                paintedCorners[6] != (first[0].Item1 + 32, first[0].Item2 + 32))
                throw new Exception("Stencil color, orientation, polarity or tiling changed");
        }
        foreach (var bad in new[] { mask.Replace("8040", "80"), mask.Replace("2 2 scale", "3 2 scale"), mask + " unknown" })
        {
            try { Stencil(bad); throw new Exception("Invalid stencil accepted"); }
            catch (InvalidDataException) { }
        }

        byte[] drawing = Prepare(Page(Escape("GpPBeg1\r\n0 0 0 SC 5 setlinewidth 8 setmiterlimit NP 0 0 m 10 "),
            Escape("10 l stroke 20 20 m 30 30 l stroke\r\nGSE\r\n")));
        var dashed = Prepare(Page(marker, Escape("GpPBeg1\r\n[8 4] 0 setdash NP 0 0 m 30 0 l stroke\r\nGSE\r\n")));
        int penAt = 0;
        while (penAt < dashed.Length && BitConverter.ToInt32(dashed, penAt) != 95) penAt += BitConverter.ToInt32(dashed, penAt + 4);
        if (penAt == dashed.Length || BitConverter.ToInt32(dashed, penAt + 48) != 2 ||
            BitConverter.ToInt32(dashed, penAt + 52) != 128 || BitConverter.ToInt32(dashed, penAt + 56) != 64)
            throw new Exception("Lost geometric dash lengths");
        var phased = Prepare(Page(marker, Escape("GpPBeg1\r\n[8 4] 2 setdash NP 0 0 m 30 0 l stroke\r\nGSE\r\n")));
        bool filled = false;
        for (int at = 0; at < phased.Length; at += BitConverter.ToInt32(phased, at + 4)) filled |= BitConverter.ToInt32(phased, at) == 62;
        if (!filled) throw new Exception("Phased dash produced no outlines");
        List<int> types = [];
        for (int at = 0; at < drawing.Length; at += BitConverter.ToInt32(drawing, at + 4))
        {
            int type = BitConverter.ToInt32(drawing, at);
            types.Add(type);
            if (type == 58 && BitConverter.ToInt32(drawing, at + 8) != 8) throw new Exception("Incorrect wire miter limit");
        }
        if (types.Contains(75) || types.Count(t => t == 59) != 2 || types.Count(t => t == 64) != 2 || types.Contains(106) || types.Count != BitConverter.ToInt32(drawing, 52) ||
            drawing.Length != BitConverter.ToInt32(drawing, 48)) throw new Exception("Vector playback stream incomplete");
        foreach (var invalid in new[] { "GpPBeg1\r\nNP 0 0 m", "GpPBeg1\r\nunknown\r\nGSE\r\n" })
        {
            try { Prepare(Page(Escape(invalid))); throw new Exception("Unsupported drawing accepted"); }
            catch (InvalidDataException) { }
        }
    }

    private static void StagingChecks()
    {
        string root = Directory.CreateTempSubdirectory("anfy-print-test-").FullName;
        string target = Path.Combine(root, "print_" + Guid.NewGuid().ToString("N") + ".pdf");
        string old = target + ".partial.pdf", first = Staging.New(target), next = Staging.New(target);
        try
        {
            using (File.Create(old))
            using (var held = File.Create(first))
            {
                Staging.ClearPrevious(target);
                if (!File.Exists(old) || !File.Exists(first) || first == next) throw new Exception("Staging collision");
                try
                {
                    try { throw new InvalidDataException("original"); }
                    finally { Staging.Delete(first); }
                }
                catch (InvalidDataException ex) when (ex.Message == "original") { }
                File.WriteAllText(next, "complete");
                using var busy = File.Open(next, FileMode.Open, FileAccess.Read, FileShare.None);
                var release = Task.Run(async () => { await Task.Delay(180); busy.Dispose(); });
                Staging.Publish(next, target, default);
                release.GetAwaiter().GetResult();
            }
            Staging.ClearPrevious(target);
            if (File.Exists(old) || File.Exists(first) || File.Exists(next) || File.ReadAllText(target) != "complete")
                throw new Exception("Failed to publish a single result or clear stale attempts");
            foreach (var (pdf, complete) in new[] { ("%PDF-1.7\n%%EOF\r\n", true), ("%PDF-1.7\n%%EOF\n12 0 obj", false) })
            {
                using var stream = new MemoryStream(System.Text.Encoding.ASCII.GetBytes(pdf));
                if (receiver::DaydayPDF.PrintReceiver.WindowsPdfReplay.CompletePdf(stream) != complete)
                    throw new Exception("Partial PDF accepted or valid PDF rejected");
            }
        }
        finally
        {
            foreach (string file in new[] { old, first, next, target }) File.Delete(file);
            Directory.Delete(root);
        }
    }

    private static void ConversionRetryChecks()
    {
        var steps = new List<string>();
        int Direct(bool defer)
        {
            steps.Add(defer ? "defer" : "direct");
            throw new InvalidDataException();
        }
        int Replay() { steps.Add("replay"); return 2; }
        try { Fast.ConvertWithRetry(true, Direct, Replay); throw new Exception("Live read did not wait for completion"); }
        catch (InvalidDataException) { }
        if (!steps.SequenceEqual(["defer"])) throw new Exception("Partial input replayed");
        steps.Clear();
        if (Fast.ConvertWithRetry(false, defer => defer ? 39 : Direct(false), Replay) != 39 ||
            !steps.SequenceEqual(["direct"])) throw new Exception("Valid final input replayed");
        steps.Clear();
        if (Fast.ConvertWithRetry(false, Direct, Replay) != 2 || !steps.SequenceEqual(["direct", "defer", "replay"]))
            throw new Exception("Unsupported final input did not use a bounded fallback");
        steps.Clear();
        try { Fast.ConvertWithRetry(false, _ => throw new OperationCanceledException(), Replay); throw new Exception("Ignored cancellation"); }
        catch (OperationCanceledException) { }
        if (steps.Count != 0) throw new Exception("Cancelled job replayed");
        Console.WriteLine("PASS live, completed and cancelled conversion routing");
    }

    internal static void Run()
    {
        ConversionRetryChecks();
        CadPlotChecks.Run();
        MixedVectorChecks();
        StagingChecks();
        WorkbookLogoChecks.Run();
        foreach (var (status, allowed) in new (uint, bool)[] { (0x2018, true), (0x80, true), (0x1080, true), (0x1000, false), (0x1008, false), (0x1004, false) })
            if (receiver::DaydayPDF.PrintReceiver.FastPrinter.CanReceive(status) != allowed)
                throw new Exception($"Unexpected virtual queue state {status:X}");
        byte[] mode = new byte[220];
        BinaryPrimitives.WriteInt32LittleEndian(mode.AsSpan(72), 15);
        BinaryPrimitives.WriteInt16LittleEndian(mode.AsSpan(76), 1);
        BinaryPrimitives.WriteInt16LittleEndian(mode.AsSpan(78), 256);
        BinaryPrimitives.WriteInt16LittleEndian(mode.AsSpan(80), 3210);
        BinaryPrimitives.WriteInt16LittleEndian(mode.AsSpan(82), 2160);
        int[] caps = [2400, 3200, 300, 300, 2550, 3300, 75, 50];
        BinaryPrimitives.WriteInt16LittleEndian(mode.AsSpan(84), 100);
        var deviceMode = (byte[])mode.Clone();
        BinaryPrimitives.WriteInt32LittleEndian(deviceMode.AsSpan(72), 0);
        var paper = receiver::DaydayPDF.PrintReceiver.Paper.From(deviceMode, caps);
        string top = receiver::DaydayPDF.PrintReceiver.VectorPdf.Num(paper.Height - 12);
        if (paper.Matrix != $"q 0.24 0 0 -0.24 18 {top} cm\n")
            throw new Exception("Printable origin or physical scale changed");
        var a4 = (byte[])mode.Clone();
        BinaryPrimitives.WriteInt16LittleEndian(a4.AsSpan(78), 9);
        BinaryPrimitives.WriteInt16LittleEndian(a4.AsSpan(76), 2);
        var edge = receiver::DaydayPDF.PrintReceiver.Paper.From(a4, [7016, 4958, 600, 600, 7017, 4958, 1, 0]);
        var cm = edge.Matrix.Split(' ');
        double M(int i) => double.Parse(cm[i], System.Globalization.CultureInfo.InvariantCulture);
        if (M(5) <= 0 || Math.Abs(M(5) + 7016 * M(1) - edge.Width) > .00001 ||
            Math.Abs(M(6) + 4958 * M(4)) > .00001) throw new Exception("A4 printable edge crosses the page");
        var mapping = ReplaySheet.Map(mode, caps, caps) ?? throw new Exception("Custom media not corrected");
        string path = Path.Combine(Path.GetTempPath(), $"Dayday-print-test-{Guid.NewGuid():N}.pdf");
        try
        {
            using (var file = new PdfDocument())
            {
                for (int i = 0; i < 2; i++)
                {
                    var page = file.AddPage();
                    page.MediaBox = new PdfRectangle(new XPoint(0,0), new XPoint(612,792));
                    page.Contents.AppendContent().CreateStream("10 10 100 100 re f\n"u8.ToArray());
                }
                file.Save(path);
            }
            try { ReplaySheet.Restore(path, [null], default); throw new Exception("Missing page count validation"); }
            catch (InvalidDataException) { }
            ReplaySheet.Restore(path, [null, mapping], default);
            using var result = PdfReader.Open(path, PdfDocumentOpenMode.Import);
            if (result.PageCount != 2 || result.Pages[0].MediaBox.Width != 612 ||
                Math.Abs(result.Pages[1].MediaBox.Width * 25.4 / 72 - 216) > .01 ||
                Math.Abs(result.Pages[1].MediaBox.Height * 25.4 / 72 - 321) > .01)
                throw new Exception("Vector media round-trip failed");
        }
        finally { File.Delete(path); }
        var retry = Retry.After(null, 200, 3, 0);
        if (!retry.Wait(200, 3, 1) || retry.Wait(201, 3, 1)) throw new Exception("Growing job blocked");
        retry = Retry.After(retry, 200, 3, retry.Next);
        retry = Retry.After(retry, 200, 3, retry.Next);
        if (!retry.Notified || retry.Wait(200, 3, retry.Next)) throw new Exception("Retained job blocked permanently");
        Console.WriteLine("PASS vector custom media, mixed pages and retained job retries");
    }
}
