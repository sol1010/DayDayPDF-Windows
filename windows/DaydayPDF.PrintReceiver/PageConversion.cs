using PdfSharp.Drawing;
using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;

namespace DaydayPDF.PrintReceiver;

internal interface IPageReplay : IDisposable
{
    void ReadFonts(Stream input, int length, byte[] mode, CancellationToken stop);
    void Page(Stream input, int length, byte[] mode, CancellationToken stop);
    void Finish(CancellationToken stop);
}

internal static class PageConversion
{
    internal static int Convert(string target, string staging, Action<Action<Stream>> readJob,
        byte[] mode, uint expected, Func<byte[], Paper> geometry, Action<int> checkComplete,
        Func<string, IPageReplay> createReplay, CancellationToken stop,
        WorkbookPictures? workbook = null)
    {
        var rejected = new Dictionary<int, Paper?>();
        int count = 0;
        stop.ThrowIfCancellationRequested();
        readJob(source =>
        {
            using var output = new FileStream(staging, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536);
            count = FastPrinter.ConvertSpool(source, output, mode, geometry, expected, stop, workbook, rejected);
            output.Flush(true);
        });
        stop.ThrowIfCancellationRequested();
        checkComplete(count);
        stop.ThrowIfCancellationRequested();
        if (rejected.Count == 0) return count;

        string replayPath = PrintStaging.New(target), merged = PrintStaging.New(target);
        try
        {
            using (var replay = createReplay(replayPath))
            {
                // A font subset needed by a later page can be declared elsewhere in the job.
                readJob(source => FastPrinter.ReadPages(source, mode, (uint)count, replay.ReadFonts, stop, ignoreModeChanges: true));
                checkComplete(count);
                stop.ThrowIfCancellationRequested();
                readJob(source => FastPrinter.ReadPages(source, mode, (uint)count, replay.Page, stop, defer: true, selected: rejected.ContainsKey));
                replay.Finish(stop);
            }
            checkComplete(count);
            if (rejected.Count == count)
                PrintStaging.Publish(replayPath, staging, stop, replace: true);
            else
            {
                Merge(staging, replayPath, merged, count, rejected, stop);
                PrintStaging.Publish(merged, staging, stop, replace: true);
            }
            return count;
        }
        finally
        {
            PrintStaging.Delete(merged);
            PrintStaging.Delete(replayPath);
        }
    }

    private static void Merge(string directPath, string replayPath, string merged, int count,
        IReadOnlyDictionary<int, Paper?> rejected, CancellationToken stop)
    {
        stop.ThrowIfCancellationRequested();
        using var direct = PdfReader.Open(directPath, PdfDocumentOpenMode.Modify);
        using var replay = PdfReader.Open(replayPath, PdfDocumentOpenMode.Import);
        if (replay.PageCount != rejected.Count || direct.PageCount != count - rejected.Count)
            throw new InvalidDataException("변환된 페이지 수가 인쇄 원본과 다릅니다.");
        for (int page = 1, next = 0; page <= count; page++)
        {
            stop.ThrowIfCancellationRequested();
            if (!rejected.TryGetValue(page, out var paper)) continue;
            var source = replay.Pages[next++];
            var inserted = direct.Pages.Insert(page - 1, source);
            if (source.Rotate != inserted.Rotate || source.MediaBox != inserted.MediaBox ||
                source.EffectiveCropBoxReadOnly != inserted.EffectiveCropBoxReadOnly)
                throw new InvalidDataException("인쇄 페이지의 크기 또는 방향이 바뀌었습니다.");
            if (paper != null) MatchPaper(inserted, paper);
            ReceiverProgress.Advanced();
        }
        if (direct.PageCount != count) throw new InvalidDataException("병합된 페이지 수가 인쇄 원본과 다릅니다.");
        using var file = new FileStream(merged, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
        direct.Save(file, closeStream: false);
        file.Flush(true);
        if (!WindowsPdfReplay.CompletePdf(file)) throw new InvalidDataException("병합된 인쇄 PDF가 완전하지 않습니다.");
    }

    private static void MatchPaper(PdfPage page, Paper paper)
    {
        var box = page.MediaBox;
        var crop = page.EffectiveCropBoxReadOnly;
        if (page.Rotate != 0 || box.X1 != 0 || box.Y1 != 0 || box.Width <= 0 || box.Height <= 0 ||
            crop.X1 > box.X1 || crop.Y1 > box.Y1 || crop.X2 < box.X2 || crop.Y2 < box.Y2) return;
        double delta = Math.Max(Math.Abs(box.Width - paper.Width), Math.Abs(box.Height - paper.Height));
        if (delta <= 0.00001 || delta > 0.25) return;
        // Windows rounds paper dimensions to printer pixels. Scale both axes with the media box.
        string sx = VectorPdf.Num(paper.Width / box.Width), sy = VectorPdf.Num(paper.Height / box.Height);
        page.Contents.PrependContent().CreateStream(System.Text.Encoding.ASCII.GetBytes($"q {sx} 0 0 {sy} 0 0 cm\n"));
        page.Contents.AppendContent().CreateStream("\nQ\n"u8.ToArray());
        page.MediaBox = new PdfRectangle(new XPoint(0, 0), new XPoint(paper.Width, paper.Height));
        page.CropBox = page.MediaBox;
    }
}
