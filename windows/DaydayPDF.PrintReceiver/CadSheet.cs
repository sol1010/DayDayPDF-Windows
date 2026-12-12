using System.Globalization;
using System.Text;
using PdfSharp.Drawing;
using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;

namespace DaydayPDF.PrintReceiver;

internal static class CadSheet
{
    internal readonly record struct Placement(double Width, double Height, double Left, double Top, int Turn);

    internal static bool Apply(string path, Placement fit)
    {
        using var rewritten = new FileStream(path + ".sheet", FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None,
            65536, FileOptions.DeleteOnClose);
        using (var doc = PdfReader.Open(path, PdfDocumentOpenMode.Modify))
        {
            var page = doc.Pages[0];
            if (page.Rotate != 0 || page.Annotations.Count != 0) return false;
            var box = page.CropBox;
            if (box.Width <= 0 || box.Height <= 0) box = page.MediaBox;
            var media = new PdfRectangle(new XPoint(0, 0), new XPoint(fit.Width, fit.Height));
            double x = fit.Left - box.X1, y = fit.Height - fit.Top - box.Y2;
            var matrix = string.Create(CultureInfo.InvariantCulture,
                $"q 1 0 0 1 {x:0.######} {y:0.######} cm {box.X1:0.######} {box.Y1:0.######} {box.Width:0.######} {box.Height:0.######} re W n\n");
            page.Contents.PrependContent().CreateStream(Encoding.ASCII.GetBytes(matrix));
            page.Contents.AppendContent().CreateStream("\nQ\n"u8.ToArray());
            page.MediaBox = media;
            page.CropBox = media;
            doc.Save(rewritten, false);
        }
        rewritten.Position = 0;
        using var target = File.Open(path, FileMode.Truncate, FileAccess.Write, FileShare.None);
        rewritten.CopyTo(target);
        target.Flush(true);
        return true;
    }
}
