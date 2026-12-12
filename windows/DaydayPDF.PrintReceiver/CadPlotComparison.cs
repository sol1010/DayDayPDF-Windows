using System.Runtime.InteropServices;

namespace DaydayPDF.PrintReceiver;

internal static class CadPlotComparison
{
    private sealed class Page : IDisposable
    {
        private readonly IntPtr document;
        internal readonly IntPtr Handle;
        internal double Width => FPDF_GetPageWidthF(Handle);
        internal double Height => FPDF_GetPageHeightF(Handle);

        internal Page(string path)
        {
            document = FPDF_LoadDocument(path, IntPtr.Zero);
            if (document != IntPtr.Zero && FPDF_GetPageCount(document) == 1) Handle = FPDF_LoadPage(document, 0);
        }

        internal unsafe byte[] Render(int w, int h, int rotation)
        {
            var pixels = new byte[checked(w * h * 4)];
            Array.Fill(pixels, (byte)255);
            fixed (byte* data = pixels)
            {
                var bitmap = FPDFBitmap_CreateEx(w, h, 3, (IntPtr)data, w * 4);
                if (bitmap == IntPtr.Zero) throw new InvalidDataException();
                try { FPDF_RenderPageBitmap(bitmap, Handle, 0, 0, w, h, rotation, 1); }
                finally { FPDFBitmap_Destroy(bitmap); }
            }
            return pixels;
        }

        public void Dispose()
        {
            if (Handle != IntPtr.Zero) FPDF_ClosePage(Handle);
            if (document != IntPtr.Zero) FPDF_CloseDocument(document);
        }
    }

    internal static bool Matches(string captured, string candidate, int rotation) => Orientation(captured, candidate, rotation).HasValue;

    private static int? Orientation(string captured, string candidate, int rotation)
    {
        FPDF_InitLibrary();
        try
        {
            using var a = new Page(captured);
            using var b = new Page(candidate);
            if (a.Handle == IntPtr.Zero || b.Handle == IntPtr.Zero) return null;
            double width = a.Width, height = a.Height;
            if (!(width > 0 && height > 0) || Math.Max(width, height) > 14400) return null;
            double scale = Math.Min(2.5, 3600 / Math.Max(width, height));
            int w = Math.Max(1, (int)Math.Round(width * scale)), h = Math.Max(1, (int)Math.Round(height * scale));
            var original = a.Render(w, h, 0);
            foreach (int turn in new[] { 0, rotation, (4 - rotation) % 4 }.Distinct())
            {
                bool swapsAxes = (turn & 1) != 0;
                if (Math.Abs(width - (swapsAxes ? b.Height : b.Width)) > .35 ||
                    Math.Abs(height - (swapsAxes ? b.Width : b.Height)) > .35) continue;
                var rendered = b.Render(w, h, turn);
                if (Covered(original, rendered, w, h) && Covered(rendered, original, w, h)) return (4 - turn) % 4;
            }
            return null;
        }
        finally { FPDF_DestroyLibrary(); }
    }

    internal static string Extract(string path)
    {
        FPDF_InitLibrary();
        try
        {
            using var page = new Page(path);
            if (page.Handle == IntPtr.Zero) throw new InvalidDataException();
            var text = FPDFText_LoadPage(page.Handle);
            if (text == IntPtr.Zero) throw new InvalidDataException();
            try
            {
                int count = FPDFText_CountChars(text);
                if (count < 0 || count > 2000000) throw new InvalidDataException();
                var result = new System.Text.StringBuilder(count);
                for (int i = 0; i < count; i++)
                {
                    uint scalar = FPDFText_GetUnicode(text, i);
                    if (scalar != 0) result.Append(char.ConvertFromUtf32(checked((int)scalar)));
                }
                return result.ToString();
            }
            finally { FPDFText_ClosePage(text); }
        }
        finally { FPDF_DestroyLibrary(); }
    }

