using System.Buffers.Binary;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using PdfSharp.Pdf;

namespace DaydayPDF.PrintReceiver;

internal sealed class ReplayImages
{
    private sealed record Source(int Width, int Height, int Depth, byte[] Info, byte[] Bits);
    private readonly List<Source> sources = [];
    private readonly HashSet<string> hashes = [];
    private int stored;
    private readonly HashSet<WorkbookLogo> logos = [];
    internal bool HasImages => sources.Count != 0 || logos.Count != 0;
    internal void Remember(WorkbookLogo logo) => logos.Add(logo);

    private void RestoreLogo(PdfDictionary image)
    {
        var e = image.Elements;
        if (logos.Count == 0 || e["/ColorSpace"] is not PdfName { Value: "/DeviceRGB" } ||
            e["/Filter"] is not PdfName { Value: "/FlateDecode" } || e.GetInteger("/BitsPerComponent") != 8 ||
            e.ContainsKey("/Decode") || e.ContainsKey("/DecodeParms") || e.ContainsKey("/Mask") ||
            e.GetDictionary("/SMask") is not { } mask || mask.Elements.ContainsKey("/Matte") ||
            mask.Elements["/ColorSpace"] is not PdfName { Value: "/DeviceGray" } || mask.Elements.GetInteger("/BitsPerComponent") != 8 ||
            mask.Elements["/Filter"] is not PdfName { Value: "/FlateDecode" } || mask.Elements.ContainsKey("/Decode") ||
            mask.Elements.ContainsKey("/DecodeParms")) return;
        int w = e.GetInteger("/Width"), h = e.GetInteger("/Height");
        if (w != mask.Elements.GetInteger("/Width") || h != mask.Elements.GetInteger("/Height")) return;
        var candidates = logos.Where(p => p.Width == w && p.Height == h).ToArray();
        if (candidates.Length == 0) return;
        byte[] alpha = mask.Stream.UnfilteredValue, rgb = image.Stream.UnfilteredValue;
        if (alpha.Length != w * h || rgb.Length != 3 * alpha.Length) return;
        bool Same(WorkbookLogo logo)
        {
            byte[] rgba = logo.Rgba;
            for (int i = 0; i < alpha.Length; i++)
            {
                int a = alpha[i];
                if (rgba[4 * i + 3] != a) return false;
                for (int c = 0; c < 3; c++)
                    if (rgb[3 * i + c] != (rgba[4 * i + c] * a + 127) / 255) return false;
            }
            return true;
        }
        var matches = candidates.Where(Same).Take(2).ToArray();
        if (matches.Length != 1) return;
        for (int i = 0; i < alpha.Length; i++) matches[0].Rgba.AsSpan(4 * i, 3).CopyTo(rgb.AsSpan(3 * i));
        using var data = new MemoryStream();
        using (var zip = new ZLibStream(data, CompressionLevel.Fastest, true)) zip.Write(rgb);
        image.Stream.Value = data.ToArray();
        e.SetBoolean("/Interpolate", true);
        mask.Elements.SetBoolean("/Interpolate", true);
    }

    internal int Count => sources.Count;

    private static int I(ReadOnlySpan<byte> data, int offset) => BinaryPrimitives.ReadInt32LittleEndian(data[offset..]);

    internal void Collect(ReadOnlySpan<byte> page)
    {
        for (int at = 0; at <= page.Length - 8;)
        {
            int size = I(page, at + 4);
            if (size < 8 || size > page.Length - at) return;
            if (I(page, at) == 81) CollectDib(page.Slice(at, size));
            at += size;
        }
    }

    private void CollectDib(ReadOnlySpan<byte> record)
    {
        if (record.Length < 120 || I(record, 32) != 0 || I(record, 36) != 0 ||
            I(record, 64) != 0 || I(record, 68) != 0xCC0020) return;
        int infoAt = I(record, 48), infoLength = I(record, 52), bitsAt = I(record, 56), bitsLength = I(record, 60);
        if (infoAt < 80 || infoLength is < 40 or > 1064 || infoAt > record.Length - infoLength ||
            bitsAt < infoAt + infoLength || bitsLength <= 0 || bitsLength > record.Length - bitsAt) return;
        var info = record.Slice(infoAt, infoLength);
        int w = I(info, 4), h = I(record, 44), depth = BinaryPrimitives.ReadUInt16LittleEndian(info[14..]);
        if (I(info, 0) != 40 || w <= 1 || h <= 1 || (long)w * h > 4_194_304 || I(record, 40) != w ||
            (I(info, 8) != h && I(info, 8) != -h) || BinaryPrimitives.ReadUInt16LittleEndian(info[12..]) != 1 ||
            I(info, 16) != 0 || depth is not (8 or 24 or 32) || (depth == 8 && infoLength < 40 + 256 * 4)) return;
        int stride = ((w * depth + 31) / 32) * 4;
        if ((long)stride * h > bitsLength) return;
        var bits = record.Slice(bitsAt, stride * h);
        if (sources.Count >= 32 || stored + bits.Length > 32 * 1024 * 1024) return;
        using var digest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        digest.AppendData(info); digest.AppendData(bits);
        if (!hashes.Add(Convert.ToHexString(digest.GetHashAndReset()))) return;
        sources.Add(new(w, h, depth, info.ToArray(), bits.ToArray()));
        stored += bits.Length;
    }

