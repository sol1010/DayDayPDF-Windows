using System.IO;
using System.Diagnostics;
using System.Printing;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;
using DaydayPDF.Printing;

namespace PdfEditor.Preview;

public partial class MainWindow
{
    private sealed record OutputTransfer(TabSession Session, CoreWebView2SharedBuffer Buffer,
        JsonElement Options, DateTime Created);
    private readonly Dictionary<string, OutputTransfer> _outputTransfers = new();
    private CancellationTokenSource? _activePrint;
    private TabSession? _printOwner;
    private string? _printRequestId;
    private readonly Dictionary<string, string> _savedOutputPdfs = new();

    private object GetDesktopPrinters()
    {
        using var server = new LocalPrintServer();
        using var queues = server.GetPrintQueues(new[] { EnumeratedPrintQueueTypes.Local, EnumeratedPrintQueueTypes.Connections });
        string defaultName = "";
        try { using var defaultQueue = LocalPrintServer.GetDefaultPrintQueue(); defaultName = defaultQueue.FullName; } catch { }
        return queues.Select(q => new { name = q.FullName, isDefault = q.FullName == defaultName,
            isPdf = q.QueueDriver?.Name == "Microsoft Print To PDF" || PrintInbox.IsDaydayPrinter(q.FullName, q.QueueDriver?.Name, q.QueuePort?.Name, q.Comment) }).ToArray();
    }

    private static object? GetPrintableSheet(string printer, double width, double height)
    {
        if (!double.IsFinite(width) || !double.IsFinite(height) || width <= 0 || height <= 0) return null;
        using var server = new LocalPrintServer();
        using var queues = server.GetPrintQueues(new[] { EnumeratedPrintQueueTypes.Local, EnumeratedPrintQueueTypes.Connections });
        var queue = queues.FirstOrDefault(q => q.FullName == printer);
        if (queue == null) return null;
        var ticket = queue.UserPrintTicket ?? queue.DefaultPrintTicket;
        if (ticket == null) return null;
        var request = ticket.Clone();
        double shortSide = Math.Min(width, height) / .75, longSide = Math.Max(width, height) / .75;
        var media = queue.GetPrintCapabilities(ticket).PageMediaSizeCapability.FirstOrDefault(s =>
            s.Width is double w && s.Height is double h &&
            Math.Abs(Math.Min(w, h) - shortSide) < 2 && Math.Abs(Math.Max(w, h) - longSide) < 2);
        request.PageMediaSize = media ?? new PageMediaSize(shortSide, longSide);
        request.PageOrientation = width > height ? PageOrientation.Landscape : PageOrientation.Portrait;
        var valid = queue.MergeAndValidatePrintTicket(ticket, request).ValidatedPrintTicket;
        var caps = queue.GetPrintCapabilities(valid);
        if (caps.OrientedPageMediaWidth is not double wSheet || caps.OrientedPageMediaHeight is not double hSheet ||
            caps.PageImageableArea is not { } area || !(wSheet > 0 && hSheet > 0)) return null;
        double left = Math.Max(0, area.OriginWidth), top = Math.Max(0, area.OriginHeight);
        double usableWidth = Math.Min(area.ExtentWidth, wSheet - left), usableHeight = Math.Min(area.ExtentHeight, hSheet - top);
        if (!(usableWidth > 0 && usableHeight > 0)) return null;
        return new { width = Math.Abs(wSheet * .75 - width) < 1 ? width : wSheet * .75,
            height = Math.Abs(hSheet * .75 - height) < 1 ? height : hSheet * .75, x = left * .75, top = top * .75,
            usableWidth = usableWidth * .75, usableHeight = usableHeight * .75 };
    }

    private void BeginOutputTransfer(TabSession session, JsonElement root)
    {
        string requestId = GetString(root, "requestId") ?? "";
        try
        {
            foreach (var pair in _outputTransfers.ToArray())
                if (pair.Value.Created < DateTime.UtcNow.AddMinutes(-5) || pair.Value.Session.WebView is null)
                { pair.Value.Buffer.Close(); _outputTransfers.Remove(pair.Key); }
            long size = GetInt64(root, "size");
            if (_environment is null || session.WebView is null || requestId.Length is < 1 or > 100 ||
                size <= 0 || size > 512L * 1024 * 1024 || _outputTransfers.Count >= 4 ||
                _outputTransfers.ContainsKey(requestId)) throw new InvalidOperationException("출력 데이터를 받을 수 없습니다.");
            string operation = GetString(root, "operation") ?? "";
            if (operation is not ("print" or "save-copy")) throw new InvalidOperationException("지원하지 않는 출력 작업입니다.");
            var buffer = _environment.CreateSharedBuffer((ulong)size);
            _outputTransfers.Add(requestId, new(session, buffer, root.Clone(), DateTime.UtcNow));
            session.WebView.PostSharedBufferToScript(buffer, CoreWebView2SharedBufferAccess.ReadWrite,
                JsonSerializer.Serialize(new { cmd = "output-buffer", requestId, size }));
        }
        catch (Exception error)
        { SendHostCommand(session, new { cmd = "output-result", requestId, ok = false, error = error.Message }); }
    }

