using System.IO;
using System.Windows.Media;

namespace PdfEditor.Preview;

internal sealed record StartupTheme(string Name, bool Glass)
{
    private static string CachePath => Path.Combine(DesktopRecoveryStore.DataFolder, "startup-theme.txt");
    private static string? _saved;
    internal static StartupTheme Current { get; private set; } = new("dark", true);

    internal Color Background => (Name, Glass) switch
    {
        ("white", _) => Colors.White,
        ("black", _) => Colors.Black,
        ("light", true) => Color.FromRgb(0xED, 0xF0, 0xF2),
        ("light", false) => Color.FromRgb(0xE8, 0xEA, 0xED),
        ("dark", true) => Color.FromRgb(0x17, 0x1B, 0x22),
        _ => Color.FromRgb(0x1E, 0x22, 0x27)
    };

    internal static async Task RestoreAsync()
    {
        try
        {
            if (File.Exists(CachePath))
            {
                var key = File.ReadAllText(CachePath).Trim();
                if (key is "white" or "light" or "dark" or "black" or "white-glass" or "light-glass" or "dark-glass" or "black-glass")
                {
                    _saved = key;
                    Current = new(key.Split('-')[0], key.EndsWith("-glass", StringComparison.Ordinal));
                    return;
                }
            }
            if (!Directory.Exists(Path.Combine(DesktopRecoveryStore.DataFolder, "WebView2", "EBWebView", "Default", "Local Storage"))) return;
            var migration = ReadPreviousThemeAsync();
            var previous = await migration.WaitAsync(TimeSpan.FromSeconds(4));
            Remember(previous.Name, previous.Glass);
        }
        catch (Exception e) { System.Diagnostics.Trace.WriteLine(e.Message); }
    }

    private static async Task<StartupTheme> ReadPreviousThemeAsync()
    {
        var environment = await BrowserRuntime.GetEnvironmentAsync();
        var result = await RecoveryMaintenance.RunAsync(environment, MainWindow.EnsureControllerParkingHostHandle(), new { mode = "startup-theme" });
        string? theme = result.GetProperty("theme").GetString();
        return theme == "glass" ? new("light", true)
            : new(theme is "white" or "light" or "black" ? theme : "dark", result.GetProperty("glass").GetBoolean());
    }

    internal static void Remember(string theme, bool glass)
    {
        Current = new(theme, glass);
        string key = Current.Glass ? theme + "-glass" : theme;
        if (_saved == key) return;
        try
        {
            Directory.CreateDirectory(DesktopRecoveryStore.DataFolder);
            File.WriteAllText(CachePath + ".tmp", key);
            File.Move(CachePath + ".tmp", CachePath, true);
            _saved = key;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { System.Diagnostics.Trace.WriteLine(e.Message); }
    }
}
