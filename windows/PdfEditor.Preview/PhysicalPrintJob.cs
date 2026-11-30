using System.Collections.Concurrent;
using System.ComponentModel;
using System.IO;
using System.Printing;
using System.Printing.Interop;
using System.Runtime.InteropServices;

namespace PdfEditor.Preview;

internal sealed record PrintMediaRun(int First, int Last, double Width, double Height);

internal sealed class PhysicalPrintJob
{
    private sealed record Packet(byte[] Pdf, IReadOnlyList<PrintMediaRun> Media, int First, TaskCompletionSource Done);
    private readonly BlockingCollection<Packet> packets = new(1);
    private readonly CancellationTokenSource cancel = new();
    private readonly TaskCompletionSource finished = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly string printer, title, duplex, color;
    private readonly int pagesPerCopy, total;
    private readonly string? output;
    private Exception? terminalError;
    internal int TotalPages => total;
    internal string Id { get; }
    internal Task Finished => finished.Task;
    internal int SpoolId => Volatile.Read(ref spoolId);
    private int spoolId;

    internal PhysicalPrintJob(string id, string printer, string title, string duplex, string color,
        int pagesPerCopy, int copies, string? testOutput = null)
    {
        if (pagesPerCopy < 1 || copies is < 1 or > 999) throw new InvalidDataException("인쇄 페이지 수 또는 부수가 잘못됐습니다.");
        Id = id; this.printer = printer; this.title = title; this.duplex = duplex; this.color = color;
        this.pagesPerCopy = pagesPerCopy; total = checked(pagesPerCopy * copies); output = testOutput;
        var thread = new Thread(Run) { IsBackground = true, Name = "DayDayPDF print" };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
    }

