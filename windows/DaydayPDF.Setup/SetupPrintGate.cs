using System.IO;
using System.Printing;

namespace DaydayPDF.Setup;

internal static class SetupPrintGate
{
    internal static bool NeedsQueueCheck(bool configured, bool stoppingReceiver) => !configured || stoppingReceiver;

    internal static bool Blocks(PrintJobStatus status, bool preserveQueue)
    {
        const PrintJobStatus finished = PrintJobStatus.Completed | PrintJobStatus.Deleted;
        return !preserveQueue || (status & finished) == 0 || (status & ~(finished | PrintJobStatus.Retained)) != 0;
    }

    internal static string Describe(PrintJobStatus status)
    {
        if ((status & (PrintJobStatus.Error | PrintJobStatus.Blocked | PrintJobStatus.Offline | PrintJobStatus.UserIntervention | PrintJobStatus.PaperOut)) != 0) return "오류 또는 사용자 확인 필요";
        if (status.HasFlag(PrintJobStatus.Paused)) return "일시 중지";
        if (status.HasFlag(PrintJobStatus.Deleting)) return "취소 처리 중";
        if (status.HasFlag(PrintJobStatus.Spooling)) return "인쇄 준비 중";
        if (status.HasFlag(PrintJobStatus.Printing)) return "인쇄 중";
        if (status.HasFlag(PrintJobStatus.Printed)) return "인쇄 데이터 수신·처리 대기";
        if ((status & (PrintJobStatus.Retained | PrintJobStatus.Completed | PrintJobStatus.Deleted)) != 0) return "대기열에 보관된 작업";
        return "대기 중";
    }

    internal static void Wait(Func<string?> pending, Action<string>? report, CancellationToken cancel, int interval = 1000)
    {
        string? previous = null;
        while (true)
        {
            cancel.ThrowIfCancellationRequested();
            string? reason = pending();
            if (reason is null) break;
            if (report is null) throw new IOException(reason);
            if (reason != previous) report(reason + "\n해결되면 설치를 자동으로 계속합니다.");
            previous = reason;
            cancel.WaitHandle.WaitOne(interval);
        }
        cancel.ThrowIfCancellationRequested();
        report?.Invoke("설치 중…");
    }
}