    [DllImport("pdfium")] private static extern IntPtr FPDFText_LoadPage(IntPtr page);
    [DllImport("pdfium")] private static extern int FPDFText_CountChars(IntPtr text);
    [DllImport("pdfium")] private static extern uint FPDFText_GetUnicode(IntPtr text, int index);
    [DllImport("pdfium")] private static extern void FPDFText_ClosePage(IntPtr text);

    private readonly record struct InkBox(int Left, int Top, int Right, int Bottom)
    {
        internal static InkBox Find(byte[] pixels, int w, int h)
        {
            int left = w, top = h, right = -1, bottom = -1;
            for (int y = 0; y < h; y++)
            for (int x = 0, pos = y * w * 4; x < w; x++, pos += 4)
            {
                if (pixels[pos] > 225 && pixels[pos + 1] > 225 && pixels[pos + 2] > 225) continue;
                left = Math.Min(left, x); top = Math.Min(top, y);
                right = Math.Max(right, x); bottom = y;
            }
            return new(left, top, right, bottom);
        }
    }

    internal static bool MatchOrAlign(string captured, string native, int rotation, int spoolDpi = 0)
    {
        if (Orientation(captured, native, rotation) is { } turn)
            return spoolDpi == 0 || CadPrintedPage.Compose(captured, native, turn, spoolDpi);
        CadSheet.Placement? placement;
        FPDF_InitLibrary();
        try
        {
            using var spool = new Page(captured);
            using var original = new Page(native);
            if (spool.Handle == IntPtr.Zero || original.Handle == IntPtr.Zero) return false;
            placement = Align(spool, original);
        }
        finally { FPDF_DestroyLibrary(); }
        if (placement is not { } fit || !CadSheet.Apply(native, fit) || !Matches(captured, native, fit.Turn)) return false;
        return spoolDpi == 0 || CadPrintedPage.Compose(captured, native, fit.Turn, spoolDpi);
    }

    private static CadSheet.Placement? Align(Page spool, Page original)
    {
        double longest = Math.Max(Math.Max(spool.Width, spool.Height), Math.Max(original.Width, original.Height));
        if (!(longest > 0 && longest <= 14400)) return null;
        double scale = Math.Min(2.5, 3600 / longest);
        int Pixels(double points) => Math.Max(1, (int)Math.Round(points * scale));
        int ow = Pixels(original.Width), oh = Pixels(original.Height);
        byte[] source = original.Render(ow, oh, 0);
        var src = InkBox.Find(source, ow, oh);
        if (src.Right <= src.Left || src.Bottom <= src.Top) return null;
        CadSheet.Placement? match = null;
        for (int turn = 0; turn < 4; turn++)
        {
            double width = (turn & 1) == 0 ? spool.Width : spool.Height;
            double height = (turn & 1) == 0 ? spool.Height : spool.Width;
            int w = Pixels(width), h = Pixels(height);
            var actual = spool.Render(w, h, turn);
            var box = InkBox.Find(actual, w, h);
            if (Math.Abs((box.Right - box.Left) - (src.Right - src.Left)) > 3 ||
                Math.Abs((box.Bottom - box.Top) - (src.Bottom - src.Top)) > 3) continue;
            double px = (box.Right + box.Left - src.Right - src.Left) / 2d;
            double py = (box.Bottom + box.Top - src.Bottom - src.Top) / 2d;
            int dx = (int)Math.Round(px), dy = (int)Math.Round(py);
            if (src.Left + dx < 0 || src.Top + dy < 0 || src.Right + dx >= w || src.Bottom + dy >= h) continue;
            int x = Math.Max(0, -dx), y0 = Math.Max(0, -dy);
            int count = Math.Min(ow - x, w - dx - x);
            int end = Math.Min(oh, h - dy);
            if (count <= 0 || y0 >= end) continue;
            var aligned = new byte[checked(w * h * 4)];
            Array.Fill(aligned, (byte)255);
            for (int y = y0; y < end; y++)
                Buffer.BlockCopy(source, (y * ow + x) * 4, aligned, ((y + dy) * w + x + dx) * 4, count * 4);
            if (!Covered(actual, aligned, w, h) || !Covered(aligned, actual, w, h)) continue;
            if (match != null) return null;
            // Windows reports paper dimensions in whole device pixels.
            static double Standard(double p)
            {
                foreach (double mm in new double[] { 148, 210, 297, 420, 594, 841, 1189 })
                    if (Math.Abs(p - mm * 72 / 25.4) < .07) return mm * 72 / 25.4;
                return p;
            }
            match = new(Standard(width), Standard(height), px / scale, py / scale, turn);
        }
        return match;
    }

