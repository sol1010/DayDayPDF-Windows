namespace DaydayPDF.PrintReceiver;

internal static class WorkbookLogoReplay
{
    private static int I(ReadOnlySpan<byte> r, int at) => BitConverter.ToInt32(r[at..]);

    private readonly record struct Band(int X, int Y, int Width, int StepX, int StepY, int Bits);

    private static bool ReadBand(ReadOnlySpan<byte> r, out Band band)
    {
        band = default;
        if (r.Length < 124 || I(r, 0) != 81 || I(r, 32) != 0 || I(r, 36) != 0 || I(r, 44) != 1 ||
            I(r, 64) != 0 || I(r, 68) != 0xCC0020) return false;
        int info = I(r, 48), length = I(r, 52), bits = I(r, 56), bytes = I(r, 60), w = I(r, 40);
        if (w is < 1 or > 8192 || info < 80 || length != 40 || info > r.Length - length || bits < info + length ||
            bytes < w * 3 || bits > r.Length - bytes || I(r, info) != 40 || I(r, info + 4) != w ||
            I(r, info + 8) is not (1 or -1) || I(r, info + 12) != 0x180001 || I(r, info + 16) != 0) return false;
        int dw = I(r, 72), dy = I(r, 76), x = I(r, 24), y = I(r, 28);
        if (dw <= 0 || dw % w != 0 || dw / w > 32 || dy is < 1 or > 32 ||
            Math.Abs((long)x) > 16000000 || Math.Abs((long)y) > 16000000) return false;
        band = new(x, y, w, dw / w, dy, bits);
        return true;
    }

    internal static bool Rewrite(ReadOnlySpan<byte> input, Stream output, WorkbookPictures pictures, ReplayImages images, CancellationToken stop)
    {
        int length = input.Length;
        int last = 0, removed = 0;
        for (int at = 0; at < length;)
        {
            stop.ThrowIfCancellationRequested();
            int size = I(input, at + 4);
            if (!ReadBand(input.Slice(at, size), out Band first)) { at += size; continue; }
            int start = at, count = 0, left = first.X, right = left, previousY = first.Y, previousEnd = left;
            while (at < length)
            {
                size = I(input, at + 4);
                if (!ReadBand(input.Slice(at, size), out var b) || b.StepX != first.StepX || b.StepY != first.StepY ||
                    (b.X - first.X) % b.StepX != 0 || (b.Y != previousY && b.Y != previousY + b.StepY) ||
                    (b.Y == previousY && b.X < previousEnd)) break;
                left = Math.Min(left, b.X); previousEnd = b.X + b.Width * b.StepX;
                right = Math.Max(right, previousEnd); previousY = b.Y; at += size; count++;
            }
            int width = (right - left) / first.StepX, height = (previousY - first.Y) / first.StepY + 1;
            if (count < 12 || width < 16 || height < 6 || (long)width * height > 524288) continue;
            var sources = pictures.Get(stop);
            if (sources.Count == 0) break;
            var candidates = sources.Where(p => Math.Abs((double)p.Width / p.Height / ((double)width / height) - 1) < .025 &&
                p.Width >= width * .4 && p.Width <= width * 3).ToArray();
            if (candidates.Length == 0) continue;
            var rgb = new byte[width * height * 3]; Array.Fill(rgb, (byte)255);
            for (int i = start; i < at; i += I(input, i + 4))
            {
                ReadBand(input.Slice(i, I(input, i + 4)), out var b);
                int dst = 3 * (((b.Y - first.Y) / first.StepY) * width + (b.X - left) / first.StepX);
                for (int x = 0, src = i + b.Bits; x < b.Width; x++, src += 3, dst += 3)
                {
                    rgb[dst] = input[src + 2]; rgb[dst + 1] = input[src + 1]; rgb[dst + 2] = input[src];
                }
            }
            var matches = candidates.Where(p => Matches(p, rgb, width, height, stop)).Take(2).ToArray();
            if (matches.Length != 1) continue;
            byte[] image = AlphaBlend(matches[0], left, first.Y, right - left, height * first.StepY);
            if (output.Length + length - last - (at - start) + image.Length > Math.Min(int.MaxValue, (long)length + 256 * 1024 * 1024)) continue;
            images.Remember(matches[0]);
            output.Write(input[last..start]); output.Write(image); last = at; removed += count - 1;
        }
        if (last == 0) return false;
        output.Write(input[last..]);
        output.Position = 48;
        using var header = new BinaryWriter(output, System.Text.Encoding.UTF8, leaveOpen: true);
        header.Write(checked((int)output.Length));
        header.Write(I(input, 52) - removed);
        return true;
    }

    internal static bool Matches(WorkbookLogo p, byte[] rgb, int w, int h, CancellationToken stop)
    {
        long error = 0, ink = 0;
        int outside = 0, allowance = Math.Min(8, w * h / 4000);
        int White(int at, int c) => 255 - ((255 - p.Rgba[at + c]) * p.Rgba[at + 3] + 127) / 255;
        for (int y = 0; y < h; y++)
        {
            stop.ThrowIfCancellationRequested();
            int sy = (int)((y + .5) * p.Height / h);
            for (int x = 0; x < w; x++)
            {
                int sx = (int)((x + .5) * p.Width / w), src = 4 * (sy * p.Width + sx), dst = 3 * (y * w + x);
                bool outlier = false;
                for (int c = 0; c < 3; c++)
                {
                    int sample = rgb[dst + c], delta = Math.Abs(White(src, c) - sample);
                    ink += 255 - sample; error += delta;
                    if (delta <= 12) continue;
                    int lo = 255, hi = 0;
                    for (int b = Math.Max(0, sy - 2); b <= Math.Min(p.Height - 1, sy + 2); b++)
                    for (int a = Math.Max(0, sx - 2); a <= Math.Min(p.Width - 1, sx + 2); a++)
                    {
                        int v = White(4 * (b * p.Width + a), c); lo = Math.Min(lo, v); hi = Math.Max(hi, v);
                    }
                    if (sample < lo - 12 || sample > hi + 12) outlier = true;
                }
                if (outlier && ++outside > allowance) return false;
            }
        }
        return ink > 32L * w * h && error < 18L * w * h && error * 12 < ink;
    }

    private static byte[] AlphaBlend(WorkbookLogo p, int x, int y, int w, int h)
    {
        byte[] r = new byte[148 + p.Rgba.Length];
        void Put(int at, int v) => BitConverter.TryWriteBytes(r.AsSpan(at), v);
        Put(0, 114); Put(4, r.Length); Put(8, x); Put(12, y); Put(16, x + w - 1); Put(20, y + h - 1);
        Put(24, x); Put(28, y); Put(32, w); Put(36, h); Put(40, 0x01ff0000);
        Put(52, BitConverter.SingleToInt32Bits(1)); Put(64, BitConverter.SingleToInt32Bits(1));
        Put(84, 108); Put(88, 40); Put(92, 148); Put(96, p.Rgba.Length); Put(100, p.Width); Put(104, p.Height);
        Put(108, 40); Put(112, p.Width); Put(116, -p.Height); Put(120, 0x200001); Put(128, p.Rgba.Length);
        for (int i = 0; i < p.Rgba.Length; i += 4)
        {
            byte a = p.Rgba[i + 3];
            for (int c = 0; c < 3; c++) r[i + 148 + c] = (byte)((p.Rgba[i + 2 - c] * a + 127) / 255);
            r[i + 151] = a;
        }
        return r;
    }
}