    [DllImport("gdi32.dll", SetLastError = true)] private static extern int StretchDIBits(IntPtr dc, int x, int y, int w, int h,
        int sx, int sy, int sw, int sh, byte[] pixels, byte[] bitmap, uint usage, uint operation);
    [DllImport("gdi32.dll")] private static extern int GetDeviceCaps(IntPtr dc, int index);
    [DllImport("gdi32.dll", SetLastError = true)] private static extern int StartPage(IntPtr dc);
    [DllImport("gdi32.dll", SetLastError = true)] private static extern int EndPage(IntPtr dc);

    // Reference pages identify the driver's shared image object without guessing from dimensions or visual similarity.
    internal void AppendReferences(IntPtr dc, CancellationToken stop)
    {
        foreach (var source in sources)
        {
            stop.ThrowIfCancellationRequested();
            if (StartPage(dc) <= 0) throw new System.ComponentModel.Win32Exception();
            StretchDIBits(dc, 0, 0, Math.Min(source.Width, GetDeviceCaps(dc, 8)), Math.Min(source.Height, GetDeviceCaps(dc, 10)),
                0, 0, source.Width, source.Height, source.Bits, source.Info, 0, 0xCC0020);
            if (EndPage(dc) <= 0) throw new System.ComponentModel.Win32Exception();
        }
    }

    private static IEnumerable<PdfDictionary> Images(PdfPage page)
    {
        var objects = page.Resources.Elements.GetDictionary("/XObject");
        if (objects == null) yield break;
        foreach (string key in objects.Elements.Keys)
            if (objects.Elements.GetDictionary(key) is { } image && image.Elements.GetName("/Subtype") == "/Image") yield return image;
    }

    internal void Restore(PdfDocument doc, int realPages, CancellationToken stop)
    {
        var used = Enumerable.Range(0, realPages).SelectMany(i => Images(doc.Pages[i])).ToHashSet();
        foreach (var image in used) RestoreLogo(image);
        var candidates = new Dictionary<PdfDictionary, Source?>();
        for (int i = 0; i < sources.Count; i++)
        {
            var images = Images(doc.Pages[realPages + i]).Take(2).ToArray();
            if (images.Length != 1 || !used.Contains(images[0])) continue;
            var image = images[0];
            var e = image.Elements;
            var source = sources[i];
            if (e.GetInteger("/Width") != source.Width || e.GetInteger("/Height") != source.Height ||
                e.GetInteger("/BitsPerComponent") != 8 || e["/ColorSpace"] is not PdfName { Value: "/DeviceRGB" } ||
                e["/Filter"] is not PdfName { Value: "/DCTDecode" } || e.ContainsKey("/Decode") || e.ContainsKey("/DecodeParms") ||
                e.ContainsKey("/Mask") || e.ContainsKey("/SMask")) continue;
            if (!candidates.TryAdd(image, source)) candidates[image] = null;
        }
        foreach (var (image, source) in candidates)
        {
            if (source == null) continue;
            using var encoded = new MemoryStream();
            using (var zip = new ZLibStream(encoded, CompressionLevel.Fastest, true))
            {
                int stride = ((source.Width * source.Depth + 31) / 32) * 4;
                byte[] row = new byte[source.Width * 3];
                for (int y = 0; y < source.Height; y++)
                {
                    stop.ThrowIfCancellationRequested();
                    int pos = stride * (I(source.Info, 8) > 0 ? source.Height - 1 - y : y);
                    for (int x = 0; x < source.Width; x++, pos += source.Depth / 8)
                    {
                        byte[] data = source.Depth == 8 ? source.Info : source.Bits;
                        int pixel = source.Depth == 8 ? 40 + 4 * source.Bits[pos] : pos;
                        row[x * 3] = data[pixel + 2]; row[x * 3 + 1] = data[pixel + 1]; row[x * 3 + 2] = data[pixel];
                    }
                    zip.Write(row);
                }
            }
            image.Stream.Value = encoded.ToArray();
            image.Elements.SetName("/Filter", "/FlateDecode");
        }
        for (int i = doc.PageCount - 1; i >= realPages; i--) doc.Pages.RemoveAt(i);
    }
}