    private async Task CompleteOutputTransferAsync(TabSession session, string requestId)
    {
        if (!_outputTransfers.TryGetValue(requestId, out var transfer) || transfer.Session != session) return;
        _outputTransfers.Remove(requestId);
        try
        {
            if (GetString(transfer.Options, "operation") == "print")
            {
                var saved = await PrintDesktopPdfAsync(transfer.Buffer, transfer.Options, session, requestId);
                if (saved?.OpenInDaydayPdf == true) await OpenPathsAsync(new[] { saved.Path });
                SendHostCommand(session, new { cmd = "output-result", requestId, ok = true,
                    savedPdf = saved is not null && !PrintInbox.Contains(saved.Path),
                    openedPdf = saved?.OpenInDaydayPdf == true });
                return;
            }
            else
            {
                string name = Path.GetFileName(GetString(transfer.Options, "name") ?? "document.pdf");
                string extension = Path.GetExtension(name).ToLowerInvariant();
                if (!new[] { ".pdf", ".pptx", ".docx", ".xlsx", ".hwp", ".hwpx", ".png", ".jpg", ".webp", ".zip" }.Contains(extension))
                    throw new InvalidOperationException("지원하지 않는 저장 형식입니다.");
                var dialog = new SaveFileDialog { FileName = name, DefaultExt = extension,
                    AddExtension = true, OverwritePrompt = true, Filter = $"{extension[1..].ToUpperInvariant()} 파일|*{extension}" };
                if (dialog.ShowDialog(this) != true)
                { SendHostCommand(session, new { cmd = "output-result", requestId, ok = false, canceled = true }); return; }
                if (TabRegistry.All.Values.Any(tab => PathsEqual(tab.DocPath, dialog.FileName)))
                    throw new IOException("편집 중인 원본과 다른 이름으로 저장하세요.");
                await WriteSharedBufferAtomicallyAsync(transfer.Buffer, dialog.FileName);
                if (extension == ".pdf")
                {
                    if (_savedOutputPdfs.Count >= 24) _savedOutputPdfs.Remove(_savedOutputPdfs.Keys.First());
                    _savedOutputPdfs[requestId] = dialog.FileName;
                }
            }
            SendHostCommand(session, new { cmd = "output-result", requestId, ok = true });
        }
        catch (OperationCanceledException error)
        { SendHostCommand(session, new { cmd = "output-result", requestId, ok = false, canceled = true, submitted = error.Data.Contains("submitted") }); }
        catch (Exception error)
        { SendHostCommand(session, new { cmd = "output-result", requestId, ok = false, error = error.Message }); }
        finally { transfer.Buffer.Close(); }
    }

    private static async Task ReleasePrintJobAsync(TabSession session, PhysicalPrintJob job)
    {
        await job.Finished;
        if (session.PrintJob == job) session.PrintJob = null;
    }

    private void CancelOutput(TabSession session, string id)
    {
        if (session.PrintJob is { } job && job.Id == id) job.Cancel();
        else if (_printOwner == session && _printRequestId == id) _activePrint?.Cancel();
        else if (_outputTransfers.TryGetValue(id, out var transfer) && transfer.Session == session &&
                 GetString(transfer.Options, "operation") == "print")
        {
            _outputTransfers.Remove(id);
            transfer.Buffer.Close();
            SendHostCommand(session, new { cmd = "output-result", requestId = id, ok = false, canceled = true });
        }
    }

