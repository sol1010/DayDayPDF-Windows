using System.Buffers.Binary;
using System.Text;
using PdfSharp.Pdf.IO;

namespace DaydayPDF.PrintReceiver;

internal static class BitmapConversionChecks
{
    private static void Put(byte[] record, int offset, int value) =>
        BinaryPrimitives.WriteInt32LittleEndian(record.AsSpan(offset), value);

    private static byte[] Dib(int bits, bool topDown)
    {
        int channels = bits / 8, stride = (3 * channels + 3) & ~3;
        var r = new byte[120 + stride * 5];
        int[] header = [81, r.Length, 1, 2, 6, 5, 1, 2, 1, 1, 2, 2, 80, 40, 120, stride * 5, 0, 0xCC0020,
                        6, 4, 40, 3, topDown ? -5 : 5, (bits << 16) | 1];
        Buffer.BlockCopy(header, 0, r, 0, header.Length * sizeof(int));
        r.AsSpan(120).Fill(235);
        for (int y = 0; y < 5; y++)
        for (int x = 0; x < 3; x++)
        {
            int at = 120 + stride * (topDown ? y : 4 - y) + x * channels;
            r[at] = (byte)(100 + 10 * y + x); r[at + 1] = (byte)x; r[at + 2] = (byte)y;
        }
        return r;
    }

    internal static void Run(Func<byte[][], byte[]> direct, Func<short, short, byte[][]> clip, byte[] restore)
    {
        static void Check(byte[] bytes, string geometry)
        {
            using var pdf = PdfReader.Open(new MemoryStream(bytes), PdfDocumentOpenMode.Import);
            var page = pdf.Pages[0];
            var resources = page.Resources.Elements.GetDictionary("/XObject")!;
            var image = resources.Elements.GetDictionary(resources.Elements.Keys.Single())!;
            byte[] expected = [2, 1, 121, 2, 2, 122, 3, 1, 131, 3, 2, 132];
            if (image.Elements.GetInteger("/Width") != 2 || image.Elements.GetInteger("/Height") != 2 ||
                image.Elements.ContainsKey("/SMask") || !image.Stream.UnfilteredValue.AsSpan().SequenceEqual(expected))
                throw new Exception("BI_RGB crop, orientation, padding or channels changed");
            var data = page.Elements.GetDictionary("/Contents")!.Stream.UnfilteredValue;
            if (!Encoding.ASCII.GetString(data).Contains(geometry, StringComparison.Ordinal))
                throw new Exception("Bitmap clip or placement changed");
        }

        foreach (int depth in new[] { 24, 32 })
        foreach (bool topDown in new[] { false, true })
        {
            var image = Dib(depth, topDown);
            Check(direct([.. clip(1, 6), .. clip(2, 7), image, restore, restore]),
                  "q 2 1 4 6 re W n\nq 6 0 0 -4 1 6 cm");
            Put(image, 72, 1); Put(image, 76, 1);
            Check(direct([image]), "q 0 0 10 10 re W n\nq 1 0 0 -1 1 3 cm");
        }

        foreach (var (offset, value) in new[] {
            (32, -1), (32, int.MaxValue), (36, 4), (40, int.MaxValue), (44, 0),
            (48, 96), (52, 36), (56, 100), (60, 59), (64, 1), (68, 0x660046),
            (72, -6), (76, int.MaxValue), (80, 108), (84, int.MaxValue), (88, int.MinValue),
            (92, 0x100001), (96, 3), (112, 1)
        })
        {
            var bad = Dib(24, false);
            Put(bad, offset, value);
            try { direct([bad]); throw new Exception($"Unsafe or unsupported DIB accepted at offset {offset}"); }
            catch (InvalidDataException) { }
        }
        Console.WriteLine("PASS cropped and scaled 24/32-bit DIBs, row order, clipping, padding and invalid data");
    }
}
