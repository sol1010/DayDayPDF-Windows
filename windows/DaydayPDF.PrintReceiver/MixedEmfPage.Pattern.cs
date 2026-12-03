using System.Globalization;

namespace DaydayPDF.PrintReceiver;

internal sealed partial class MixedEmfPage
{
    private const string ImageStart = "/readimage {currentfile exch string readhexstring pop} def\r\n12288 readimage\r\n";
    private const string ImageEnd = "/datasrc exch def\r\n/languagelevel where {pop languagelevel} {1} ifelse 1 eq\r\n{0 0 0 SC}\r\n{/pd 20 dict def\r\npd /PaintType 1 put\r\npd /PatternType 1 put\r\npd /TilingType 1 put\r\npd /BBox [0 0 64 64] put\r\npd /XStep 64 put\r\npd /YStep 64 put\r\npd /PaintProc {begin 64 64 8 [1 0 0 1 0 0] datasrc false 3 colorimage end} put\r\npd [";
    private const string MatrixEnd = "] makepattern\r\nsetpattern\r\n} ifelse\r\n";

    private static double Coordinate(string value)
    {
        Check(double.TryParse(value, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture, out var result) && double.IsFinite(result) && Math.Abs(result) <= 16_000_000);
        return result;
    }

    private static (double L, double T, double R, double B) RectanglePath(string path, string operation)
    {
        string[] p = path.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        Check(p.Length == 15 && p[0] == "NP" && p[3] == "m" && p[6] == "l" && p[9] == "l" &&
            p[12] == "l" && p[13] == "CP" && p[14] == operation);
        double l = Coordinate(p[1]), t = Coordinate(p[2]), r = Coordinate(p[4]), b = Coordinate(p[8]);
        Check(Coordinate(p[5]) == t && Coordinate(p[7]) == r && Coordinate(p[10]) == l && Coordinate(p[11]) == b);
        return (Math.Min(l, r), Math.Min(t, b), Math.Max(l, r), Math.Max(t, b));
    }

    private void DrawPattern(string body, CancellationToken stop)
    {
        int start = body.IndexOf(ImageStart, StringComparison.Ordinal);
        int end = body.IndexOf(ImageEnd, StringComparison.Ordinal);
        Check(start >= 0 && end > start + ImageStart.Length);
        var clip = RectanglePath(body[..start], "eoclip");
        var hex = string.Concat(body[(start + ImageStart.Length)..end].Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        Check(hex.Length == 64 * 64 * 6 && hex.All(Uri.IsHexDigit));
        var rgb = Convert.FromHexString(hex);
        start = end + ImageEnd.Length;
        end = body.IndexOf(MatrixEnd, start, StringComparison.Ordinal);
        Check(end > start);
        var m = body[start..end].Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Select(Coordinate).ToArray();
        Check(m.Length == 6 && m[0] is >= 0.00390625 and <= 256 && m[3] is >= 0.00390625 and <= 256 && m[1] == 0 && m[2] == 0);
        var fill = RectanglePath(body[(end + MatrixEnd.Length)..], "eofill");
        double l = Math.Max(clip.L, fill.L), t = Math.Max(clip.T, fill.T), r = Math.Min(clip.R, fill.R), b = Math.Min(clip.B, fill.B);
        if (l >= r || t >= b) return;
        Record(30, Unit(l), Unit(t), Unit(r), Unit(b));
        const int block = 512;
        double dx = block * m[0], dy = block * m[3];
        double x0 = m[4] + Math.Floor((l - m[4]) / dx) * dx, y0 = m[5] + Math.Floor((t - m[5]) / dy) * dy;
        int nx = checked((int)Math.Ceiling((r - x0) / dx)), ny = checked((int)Math.Ceiling((b - y0) / dy));
        var dib = RepeatedBitmap(rgb, block);
        Check((long)nx * ny <= (MaxPage - output.Length) / dib.Length);
        for (int y = 0; y < ny; y++)
        {
            stop.ThrowIfCancellationRequested();
            int top = Unit(y0 + y * dy);
            BitConverter.TryWriteBytes(dib.AsSpan(28), top);
            BitConverter.TryWriteBytes(dib.AsSpan(76), Unit(y0 + (y + 1) * dy) - top);
            for (int x = 0; x < nx; x++)
            {
                int left = Unit(x0 + x * dx);
                BitConverter.TryWriteBytes(dib.AsSpan(24), left);
                BitConverter.TryWriteBytes(dib.AsSpan(72), Unit(x0 + (x + 1) * dx) - left);
                CopyRecord(dib);
            }
        }
    }

    private byte[] RepeatedBitmap(byte[] rgb, int block)
    {
        int Color(int i) => rgb[i] << 16 | rgb[i + 1] << 8 | rgb[i + 2];
        int first = Color(0), second = -1;
        bool twoColors = true;
        for (int i = 3; i < rgb.Length; i += 3)
        {
            int c = Color(i);
            if (c == first || c == second) continue;
            if (second >= 0) { twoColors = false; break; }
            second = c;
        }
        int stride = twoColors ? block / 8 : block * 3, info = twoColors ? 48 : 40, bits = 80 + info;
        var dib = new byte[bits + stride * block];
        void Field(int at, int value) => BitConverter.TryWriteBytes(dib.AsSpan(at), value);
        Field(0, 81); Field(4, dib.Length);
        for (int i = 0; i < 4; i++) Field(8 + i * 4, bounds[i]);
        Field(40, block); Field(44, block); Field(48, 80); Field(52, info); Field(56, bits);
        Field(60, stride * block); Field(68, 0xCC0020); Field(80, 40); Field(84, block); Field(88, -block);
        Field(92, ((twoColors ? 1 : 24) << 16) | 1); Field(100, stride * block);
        if (twoColors) { Field(120, first); Field(124, second < 0 ? first : second); }
        for (int y = 0; y < block; y++)
        {
            int row = bits + y * stride;
            if (y >= 64) { Array.Copy(dib, row - 64 * stride, dib, row, stride); continue; }
            for (int x = 0; x < block; x++)
            {
                int i = 3 * (64 * y + x % 64);
                if (twoColors) { if (Color(i) == second) dib[row + x / 8] |= (byte)(0x80 >> (x & 7)); }
                else { int p = row + 3 * x; dib[p] = rgb[i + 2]; dib[p + 1] = rgb[i + 1]; dib[p + 2] = rgb[i]; }
            }
        }
        return dib;
    }
}