    private async Task<PdfPrintSaveDialog.Selection?> PrintDesktopPdfAsync(CoreWebView2SharedBuffer buffer, JsonElement options,
        TabSession session, string requestId)
    {
        if (GetString(options, "streamId") is { } streamId)
        {
            if (!Guid.TryParseExact(streamId, "D", out _)) throw new InvalidDataException("인쇄 작업 번호가 잘못됐습니다.");
            int first = GetInt32(options, "streamFirst"), perCopy = GetInt32(options, "pagesPerCopy");
            int copiesInJob = GetInt32(options, "copies");
            string device = GetString(options, "printer") ?? "";
            var media = ReadPrintMedia(options);
            var job = session.PrintJob;
            if (job == null || job.Finished.IsCompleted)
            {
                if (first != 1) throw new InvalidOperationException("인쇄 작업이 종료됐습니다.");
                job = new PhysicalPrintJob(streamId, device, PrintFileName(GetString(options, "name")),
                    GetString(options, "duplex") ?? "", GetString(options, "color") ?? "", perCopy, copiesInJob);
                session.PrintJob = job;
                _ = ReleasePrintJobAsync(session, job);
            }
            if (job.Id != streamId) throw new InvalidOperationException("다른 인쇄 작업이 진행 중입니다.");
            try
            {
                var bytes = GC.AllocateUninitializedArray<byte>(checked((int)buffer.Size));
                using (var source = buffer.OpenStream()) source.ReadExactly(bytes);
                SendHostCommand(session, new { cmd = "output-progress", requestId, canCancel = true, message = "프린터 전송 중 · Esc로 취소" });
                await job.AppendAsync(bytes, media, first);
                if (first + (long)media[^1].Last - 1 == job.TotalPages) await job.Finished;
            }
            catch { job.Cancel(); await job.Finished; throw; }
            finally { if (job.Finished.IsCompleted && session.PrintJob == job) session.PrintJob = null; }
            return null;
        }
        if (_activePrint is not null || _environment is null) throw new InvalidOperationException("다른 인쇄 작업이 진행 중입니다.");
        string printer = GetString(options, "printer") ?? "";
        bool pdfPrinter, daydayPrinter;
        using (var server = new LocalPrintServer())
        using (var queues = server.GetPrintQueues(new[] { EnumeratedPrintQueueTypes.Local, EnumeratedPrintQueueTypes.Connections }))
        {
            var queue = queues.FirstOrDefault(q => q.FullName == printer)
                ?? throw new InvalidOperationException("선택한 프린터를 찾을 수 없습니다.");
            daydayPrinter = PrintInbox.IsDaydayPrinter(queue.FullName, queue.QueueDriver?.Name, queue.QueuePort?.Name, queue.Comment);
            pdfPrinter = daydayPrinter || queue.QueueDriver?.Name == "Microsoft Print To PDF";
        }
        int copies = GetInt32(options, "copies");
        if (copies is < 1 or > 999) throw new InvalidOperationException("인쇄 매수는 1~999 사이로 입력하세요.");
        using (var source = buffer.OpenStream())
        {
            byte[] signature = new byte[5];
            source.ReadExactly(signature);
            if (Encoding.ASCII.GetString(signature) != "%PDF-") throw new InvalidDataException("올바른 PDF 인쇄 데이터가 아닙니다.");
        }
        using var cancel = new CancellationTokenSource();
        _activePrint = cancel;
        _printOwner = session;
        _printRequestId = requestId;
        void Progress(bool canCancel, string message) => SendHostCommand(session,
            new { cmd = "output-progress", requestId, canCancel, message });
        try
        {
            PdfPrintSaveDialog.Selection? selection = null;
            if (pdfPrinter)
            {
                string name = Path.GetFileName(GetString(options, "name") ?? "document.pdf");
                selection = daydayPrinter
                    ? new PdfPrintSaveDialog.Selection(PrintInbox.NewPath(name), true)
                    : PdfPrintSaveDialog.Show(this, name) ?? throw new OperationCanceledException();
                RequireSafePrintedPdfPath(selection.Path);
                Progress(true, "PDF 저장 중 · Esc로 취소");
                await WriteSharedBufferAtomicallyAsync(buffer, selection.Path, cancel.Token);
                return selection;
            }
            await RenderDesktopPrintAsync(_environment, buffer, options, printer, cancel.Token, Progress);
            return selection;
        }
        finally { _activePrint = null; _printOwner = null; _printRequestId = null; }
    }

    private static void RequireSafePrintedPdfPath(string path)
    {
        if (!Path.GetExtension(path).Equals(".pdf", StringComparison.OrdinalIgnoreCase))
            throw new IOException("PDF 확장자로 저장하세요.");
        if (TabRegistry.All.Values.Any(tab => PathsEqual(tab.DocPath, path)))
            throw new IOException("편집 중인 원본과 다른 이름으로 저장하세요.");
    }