    private static bool Covered(byte[] source, byte[] target, int w, int h)
    {
        const int tile = 32;
        int ink = 0, missed = 0;
        for (int top = 0; top < h; top += tile)
        for (int left = 0; left < w; left += tile)
        {
            int localInk = 0, localMiss = 0;
            for (int y = top; y < Math.Min(h, top + tile); y++)
            for (int x = left; x < Math.Min(w, left + tile); x++)
            {
                int pos = 4 * (y * w + x);
                if (Math.Min(source[pos], Math.Min(source[pos + 1], source[pos + 2])) > 225) continue;
                localInk++;
                bool SameColor(int j) => Math.Abs(target[j] - source[pos]) <= 20 &&
                    Math.Abs(target[j + 1] - source[pos + 1]) <= 20 && Math.Abs(target[j + 2] - source[pos + 2]) <= 20;
                if (SameColor(pos)) continue;
                bool Uniform(int j) => Math.Abs(source[j] - source[pos]) <= 8 &&
                    Math.Abs(source[j + 1] - source[pos + 1]) <= 8 && Math.Abs(source[j + 2] - source[pos + 2]) <= 8;
                bool solid = x >= 2 && y >= 2 && x + 2 < w && y + 2 < h &&
                    Uniform(pos - 8) && Uniform(pos + 8) && Uniform(pos - 8 * w) && Uniform(pos + 8 * w);
                bool Near(int j) => solid ? SameColor(j) :
                    (255 - target[j]) * 10 >= (255 - source[pos]) * 3 &&
                    (255 - target[j + 1]) * 10 >= (255 - source[pos + 1]) * 3 &&
                    (255 - target[j + 2]) * 10 >= (255 - source[pos + 2]) * 3;
                bool found = false;
                for (int v = Math.Max(0, y - 2); !found && v <= Math.Min(h - 1, y + 2); v++)
                for (int u = Math.Max(0, x - 2); u <= Math.Min(w - 1, x + 2); u++)
                    if (Near(4 * (v * w + u))) { found = true; break; }
                if (!found) localMiss++;
            }
            if (localMiss > 2 && localMiss * 30 > localInk) return false;
            ink += localInk;
            missed += localMiss;
        }
        return ink >= 24 && missed <= Math.Max(3, ink / 2000);
    }

    [DllImport("pdfium")] private static extern void FPDF_InitLibrary();
    [DllImport("pdfium")] private static extern void FPDF_DestroyLibrary();
    [DllImport("pdfium")] private static extern IntPtr FPDF_LoadDocument([MarshalAs(UnmanagedType.LPUTF8Str)] string path, IntPtr password);
    [DllImport("pdfium")] private static extern int FPDF_GetPageCount(IntPtr doc);
    [DllImport("pdfium")] private static extern IntPtr FPDF_LoadPage(IntPtr doc, int index);
    [DllImport("pdfium")] private static extern float FPDF_GetPageWidthF(IntPtr page);
    [DllImport("pdfium")] private static extern float FPDF_GetPageHeightF(IntPtr page);
    [DllImport("pdfium")] private static extern void FPDF_CloseDocument(IntPtr doc);
    [DllImport("pdfium")] private static extern void FPDF_ClosePage(IntPtr page);
    [DllImport("pdfium")] private static extern IntPtr FPDFBitmap_CreateEx(int w, int h, int format, IntPtr data, int stride);
    [DllImport("pdfium")] private static extern void FPDFBitmap_Destroy(IntPtr bitmap);
    [DllImport("pdfium")] private static extern void FPDF_RenderPageBitmap(IntPtr bitmap, IntPtr page, int x, int y, int w, int h, int rotate, int flags);
}
