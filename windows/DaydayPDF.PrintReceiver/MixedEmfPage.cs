using System.Globalization;

namespace DaydayPDF.PrintReceiver;

internal sealed partial class MixedEmfPage
{
    private const int Fraction = 16;
    private readonly long maxOutputBytes;
    private readonly Stream output;
    private readonly BinaryWriter writer;
    private readonly int handle;
    private readonly int[] bounds;
    private int records;

    private MixedEmfPage(ReadOnlySpan<byte> page, int offset, int preceding, Stream destination)
    {
        output = destination;
        maxOutputBytes = Math.Min(int.MaxValue, (long)page.Length + 256 * 1024 * 1024);
        handle = BitConverter.ToUInt16(page[56..]);
        Check(handle > 0);
        bounds = [Math.Min(0, BitConverter.ToInt32(page[8..])), Math.Min(0, BitConverter.ToInt32(page[12..])),
            Math.Max(BitConverter.ToInt32(page[72..]), BitConverter.ToInt32(page[16..])),
            Math.Max(BitConverter.ToInt32(page[76..]), BitConverter.ToInt32(page[20..]))];
        writer = new BinaryWriter(output);
        output.Write(page[..offset]);
        records = preceding;
    }

    private static void Check(bool valid)
    {
        if (!valid) throw new InvalidDataException("혼합 인쇄 페이지의 벡터 기록이 잘못되었거나 지원되지 않습니다.");
    }

    internal static bool Rewrite(ReadOnlySpan<byte> page, Stream destination, CancellationToken stop)
    {
        int length = page.Length;
        Check(length >= 88 && BitConverter.ToInt32(page) == 1 &&
            BitConverter.ToInt32(page[4..]) >= 88 && BitConverter.ToInt32(page[48..]) == length && page.Slice(40, 4).SequenceEqual(" EMF"u8));
        MixedEmfPage? mixed = null;
        using var pending = new MemoryStream();
        int count = 0, last = 0;
        bool pathOpen = false, usesDrawingHandle = false;
        for (int at = 0; at < length; count++)
        {
            stop.ThrowIfCancellationRequested();
            ReceiverProgress.Advanced();
            Check(length - at >= 8);
            last = BitConverter.ToInt32(page[(at)..]);
            int size = BitConverter.ToInt32(page[(at + 4)..]);
            Check(size >= 8 && (size & 3) == 0 && size <= length - at && (last != 14 || size == length - at));
            var record = page.Slice(at, size);
            bool passthrough = last == 106 && size >= 16 && BitConverter.ToInt32(record[8..]) == 19;
            if (passthrough)
            {
                Check(!pathOpen && size >= 18);
                int bytes = BitConverter.ToInt32(record[12..]);
                Check(bytes >= 2 && bytes <= size - 16 && BitConverter.ToUInt16(record[16..]) == bytes - 2 &&
                    pending.Length + bytes - 2 <= 1048576);
                mixed ??= new MixedEmfPage(page, at, count, destination);
                pending.Write(record.Slice(18, bytes - 2));
                var data = pending.GetBuffer().AsSpan(0, (int)pending.Length);
                if (data.EndsWith("GSE\r\n"u8))
                {
                    Check(mixed.handle < ushort.MaxValue);
                    usesDrawingHandle = true;
                    mixed.Draw(EmfPage.DrawingBody(data), stop);
                    pending.SetLength(0);
                }
            }
            else if (IsClipEscape(record, 0))
            {
                Check(!pathOpen && pending.Length == 0);
                mixed ??= new MixedEmfPage(page, at, count, destination);
                at = mixed.CopyClippedBitmaps(page, length, at + size, stop);
                continue;
            }
            else if (last is 8 or 91 && size == 32 && BitConverter.ToUInt64(record[24..]) == 0)
            {
                // A PolyPolygon with zero polygons and zero points makes GDI reject the entire page.
                Check(pending.Length == 0);
                mixed ??= new MixedEmfPage(page, at, count, destination);
            }
            else
            {
                Check(pending.Length == 0);
                if (last is 105 or 106 or 110 &&
                    !(last == 106 && size == 16 && BitConverter.ToInt32(record[8..]) == 20 && BitConverter.ToInt32(record[12..]) == 0))
                    throw new InvalidDataException($"지원하지 않는 프린터 전용 명령입니다 (EMF {last}, 코드 {(size >= 12 ? BitConverter.ToInt32(record[8..]) : -1)}).");
                if (last == 59) pathOpen = true;
                if (last is 62 or 63 or 64 or 67 or 68) pathOpen = false;
                if (mixed != null)
                {
                    mixed.CopyRecord(record);
                }
            }
            at += size;
        }
        Check(last == 14 && pending.Length == 0);
        if (mixed == null) return false;
        destination.Position = 48;
        mixed.writer.Write(checked((int)destination.Length));
        mixed.writer.Write(mixed.records);
        if (usesDrawingHandle) mixed.writer.Write((ushort)(mixed.handle + 1));
        return true;
    }