    private static string PrintFileName(string? name)
    {
        string stem = Path.GetFileNameWithoutExtension(Path.GetFileName(name ?? ""));
        stem = string.Concat(stem.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c)).Trim().TrimEnd('.');
        if (stem.Length > 110) stem = stem[..(char.IsHighSurrogate(stem[109]) ? 109 : 110)].TrimEnd();
        if (string.IsNullOrWhiteSpace(stem)) stem = "인쇄 문서";
        string first = stem.Split('.')[0].ToUpperInvariant();
        if (first is "AUX" or "NUL" or "CON" or "PRN" ||
            ((first.StartsWith("COM") || first.StartsWith("LPT")) && first.Length == 4)) stem = "_" + stem;
        return stem + ".pdf";
    }

    private static List<PrintMediaRun> ReadPrintMedia(JsonElement options)
    {
        int count = GetInt32(options, "pageCount");
        var runs = new List<PrintMediaRun>();
        if (!options.TryGetProperty("mediaRuns", out var media) || media.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("인쇄 용지 정보가 없습니다.");
        int next = 1;
        foreach (var row in media.EnumerateArray())
        {
            int first = GetInt32(row, "first"), last = GetInt32(row, "last");
            double width = row.GetProperty("width").GetDouble(), height = row.GetProperty("height").GetDouble();
            if (first != next || last < first || last > count || !double.IsFinite(width) || !double.IsFinite(height) ||
                width <= 0 || height <= 0) throw new InvalidDataException("인쇄 용지 정보를 확인하세요.");
            runs.Add(new(first, last, width, height));
            next = checked(last + 1);
        }
        if (runs.Count == 0 || runs[^1].Last != count) throw new InvalidDataException("인쇄 페이지 수를 확인하세요.");
        return runs;
    }

    private static async Task RenderDesktopPrintAsync(CoreWebView2Environment environment, CoreWebView2SharedBuffer buffer, JsonElement options, string printer,
        CancellationToken token, Action<bool, string> progress)
    {
        var media = ReadPrintMedia(options);
        int copies = GetInt32(options, "copies"), count = media[^1].Last;
        var job = new PhysicalPrintJob(Guid.NewGuid().ToString(), printer, PrintFileName(GetString(options, "name")),
            GetString(options, "duplex") ?? "", GetString(options, "color") ?? "", count, copies);
        using var cancellation = token.Register(job.Cancel);
        try
        {
            var bytes = GC.AllocateUninitializedArray<byte>(checked((int)buffer.Size));
            using (var source = buffer.OpenStream()) source.ReadExactly(bytes);
            progress(true, "프린터 전송 중 · Esc로 취소");
            for (int copy = 0; copy < copies; copy++)
            {
                token.ThrowIfCancellationRequested();
                await job.AppendAsync(bytes, media, checked(copy * count + 1));
            }
        }
        catch (OperationCanceledException error)
        {
            if (job.SpoolId > 0) error.Data["submitted"] = true;
            throw;
        }
        finally { job.Cancel(); await job.Finished; }
    }

    internal static async Task<CoreWebView2PrintStatus> WaitForPrintSubmissionAsync(
        Task<CoreWebView2PrintStatus> submission, CancellationToken token)
    {
        try { return await submission.WaitAsync(token); }
        catch (OperationCanceledException error) when (token.IsCancellationRequested)
        {
            error.Data["submitted"] = true;
            _ = submission.ContinueWith(task => { _ = task.Exception; }, CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            throw;
        }
    }

    internal static async Task WaitForDesktopPrintReadyAsync(CoreWebView2 core,
        CoreWebView2Environment environment, string jobDirectory, CancellationToken token = default)
    {
        string probePath = Path.Combine(jobDirectory, Guid.NewGuid().ToString("N") + ".probe.pdf");
        var probe = environment.CreatePrintSettings();
        probe.PageRanges = "1";
        probe.ShouldPrintBackgrounds = true;
        probe.ShouldPrintHeaderAndFooter = false;
        var watch = Stopwatch.StartNew();
        var limit = TimeSpan.FromSeconds(60);
        try
        {
            while (watch.Elapsed < limit)
            {
                token.ThrowIfCancellationRequested();
                TimeSpan remaining = limit - watch.Elapsed;
                if (remaining <= TimeSpan.Zero) break;
                if (await core.PrintToPdfAsync(probePath, probe).WaitAsync(remaining, token)) return;
                await Task.Delay(250, token);
            }
            throw new TimeoutException();
        }
        catch (TimeoutException error)
        {
            throw new IOException("PDF 인쇄 엔진의 준비 시간이 초과되었습니다. 문서를 다시 연 뒤 시도하세요.", error);
        }
        finally
        {
            try { File.Delete(probePath); } catch { }
        }
    }
}
