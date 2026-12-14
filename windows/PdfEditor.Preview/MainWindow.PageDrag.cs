using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;

namespace PdfEditor.Preview;

public partial class MainWindow
{
    private sealed record PageDrag(TabSession Source, string Id);
    private static PageDrag? _pageDrag;
    private TabSession? _pageDragHover;

    private static void PublishPageDrag(PageDrag? drag)
    {
        _pageDrag = drag;
        foreach (MainWindow window in OpenWindows.Values)
        {
            window._pageDragHover = null;
            foreach (TabSession target in window.NativeTabs)
                if (target.ViewReady) window.SendPageDragOffer(target);
        }
    }

    private void SendPageDragOffer(TabSession target)
    {
        PageDrag? drag = _pageDrag;
        SendHostCommand(target, new { cmd = "thumbnail-drag", id = drag?.Source == target ? null : drag?.Id });
    }

    private void UpdatePageDrag(TabSession session, JsonElement message, bool begin)
    {
        if (GetInt32(message, "apiVersion") != HostApiVersion ||
            !Guid.TryParseExact(GetString(message, "id"), "D", out Guid id)) return;
        if (begin)
        {
            if (session != _activeSession || !session.ViewReady || !_onlineLease.Snapshot.CanEditCurrentDocuments) return;
            PublishPageDrag(new PageDrag(session, id.ToString("D")));
        }
        else if (_pageDrag?.Source == session && _pageDrag.Id == id.ToString("D")) PublishPageDrag(null);
    }

    private TabSession? PageDropTab(DependencyObject? element) =>
        element is not null && ItemsControl.ContainerFromElement(NativeTabsList, element) is FrameworkElement { DataContext: TabSession tab }
            ? tab : null;

    private bool CanReceivePages(TabSession target) =>
        !_closing && !_windowCloseConfirmationPending && !_closingTabs.Contains(target.Id) &&
        target.Owner == this && _onlineLease.Snapshot.CanEditCurrentDocuments;

    private bool HandlePageTabDrag(DragEventArgs e, bool drop)
    {
        PageDrag? drag = _pageDrag;
        if (drag is null || e.Data.GetDataPresent(DataFormats.FileDrop)) return false;
        TabSession? target = PageDropTab(e.OriginalSource as DependencyObject);
        if (target is null || target == drag.Source || !CanReceivePages(target)) return false;
        try
        {
            if (e.Data.GetData(DataFormats.UnicodeText) as string != "anfyPDF:pages:" + drag.Id) return false;
        }
        catch (COMException) { return false; }
        e.Effects = DragDropEffects.Copy;
        e.Handled = true;
        if (drop)
        {
            _pageDragHover = null;
            _ = DropPagesOnTabAsync(drag, target);
        }
        else if (_pageDragHover != target && _activeSession != target)
        {
            _pageDragHover = target;
            _ = HoverPageTabAsync(drag, target);
        }
        return true;
    }

    private async Task HoverPageTabAsync(PageDrag drag, TabSession target)
    {
        await Task.Delay(350);
        if (_pageDragHover != target || _pageDrag != drag) return;
        _pageDragHover = null;
        if (!CanReceivePages(target) || !IsVisible || WindowState == WindowState.Minimized ||
            !GetCursorPos(out NativePoint cursor) || !IsPointOverTabStrip(cursor.X, cursor.Y)) return;
        Point point = NativeTabsList.PointFromScreen(new Point(cursor.X, cursor.Y));
        if (PageDropTab(NativeTabsList.InputHitTest(point) as DependencyObject) != target) return;
        SelectOnlyNativeTab(target);
        ActivateSession(target);
    }

    private async Task DropPagesOnTabAsync(PageDrag drag, TabSession target)
    {
        await Task.Yield();
        if (!CanReceivePages(target)) return;
        if (_activeSession != target)
        {
            SelectOnlyNativeTab(target);
            ActivateSession(target);
        }
        var wait = Stopwatch.StartNew();
        while (!target.ViewReady || target.IsAwaitingPresentation || target.IsReadingDocument ||
               target.PendingOpenPath != null || target.RestoreFromAutosave)
        {
            if (!CanReceivePages(target) || _activeSession != target || wait.Elapsed.TotalSeconds > 40) return;
            await Task.Delay(100);
        }
        if (!CanReceivePages(target) || _activeSession != target || drag.Source.Owner is null ||
            target.StartupError is not null || target.DocPath is not null && !target.HasDocument) return;
        SendHostCommand(target, new { cmd = "thumbnail-tab-drop", id = drag.Id });
    }
}