    private static bool IsClipEscape(ReadOnlySpan<byte> r, ushort action) =>
        r.Length == 20 && BitConverter.ToInt32(r) == 106 && BitConverter.ToInt32(r[8..]) == 4097 &&
        BitConverter.ToInt32(r[12..]) == 4 && BitConverter.ToUInt16(r[16..]) == action;

    private static ReadOnlySpan<byte> Next(ReadOnlySpan<byte> page, int length, ref int at)
    {
        Check(length - at >= 8);
        int size = BitConverter.ToInt32(page[(at + 4)..]);
        Check(size >= 8 && (size & 3) == 0 && size <= length - at);
        var record = page.Slice(at, size);
        at += size;
        return record;
    }

    private void CopyRecord(ReadOnlySpan<byte> record)
    {
        Check(output.Length + record.Length <= maxOutputBytes);
        output.Write(record);
        records++;
    }

    private int CopyClippedBitmaps(ReadOnlySpan<byte> page, int length, int at, CancellationToken stop)
    {
        CopyClipPath(page, length, ref at, stop);
        int depth = 1;
        while (depth > 0)
        {
            stop.ThrowIfCancellationRequested();
            var record = Next(page, length, ref at);
            if (IsClipEscape(record, 0))
            {
                CopyClipPath(page, length, ref at, stop);
                depth++;
            }
            else if (IsClipEscape(record, 1))
            {
                Record(34, -1);
                depth--;
            }
            else
            {
                Check(BitConverter.ToInt32(record) is (>= 76 and <= 81) or 114 or 116);
                CopyRecord(record);
            }
        }
        return at;
    }

    private void CopyClipPath(ReadOnlySpan<byte> page, int length, ref int at, CancellationToken stop)
    {
        var begin = Next(page, length, ref at);
        Check(begin.Length == 16 && BitConverter.ToInt32(begin) == 106 &&
            BitConverter.ToInt32(begin[8..]) == 4096 && BitConverter.ToInt32(begin[12..]) == 0);
        Record(33);
        var path = Next(page, length, ref at);
        Check(path.Length == 8 && BitConverter.ToInt32(path) == 59);
        CopyRecord(path);
        for (;;)
        {
            stop.ThrowIfCancellationRequested();
            path = Next(page, length, ref at);
            int type = BitConverter.ToInt32(path);
            Check(type is 27 or 54 or 5 or 6 or 88 or 89 or 60 or 61);
            CopyRecord(path);
            if (type == 60) break;
        }
        var stroke = Next(page, length, ref at);
        Check(stroke.Length == 24 && BitConverter.ToInt32(stroke) == 64);
        var end = Next(page, length, ref at);
        Check(end.Length == 48 && BitConverter.ToInt32(end) == 106 && BitConverter.ToInt32(end[8..]) == 4098 &&
            BitConverter.ToInt32(end[12..]) == EmfPage.EndPath.Length && end.Slice(16, EmfPage.EndPath.Length).SequenceEqual(EmfPage.EndPath));
        Check(IsClipEscape(Next(page, length, ref at), 2));
        Record(67, 1);
    }

    private void Record(int type, params ReadOnlySpan<int> values)
    {
        int size = 8 + values.Length * 4;
        Check(output.Length + size <= maxOutputBytes);
        writer.Write(type); writer.Write(size);
        foreach (int n in values) writer.Write(n);
        records++;
    }

    private void Fill(int color)
    {
        Record(39, handle, 0, color, 0); Record(37, handle); Record(62, bounds);
        Record(37, unchecked((int)0x80000000)); Record(40, handle);
    }

    private static int Unit(double value)
    {
        Check(double.IsFinite(value) && Math.Abs(value) <= 16_000_000);
        return (int)Math.Round(value * Fraction, MidpointRounding.AwayFromZero);
    }

