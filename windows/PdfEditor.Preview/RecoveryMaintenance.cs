using System.IO;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace PdfEditor.Preview;

internal static class RecoveryMaintenance
{
    private const string Url = "https://app.pdfeditor.local/__recovery_maintenance";
    internal static async Task<JsonElement> RunAsync(CoreWebView2Environment environment, IntPtr parent, object request)
    {
        using var script = typeof(RecoveryMaintenance).Assembly.GetManifestResourceStream("recovery-maintenance.js")
            ?? throw new IOException("복구 저장소 관리 파일을 찾을 수 없습니다.");
        using var reader = new StreamReader(script);
        var html = Encoding.UTF8.GetBytes("<!doctype html><meta charset=utf-8><script>" + reader.ReadToEnd() + "</script>");
        var controller = await environment.CreateCoreWebView2ControllerAsync(parent);
        try
        {
            controller.IsVisible = false;
            var core = controller.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.AddWebResourceRequestedFilter(Url, CoreWebView2WebResourceContext.Document);
            core.WebResourceRequested += (_, e) => {
                if (e.Request.Uri == Url) e.Response = environment.CreateWebResourceResponse(new MemoryStream(html), 200, "OK",
                    "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline'");
            };
            var done = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
            core.NavigationStarting += (_, e) => { if (e.Uri != Url) e.Cancel = true; };
            core.WebMessageReceived += (_, e) => {
                if (e.Source != Url) return;
                using var json = JsonDocument.Parse(e.WebMessageAsJson);
                if (json.RootElement.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True)
                    done.TrySetResult(json.RootElement.Clone());
                else done.TrySetException(new IOException("복구 저장소 정리를 완료하지 못했습니다."));
            };
            core.ProcessFailed += (_, _) => done.TrySetException(new IOException("복구 저장소가 종료됐습니다."));
            core.NavigationCompleted += (_, e) => {
                if (e.IsSuccess && core.Source == Url) core.PostWebMessageAsJson(JsonSerializer.Serialize(request));
                else done.TrySetException(new IOException("복구 저장소를 열지 못했습니다."));
            };
            core.Navigate(Url);
            return await done.Task.WaitAsync(TimeSpan.FromMinutes(2));
        }
        finally { controller.Close(); }
    }
}
