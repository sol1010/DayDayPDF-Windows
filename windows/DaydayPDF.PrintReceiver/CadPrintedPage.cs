using System.Text;
using PdfSharp.Drawing;
using PdfSharp.Pdf;
using PdfSharp.Pdf.Content;
using PdfSharp.Pdf.Content.Objects;
using PdfSharp.Pdf.IO;

namespace DaydayPDF.PrintReceiver;

internal static class CadPrintedPage
{
    private static readonly double[] Lineweights =
        [.05,.09,.13,.15,.18,.20,.25,.30,.35,.40,.50,.53,.60,.70,.80,.90,1,1.06,1.20,1.40,1.58,2,2.11];

    private static double Number(CObject value) => value switch
    {
        CInteger integer => integer.Value, CReal real => real.Value, _ => throw new InvalidDataException()
    };

    private readonly record struct Axes(double A, double B, double C, double D)
    {
        internal Axes Apply(CSequence args)
        {
            double a = Number(args[0]), b = Number(args[1]), c = Number(args[2]), d = Number(args[3]);
            return new(A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d);
        }
    }

    private static void RestorePens(PdfPage page, int dpi)
    {
        var ops = ContentReader.ReadContent(page);
        var axes = new Axes(1, 0, 0, 1);
        var states = new Stack<Axes>();
        bool changed = false;
        for (int i = 0; i < ops.Count; i++)
        {
            if (ops[i] is not COperator op) continue;
            if (op.Name == "q") states.Push(axes);
            else if (op.Name == "Q") axes = states.Pop();
            else if (op.Name == "cm") axes = axes.Apply(op.Operands);
            else if (op.Name == "w")
            {
                double x = Math.Sqrt(axes.A * axes.A + axes.B * axes.B);
                double y = Math.Sqrt(axes.C * axes.C + axes.D * axes.D);
                if (x < .00001 || Math.Abs(x - y) > x * .0001 || Math.Abs(axes.A * axes.C + axes.B * axes.D) > x * y * .0001) continue;
                double raw = Number(op.Operands[0]), mm = raw * x * 25.4 / 72;
                double? original = null;
                if (dpi == 600 && Math.Abs(x - .75) < .00001 && Math.Abs(raw - .5) < .00001)
                    original = .05;
                else if (dpi is >= 300 and <= 4800 && mm > 0)
                {
                    double pixelWidth = mm * dpi / 25.4;
                    double pixels = Math.Round(pixelWidth);
                    if (Math.Abs(pixelWidth - pixels) > .04) continue;
                    foreach (double weight in Lineweights)
                    {
                        if (Math.Round(weight * dpi / 25.4) != pixels) continue;
                        if (original.HasValue) { original = null; break; }
                        original = weight;
                    }
                }
                if (original is { } width && (Math.Abs(mm - width) <= .012 || (dpi == 600 && raw == .5 && Math.Abs(x - .75) < .00001)))
                {
                    op.Operands[0] = new CReal { Value = width * 72 / (25.4 * x) };
                    changed = true;
                }
            }
        }
        if (changed) page.Contents.ReplaceContent(ops);
    }

    private static void KeepText(PdfPage page)
    {
        var input = ContentReader.ReadContent(page);
        var output = new CSequence();
        var path = new CSequence();
        bool clip = false;
        foreach (var item in input)
        {
            if (item is not COperator op) continue;
            switch (op.Name)
            {
                case "q": case "Q": case "cm": case "BDC": case "BMC": case "EMC":
                case "ET": case "Tf": case "Tm": case "Td": case "TD": case "T*": case "Tj": case "TJ":
                case "'": case "\"": case "Tw": case "Tc": case "Tz": case "Ts": case "TL":
                    output.Add(op); break;
                case "BT":
                    output.Add(op);
                    output.Add(ContentReader.ReadContent("3 Tr\n"u8.ToArray()));
                    break;
                case "m": case "l": case "c": case "v": case "y": case "h": case "re":
                    path.Add(op); break;
                case "W": case "W*":
                    path.Add(op); clip = true; break;
                case "n": case "S": case "s": case "B": case "b": case "B*": case "b*": case "f": case "F": case "f*":
                    if (clip)
                    {
                        output.Add(path);
                        output.Add(ContentReader.ReadContent("n\n"u8.ToArray()));
                    }
                    path = new CSequence();
                    clip = false;
                    break;
            }
        }
        page.Contents.ReplaceContent(output);
        foreach (string resource in new[] { "/XObject", "/Shading", "/Pattern" }) page.Resources.Elements.Remove(resource);
    }

    internal static bool Compose(string captured, string native, int turn, int dpi)
    {
        string referenceText = CadPlotComparison.Extract(native);
        string existingText = CadPlotComparison.Extract(captured);
        if (existingText.Length != 0 && existingText != referenceText) return false;
        using var result = new FileStream(native + ".compose", FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None,
            65536, FileOptions.DeleteOnClose);
        using (var drawing = PdfReader.Open(native, PdfDocumentOpenMode.Modify))
        using (var spool = PdfReader.Open(captured, PdfDocumentOpenMode.Modify))
        {
            var original = drawing.Pages[0];
            var page = spool.Pages[0];
            if (page.Rotate != 0 || original.Rotate != 0 || page.Annotations.Count != 0) return false;
            double w = page.MediaBox.Width, h = page.MediaBox.Height;
            if (page.MediaBox.X1 != 0 || page.MediaBox.Y1 != 0) return false;
            RestorePens(page, dpi);
            var transform = turn switch
            {
                0 => "1 0 0 1 0 0", 1 => FormattableString.Invariant($"0 -1 1 0 0 {w:R}"),
                2 => FormattableString.Invariant($"-1 0 0 -1 {w:R} {h:R}"),
                3 => FormattableString.Invariant($"0 1 -1 0 {h:R} 0"), _ => throw new InvalidDataException()
            };
            page.Contents.PrependContent().CreateStream(Encoding.ASCII.GetBytes("q " + transform + " cm\n"));
            page.Contents.AppendContent().CreateStream("\nQ\n"u8.ToArray());
            page.MediaBox = new PdfRectangle(new XPoint(0, 0), new XPoint(original.MediaBox.Width, original.MediaBox.Height));
            page.CropBox = page.MediaBox;
            using var text = new MemoryStream();
            if (existingText.Length == 0 && referenceText.Length > 0)
            {
                KeepText(original);
                drawing.Save(text, false);
                text.Position = 0;
                using var form = XPdfForm.FromStream(text);
                using var gfx = XGraphics.FromPdfPage(page, XGraphicsPdfPageOptions.Append);
                gfx.DrawImage(form, 0, 0, page.MediaBox.Width, page.MediaBox.Height);
            }
            spool.Save(result, false);
        }
        result.Position = 0;
        using (var target = File.Open(native, FileMode.Truncate, FileAccess.Write, FileShare.None))
        {
            result.CopyTo(target);
            target.Flush(true);
        }
        return CadPlotComparison.Extract(native) == referenceText && CadPlotComparison.Matches(captured, native, turn);
    }
}
