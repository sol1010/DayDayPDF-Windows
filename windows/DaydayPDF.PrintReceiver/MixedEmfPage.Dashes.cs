using System.Drawing;
using System.Runtime.InteropServices;

namespace DaydayPDF.PrintReceiver;

internal sealed partial class MixedEmfPage
{
    private sealed class DashPath
    {
        private readonly List<PointF> points = [];
        private readonly List<byte> types = [];
        private PointF start;

        internal void Clear() { points.Clear(); types.Clear(); }
        internal void Move(int x, int y)
        {
            start = new(x, y);
            if (types.Count != 0 && types[^1] == 0) { points[^1] = start; return; }
            points.Add(start); types.Add(0);
        }

        internal void Add(int x, int y, byte type)
        {
            if (types.Count > 0 && (types[^1] & 128) != 0) Move((int)start.X, (int)start.Y);
            points.Add(new(x, y)); types.Add(type);
        }

        internal void Close() { if (types.Count > 0) types[^1] |= 128; }

        internal void Stroke(MixedEmfPage page, int[] dash, int phase, int width, int color, int cap, int join, double miter)
        {
            if (points.Count < 2) return;
            _ = Startup.Value;
            Success(GdipCreatePath2(points.ToArray(), types.ToArray(), points.Count, 1, out var path));
            try
            {
                Success(GdipCreatePen1(0xff000000, width, 0, out var pen));
                try
                {
                    Success(GdipSetPenLineJoin(pen, join switch { 0x1000 => 1, 0 => 2, _ => 0 }));
                    Success(GdipSetPenMiterLimit(pen, (float)miter));
                    int end = cap switch { 0x100 => 1, 0 => 2, _ => 0 };
                    Success(GdipSetPenLineCap197819(pen, end, end, end == 2 ? 2 : 0));
                    var lengths = dash.Select(v => (float)v / width).ToArray();
                    if ((lengths.Length & 1) != 0) lengths = [.. lengths, .. lengths];
                    Success(GdipSetPenDashArray(pen, lengths, lengths.Length));
                    long cycle = dash.Sum(v => (long)v) * ((dash.Length & 1) + 1);
                    Success(GdipSetPenDashOffset(pen, (float)((phase % cycle + cycle) % cycle) / width));
                    Success(GdipWidenPath(path, pen, IntPtr.Zero, .25f));
                }
                finally { GdipDeletePen(pen); }
                Success(GdipGetPointCount(path, out int count));
                if (count == 0) return;
                Check(count > 0 && count <= (page.maxOutputBytes - page.output.Length) / 8);
                var outline = new PointF[count];
                var kinds = new byte[count];
                Success(GdipGetPathPoints(path, outline, count));
                Success(GdipGetPathTypes(path, kinds, count));
                page.Record(19, 2); page.Record(59);
                for (int i = 0; i < count; i++)
                {
                    int type = kinds[i] & 7;
                    if (type is 0 or 1)
                        page.Record(type == 0 ? 27 : 54, Round(outline[i].X), Round(outline[i].Y));
                    else
                    {
                        Check(type == 3 && i + 2 < count && (kinds[i + 1] & 7) == 3 && (kinds[i + 2] & 7) == 3);
                        page.Record(5, page.bounds[0], page.bounds[1], page.bounds[2], page.bounds[3], 3,
                            Round(outline[i].X), Round(outline[i].Y), Round(outline[i + 1].X), Round(outline[i + 1].Y),
                            Round(outline[i + 2].X), Round(outline[i + 2].Y));
                        i += 2;
                    }
                    if ((kinds[i] & 128) != 0) page.Record(61);
                }
                page.Record(60);
                page.Fill(color);
            }
            finally { GdipDeletePath(path); }
        }

        private static int Round(float value) => checked((int)Math.Round(value, MidpointRounding.AwayFromZero));
        private static void Success(int status)
        {
            if (status != 0) throw new InvalidDataException($"Windows 점선 경로 변환 실패 ({status})");
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct StartupInput { internal uint Version; internal IntPtr Callback; internal int NoThread, NoCodecs; }
        private static readonly Lazy<nuint> Startup = new(() =>
        {
            var input = new StartupInput { Version = 1 };
            Success(GdiplusStartup(out var token, ref input, IntPtr.Zero));
            AppDomain.CurrentDomain.ProcessExit += (_, _) => GdiplusShutdown(token);
            return token;
        });

        [DllImport("gdiplus")] private static extern int GdiplusStartup(out nuint token, ref StartupInput input, IntPtr output);
        [DllImport("gdiplus")] private static extern void GdiplusShutdown(nuint token);
        [DllImport("gdiplus")] private static extern int GdipCreatePath2(PointF[] points, byte[] types, int count, int fillMode, out IntPtr path);
        [DllImport("gdiplus")] private static extern int GdipCreatePen1(uint color, float width, int unit, out IntPtr pen);
        [DllImport("gdiplus")] private static extern int GdipSetPenDashArray(IntPtr pen, float[] dashes, int count);
        [DllImport("gdiplus")] private static extern int GdipSetPenDashOffset(IntPtr pen, float offset);
        [DllImport("gdiplus")] private static extern int GdipSetPenMiterLimit(IntPtr pen, float limit);
        [DllImport("gdiplus")] private static extern int GdipSetPenLineJoin(IntPtr pen, int join);
        [DllImport("gdiplus")] private static extern int GdipSetPenLineCap197819(IntPtr pen, int start, int end, int dashCap);
        [DllImport("gdiplus")] private static extern int GdipWidenPath(IntPtr path, IntPtr pen, IntPtr matrix, float flatness);
        [DllImport("gdiplus")] private static extern int GdipGetPointCount(IntPtr path, out int count);
        [DllImport("gdiplus")] private static extern int GdipGetPathPoints(IntPtr path, [Out] PointF[] points, int count);
        [DllImport("gdiplus")] private static extern int GdipGetPathTypes(IntPtr path, [Out] byte[] types, int count);
        [DllImport("gdiplus")] private static extern int GdipDeletePath(IntPtr path);
        [DllImport("gdiplus")] private static extern int GdipDeletePen(IntPtr pen);
    }
}