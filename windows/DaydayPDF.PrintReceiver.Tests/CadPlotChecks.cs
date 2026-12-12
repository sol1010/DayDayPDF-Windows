extern alias receiver;
using System.Text;
using PdfSharp.Drawing;
using PdfSharp.Pdf;
using Compare = receiver::DaydayPDF.PrintReceiver.CadPlotComparison;
using CadPlot = receiver::DaydayPDF.PrintReceiver.ZyxCadPlot;

namespace DaydayPDF.PrintReceiver;

internal static class CadPlotChecks
{
    internal static void Run()
    {
        string root = Directory.CreateTempSubdirectory("anfy-cad-test-").FullName;
        string Page(string name, string ops, bool rotated = false, bool extraPage = false)
        {
            string path = Path.Combine(root, name + ".pdf");
            using var pdf = new PdfDocument();
            var page = pdf.AddPage();
            page.MediaBox = new PdfRectangle(new XPoint(0, 0),
                rotated ? new XPoint(160, 240) : new XPoint(240, 160));
            page.Contents.AppendContent().CreateStream(Encoding.ASCII.GetBytes(ops));
            if (extraPage) pdf.AddPage();
            pdf.Save(path);
            return path;
        }
        const string shapes = "0 0 0 RG 0.36 w 25 34 m 185 34 l S 20 50 m 31 62 l S ";
        const string fill = "1 0 0 rg 66 72 24 19 re f ";
        try
        {
            string source = Page("spool", "0 -1 1 0 0 240 cm " + shapes + fill, rotated: true);
            string native = Page("native", shapes.Replace("0.36 w", "0.14 w") + fill);
            if (!Compare.Matches(source, native, 1)) throw new Exception("CAD rotation or fine stroke rejected");
            foreach (string mismatch in new[] {
                Page("missing", fill), Page("changed", shapes + fill.Replace("1 0 0 rg", "0.4 0 0 rg")),
                Page("added", shapes + fill + "41 48 4 3 re f"), Page("shift", "1 0 0 1 8 0 cm " + shapes + fill),
                Page("multi", shapes + fill, extraPage: true) })
                if (Compare.Matches(source, mismatch, 1)) throw new Exception("Different CAD plot accepted: " + mismatch);
            if (CadPlot.IsDrawing("sheet.xlsx") || CadPlot.IsDrawing("drawing.dwg") ||
                !CadPlot.IsDrawing(Path.Combine(root, "drawing.DXF"))) throw new Exception("CAD job identification");
            if (!CadPlot.MatchesLayout("배관 모형", Path.Combine(root, "배관.dwg"), "Model", true) ||
                CadPlot.MatchesLayout("배관 모형", Path.Combine(root, "배관2.dwg"), "Model", true) ||
                CadPlot.MatchesLayout("배관 모형", Path.Combine(root, "배관.dwg"), "Layout1", false))
                throw new Exception("CAD model tab name");
            string shifted = Path.Combine(root, "window.pdf");
            using (var sheet = new PdfDocument())
            {
                var page = sheet.AddPage();
                page.MediaBox = new PdfRectangle(new XPoint(0, 0), new XPoint(200, 340));
                page.Contents.AppendContent().CreateStream(Encoding.ASCII.GetBytes("0 -1 1 0 20 290 cm " + shapes + fill));
                sheet.Save(shifted);
            }
            if (!Compare.MatchOrAlign(shifted, native, 0) || !Compare.Matches(shifted, native, 1))
                throw new Exception("Unsaved landscape paper setting");
            string replot = Page("temporary-print", "0 0 0 RG 0 w 25 34 m 185 34 l S 20 50 m 31 62 l S " + fill);
            if (!Compare.MatchOrAlign(shifted, replot, 0, 600) || !Compare.Matches(shifted, replot, 1))
                throw new Exception("Standard CAD plot lost the Windows ink");
            Console.WriteLine("CAD source, rotation, fine strokes, changed content and page count checked.");
        }
        finally { Directory.Delete(root, true); }
    }
}