    private void Draw(string body, CancellationToken stop)
    {
        Record(33);
        Record(17, 1);
        Record(10, 0, 0); Record(12, 0, 0);
        int scale = BitConverter.SingleToInt32Bits(1f / Fraction);
        Record(35, scale, 0, 0, scale, 0, 0);
        if (body.Contains("imagemask", StringComparison.Ordinal))
        {
            DrawStencil(body, stop);
            Record(34, -1);
            return;
        }
        if (body.Contains("/readimage", StringComparison.Ordinal))
        {
            DrawPattern(body, stop);
            Record(34, -1);
            return;
        }
        var args = new double[6];
        int n = 0, color = 0, cap = 0x200, join = 0x2000, width = Fraction;
        bool path = false, current = false, readingDash = false;
        List<int>? pattern = null;
        int[] dash = [];
        int phase = 0;
        double miter = 10;
        var dashPath = body.Replace("[]", "").Contains('[') ? new DashPath() : null;
        if (body.Contains('[')) body = body.Replace("[", " [ ").Replace("]", " ] ");
        foreach (var word in body.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            stop.ThrowIfCancellationRequested();
            if (double.TryParse(word, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
                CultureInfo.InvariantCulture, out double value))
            {
                if (readingDash)
                {
                    Check(value >= 0);
                    pattern!.Add(Unit(value));
                    continue;
                }
                Check(n < args.Length && double.IsFinite(value));
                args[n++] = value;
                continue;
            }
            Check(!readingDash || word == "]");
            switch (word)
            {
                case "NP":
                    Check(n == 0);
                    if (path) Record(68);
                    Record(59); dashPath?.Clear(); path = true; current = false;
                    break;
                case "m": case "l":
                    Check(n == 2 && (word == "m" || (path && current)));
                    if (!path) { Record(59); dashPath?.Clear(); path = true; }
                    if (word == "m") dashPath?.Move(Unit(args[0]), Unit(args[1]));
                    else dashPath?.Add(Unit(args[0]), Unit(args[1]), 1);
                    Record(word == "m" ? 27 : 54, Unit(args[0]), Unit(args[1]));
                    current = true;
                    break;
                case "c":
                    Check(path && current && n == 6);
                    for (int i = 0; i < 6; i += 2) dashPath?.Add(Unit(args[i]), Unit(args[i + 1]), 3);
                    Record(5, bounds[0], bounds[1], bounds[2], bounds[3], 3,
                        Unit(args[0]), Unit(args[1]), Unit(args[2]), Unit(args[3]), Unit(args[4]), Unit(args[5]));
                    break;
                case "CP": Check(path && current && n == 0); Record(61); dashPath?.Close(); break;
                case "SC":
                    Check(n == 3 && args.Take(3).All(x => x is >= 0 and <= 1));
                    color = (int)Math.Round(args[0]*255) | ((int)Math.Round(args[1]*255) << 8) | ((int)Math.Round(args[2]*255) << 16);
                    break;
                case "setlinecap": case "setlinejoin":
                    Check(n == 1 && args[0] is 0 or 1 or 2);
                    if (word == "setlinecap") cap = args[0] switch { 0 => 0x200, 2 => 0x100, _ => 0 };
                    else join = args[0] switch { 0 => 0x2000, 2 => 0x1000, _ => 0 };
                    break;
                case "setmiterlimit":
                    Check(n == 1 && args[0] is >= 1 and <= 100000);
                    miter = args[0];
                    Record(58, (int)Math.Round(args[0], MidpointRounding.AwayFromZero)); break;
                case "setlinewidth": Check(n == 1 && args[0] >= 0); width = Unit(args[0]); break;
                case "[":
                    Check(n == 0 && pattern is null);
                    pattern = []; readingDash = true;
                    break;
                case "]":
                    Check(readingDash); readingDash = false;
                    break;
                case "setdash":
                    Check(pattern != null && n == 1 && (pattern.Count == 0 || pattern.Any(v => v > 0)));
                    dash = pattern!.ToArray();
                    phase = Unit(args[0]);
                    pattern = null;
                    break;
                case "eoclip": case "eofill": case "fill": case "stroke":
                    Check(path && current && n == 0);
                    Record(60);
                    if (word == "stroke" && dash.Length > 0 && (phase != 0 || dash.Length > 16))
                    {
                        Record(68);
                        dashPath!.Stroke(this, dash, phase, Math.Max(width, 1), color, cap, join, miter);
                    }
                    else if (word == "stroke")
                    {
                        int offset = 52 + 4 * dash.Length;
                        int pen = width == 0 && dash.Length == 0 ? 0 : 0x10000 | cap | join;
                        if (dash.Length > 0) pen |= 7;
                        Record(95, [handle, offset, 0, offset, 0, pen, Math.Max(1, width), 0, color, 0, dash.Length, .. dash]);
                        Record(37, handle); Record(64, bounds); Record(37, unchecked((int)0x80000007)); Record(40, handle);
                    }
                    else
                    {
                        Record(19, word == "fill" ? 2 : 1);
                        if (word == "eoclip") Record(67, 1);
                        else Fill(color);
                    }
                    path = current = false;
                    break;
                default: throw new InvalidDataException("지원하지 않는 프린터 벡터 연산입니다.");
            }
            n = 0;
        }
        Check(n == 0 && !path && pattern == null);
        Record(34, -1);
    }
}
