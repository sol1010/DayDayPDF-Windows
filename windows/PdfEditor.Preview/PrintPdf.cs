using System.IO;
using System.Runtime.InteropServices;

namespace PdfEditor.Preview;

internal sealed class PrintPdf : IDisposable
{
    private static readonly object Gate = new();
    private static bool initialized;
    private GCHandle data;
    private IntPtr document;
    internal int PageCount { get; }

    internal PrintPdf(byte[] bytes)
    {
        lock (Gate)
        {
            if (!initialized) { FPDF_InitLibrary(); initialized = true; }
            data = GCHandle.Alloc(bytes, GCHandleType.Pinned);
            try
            {
                document = FPDF_LoadMemDocument64(data.AddrOfPinnedObject(), (nuint)bytes.Length, IntPtr.Zero);
                if (document == IntPtr.Zero) throw new InvalidDataException("인쇄할 PDF를 열지 못했습니다.");
                PageCount = FPDF_GetPageCount(document);
            }
            catch { Dispose(); throw; }
        }
    }

    internal void Draw(int index, IntPtr dc, bool mono)
    {
        lock (Gate)
        {
            var page = FPDF_LoadPage(document, index);
            if (page == IntPtr.Zero) throw new InvalidDataException("인쇄할 PDF 페이지를 열지 못했습니다.");
            try
            {
                int flattened = FPDFPage_Flatten(page, 1);
                if (flattened == 0) throw new IOException("인쇄용 주석을 준비하지 못했습니다.");
                if (flattened == 1)
                {
                    FPDF_ClosePage(page);
                    page = FPDF_LoadPage(document, index);
                    if (page == IntPtr.Zero) throw new IOException("인쇄용 주석을 읽지 못했습니다.");
                }
                double width = FPDF_GetPageWidthF(page), height = FPDF_GetPageHeightF(page);
                int dpiX = GetDeviceCaps(dc, 88), dpiY = GetDeviceCaps(dc, 90);
                int paperW = GetDeviceCaps(dc, 110), paperH = GetDeviceCaps(dc, 111);
                if (!(width > 0 && height > 0 && dpiX > 0 && dpiY > 0 && paperW > 0 && paperH > 0))
                    throw new InvalidDataException("페이지 또는 프린터 용지 크기를 확인할 수 없습니다.");
                double scale = Math.Min(paperW / (width * dpiX), paperH / (height * dpiY));
                int w = Math.Max(1, (int)Math.Round(width * dpiX * scale)), h = Math.Max(1, (int)Math.Round(height * dpiY * scale));
                int x = (paperW - w) / 2 - GetDeviceCaps(dc, 112), y = (paperH - h) / 2 - GetDeviceCaps(dc, 113);
                if (FPDF_RenderPage(dc, page, x, y, w, h, 0, 0x800 | 1 | (mono ? 8 : 0)) == 0)
                    throw new IOException("PDF 페이지의 인쇄 명령을 생성하지 못했습니다.");
            }
            finally { if (page != IntPtr.Zero) FPDF_ClosePage(page); }
        }
    }

    public void Dispose()
    {
        lock (Gate)
        {
            if (document != IntPtr.Zero) { FPDF_CloseDocument(document); document = IntPtr.Zero; }
            if (data.IsAllocated) data.Free();
        }
    }
    [DllImport("gdi32")] private static extern int GetDeviceCaps(IntPtr dc, int index);
    [DllImport("pdfium")] private static extern void FPDF_InitLibrary();
    [DllImport("pdfium")] private static extern IntPtr FPDF_LoadMemDocument64(IntPtr bytes, nuint length, IntPtr password);
    [DllImport("pdfium")] private static extern int FPDF_GetPageCount(IntPtr document);
    [DllImport("pdfium")] private static extern IntPtr FPDF_LoadPage(IntPtr document, int index);
    [DllImport("pdfium")] private static extern int FPDFPage_Flatten(IntPtr page, int usage);
    [DllImport("pdfium")] private static extern float FPDF_GetPageWidthF(IntPtr page);
    [DllImport("pdfium")] private static extern float FPDF_GetPageHeightF(IntPtr page);
    [DllImport("pdfium")] private static extern int FPDF_RenderPage(IntPtr dc, IntPtr page, int x, int y, int width, int height, int rotation, int flags);
    [DllImport("pdfium")] private static extern void FPDF_ClosePage(IntPtr page);
    [DllImport("pdfium")] private static extern void FPDF_CloseDocument(IntPtr doc);
}