    internal Task AppendAsync(byte[] pdf, IReadOnlyList<PrintMediaRun> media, int first)
    {
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            if (!packets.TryAdd(new(pdf, media, first, done))) throw new InvalidOperationException("이전 페이지를 전송 중입니다.");
        }
        catch (InvalidOperationException) when (packets.IsAddingCompleted) { throw terminalError ?? new OperationCanceledException(); }
        return done.Task;
    }

    internal void Cancel()
    {
        lock (cancel) { if (!Finished.IsCompleted) cancel.Cancel(); }
    }

    private void Run()
    {
        Packet? current = null;
        IntPtr dc = IntPtr.Zero;
        bool open = false;
        Exception? failure = null;
        AbortProcedure abortProc = (_, _) => !cancel.IsCancellationRequested;
        try
        {
            var stop = cancel.Token;
            using var server = new LocalPrintServer();
            using var queues = server.GetPrintQueues(new[] { EnumeratedPrintQueueTypes.Local, EnumeratedPrintQueueTypes.Connections });
            var queue = queues.FirstOrDefault(q => q.FullName.Equals(printer, StringComparison.OrdinalIgnoreCase))
                ?? throw new InvalidOperationException("선택한 프린터를 찾을 수 없습니다.");
            using var converter = new PrintTicketConverter(queue.FullName, 1);
            var ticket = (queue.UserPrintTicket ?? queue.DefaultPrintTicket ?? new PrintTicket()).Clone();
            ticket.CopyCount = 1;
            ticket.PageScalingFactor = 100;
            ticket.Duplexing = duplex switch { "long" => Duplexing.TwoSidedLongEdge, "short" => Duplexing.TwoSidedShortEdge, _ => Duplexing.OneSided };
            ticket.OutputColor = color == "mono" ? OutputColor.Monochrome : OutputColor.Color;
            var capabilities = queue.GetPrintCapabilities(ticket);
            var mediaSizes = capabilities.PageMediaSizeCapability;
            bool twoSided = ticket.Duplexing is Duplexing.TwoSidedLongEdge or Duplexing.TwoSidedShortEdge &&
                capabilities.DuplexingCapability.Contains(ticket.Duplexing.Value);
            (double Width, double Height) stock = default;
            var modes = new Dictionary<(double, double), byte[]>();
            int completed = 0, sides = 0;
            foreach (var packet in packets.GetConsumingEnumerable(stop))
            {
                current = packet;
                stop.ThrowIfCancellationRequested();
                if (packet.First != completed + 1 || packet.Media.Count == 0)
                    throw new InvalidDataException("인쇄 페이지 순서가 맞지 않습니다.");
                using var pdf = new PrintPdf(packet.Pdf);
                if (pdf.PageCount != packet.Media[^1].Last || (long)completed + pdf.PageCount > total)
                    throw new InvalidDataException("준비된 PDF의 페이지 수가 맞지 않습니다.");
                foreach (var run in packet.Media)
                {
                    stop.ThrowIfCancellationRequested();
                    var nextStock = (run.Width, run.Height);
                    if (nextStock != stock)
                    {
                        if (!modes.TryGetValue(nextStock, out var mode))
                        {
                            double w = Math.Min(run.Width, run.Height) / .75, h = Math.Max(run.Width, run.Height) / .75;
                            ticket.PageMediaSize = mediaSizes.FirstOrDefault(s => s.Width is double x && s.Height is double y &&
                                Math.Abs(Math.Min(x,y)-w) < 2 && Math.Abs(Math.Max(x,y)-h) < 2) ?? new PageMediaSize(w,h);
                            ticket.PageOrientation = run.Width > run.Height ? PageOrientation.Landscape : PageOrientation.Portrait;
                            var valid = queue.MergeAndValidatePrintTicket(queue.DefaultPrintTicket, ticket).ValidatedPrintTicket;
                            mode = converter.ConvertPrintTicketToDevMode(valid, BaseDevModeType.UserDefault);
                            modes.Add(nextStock, mode);
                        }
                        if (dc == IntPtr.Zero) dc = CreateDC("WINSPOOL", printer, null, mode);
                        else
                        {
                            var updated = ResetDC(dc, mode);
                            if (updated == IntPtr.Zero) throw new Win32Exception();
                            dc = updated;
                        }
                        if (dc == IntPtr.Zero) throw new Win32Exception();
                        Check(SetAbortProc(dc, abortProc));
                        stock = nextStock; sides = 0;
                    }
                    if (!open)
                    {
                        var info = new DocInfo { Size = Marshal.SizeOf<DocInfo>(), Name = title, Output = output };
                        int id = StartDoc(dc, ref info);
                        Check(id); open = true; Volatile.Write(ref spoolId, id);
                    }
                    for (int page = run.First; page <= run.Last; page++)
                    {
                        stop.ThrowIfCancellationRequested();
                        if (completed > 0 && completed % pagesPerCopy == 0 && (sides & 1) != 0 && twoSided)
                        { Check(StartPage(dc)); Check(EndPage(dc)); sides++; }
                        Check(StartPage(dc));
                        pdf.Draw(page - 1, dc, color == "mono");
                        stop.ThrowIfCancellationRequested();
                        Check(EndPage(dc));
                        completed++; sides++;
                    }
                }
                if (completed == total)
                {
                    stop.ThrowIfCancellationRequested();
                    Check(EndDoc(dc)); open = false;
                    break;
                }
                packet.Done.TrySetResult(); current = null;
            }
        }
        catch (Exception error) { failure = cancel.IsCancellationRequested ? new OperationCanceledException(cancel.Token) : error; }
        finally
        {
            terminalError = failure;
            packets.CompleteAdding();
            if (open) AbortDoc(dc);
            if (dc != IntPtr.Zero) DeleteDC(dc);
            GC.KeepAlive(abortProc);
            if (current != null)
            {
                if (failure == null) current.Done.TrySetResult();
                else current.Done.TrySetException(failure);
            }
            while (packets.TryTake(out var pending)) pending.Done.TrySetException(failure ?? new OperationCanceledException());
            lock (cancel) { finished.TrySetResult(); cancel.Dispose(); }
        }
    }

    private static void Check(int result) { if (result <= 0) throw new Win32Exception(Marshal.GetLastWin32Error(), "프린터로 페이지를 전송하지 못했습니다."); }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DocInfo { public int Size; public string Name; public string? Output, DataType; public uint Flags; }
    [DllImport("gdi32", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr CreateDC(string driver, string device, string? output, byte[] mode);
    [DllImport("gdi32", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr ResetDC(IntPtr dc, byte[] mode);
    [DllImport("gdi32", CharSet=CharSet.Unicode, SetLastError=true)] private static extern int StartDoc(IntPtr dc, ref DocInfo info);
    [DllImport("gdi32", SetLastError=true)] private static extern int StartPage(IntPtr dc);
    [DllImport("gdi32", SetLastError=true)] private static extern int EndPage(IntPtr dc);
    [DllImport("gdi32", SetLastError=true)] private static extern int EndDoc(IntPtr dc);
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate bool AbortProcedure(IntPtr dc, int error);
    [DllImport("gdi32", SetLastError=true)] private static extern int SetAbortProc(IntPtr dc, AbortProcedure procedure);
    [DllImport("gdi32")] private static extern int AbortDoc(IntPtr dc);
    [DllImport("gdi32")] private static extern bool DeleteDC(IntPtr dc);
}
