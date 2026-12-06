using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Win32;
using DaydayPDF.Printing;
using System.Printing;

namespace DaydayPDF.Setup;

internal static class Program
{
    private const string Product = "anfyPDF";
    private const string InstallFolder = "DaydayPDF";
    private const string UninstallKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\DaydayPDF";
    private const string ProgId = "DaydayPDF.Document";
    private static readonly string InstallRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", InstallFolder);
    private static readonly string Executable = Path.Combine(InstallRoot, "DaydayPDF.exe");
    private static readonly string SetupPath = Path.Combine(InstallRoot, "DaydayPDF.Setup.exe");
    private static readonly string ReceiverPath = Path.Combine(InstallRoot, "DaydayPDF.PrintReceiver.exe");
    private static readonly string PdfIconPath = Path.Combine(InstallRoot, "pdf.ico");
    private static readonly string Marker = Path.Combine(InstallRoot, "installed-by-daydaypdf.txt");
    private static readonly string Version = Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "Preview";

    private static bool IsLegacyQueue(PrintQueue queue)
    {
        var match = System.Text.RegularExpressions.Regex.Match(queue.Name, @"^DaydayPDF \(([a-zA-Z0-9]+) 고속\)$");
        return match.Success && queue.Comment == $"DaydayPDF installed printer - {match.Groups[1].Value} EMF"
            && queue.QueuePort.Name == "NUL:" && queue.QueueDriver.Name == "MS Publisher Color Printer";
    }

    [STAThread]
    public static int Main(string[] args)
    {
        if (args is [NativePortMonitor.Register] or [NativePortMonitor.Remove] or ["--update-port"])
        {
            try
            {
                if (args[0] == "--update-port")
                {
                    using var setupLock = AcquireSetupLock();
                    RequireOwnedDirectory();
                    if (!File.Exists(Marker)) throw new IOException("anfyPDF 설치 정보를 찾을 수 없습니다.");
                    NativePortMonitor.Ensure(false);
                    RunPrinterScript(false);
                }
                else NativePortMonitor.Apply(args[0] == NativePortMonitor.Remove);
                return 0;
            }
            catch (Exception error)
            {
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "DaydayPDF-setup-error.txt"), error.ToString());
                return error is System.ComponentModel.Win32Exception w && w.NativeErrorCode != 0 ? w.NativeErrorCode : 1;
            }
        }
        if (args is ["--apply-after-exit" or "--manual-after-exit", var pid] && int.TryParse(pid, out var parent) && parent > 0)
        {
            bool manual = args[0] == "--manual-after-exit";
            try
            {
                Process? editor;
                try { editor = Process.GetProcessById(parent); } catch (ArgumentException) { editor = null; }
                using (editor)
                {
                    try
                    {
                        if (editor is not null && !editor.HasExited &&
                            (!string.Equals(editor.MainModule?.FileName, Executable, StringComparison.OrdinalIgnoreCase) || !editor.WaitForExit(60000))) return 1;
                    }
                    catch (InvalidOperationException) when (editor?.HasExited == true) { }
                    catch (System.ComponentModel.Win32Exception) when (editor?.HasExited == true) { }
                }
                if (!manual && !Equals(Registry.GetValue(@"HKEY_CURRENT_USER\Software\DaydayPDF\Updates", "Automatic", 0), 1)) return 0;
                if (!File.Exists(Marker) || !File.Exists(Executable)) return 0;
                if (new System.Version(FileVersionInfo.GetVersionInfo(Executable).FileVersion!) >= typeof(Program).Assembly.GetName().Version!) return 0;
                ShowUpdateProgress();
                if (!manual) RecordAutoInstall("LastAutoInstalledVersion");
                if (manual) Process.Start(new ProcessStartInfo(Executable) { UseShellExecute = false })?.Dispose();
                return 0;
            }
            catch (Exception error)
            {
                if (!manual) RecordAutoInstall("LastAutoFailedVersion");
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "DaydayPDF-setup-error.txt"), error.Message);
                if (manual) MessageBox.Show("업데이트를 완료하지 못했습니다.\n" + error.Message, Product, MessageBoxButton.OK, MessageBoxImage.Warning);
                return 1;
            }
        }
        bool uninstall = args.Contains("--uninstall");
        if (args.Contains("--silent"))
        {
            try { if (uninstall) Uninstall(); else Install(); return 0; }
            catch (Exception error) { File.WriteAllText(Path.Combine(Path.GetTempPath(), "DaydayPDF-setup-error.txt"), error.ToString()); return 1; }
        }
        var app = new Application();
        var window = new Window { Title = Product + (uninstall ? " 제거" : " 설치"), Width = 510, Height = 335,
            ResizeMode = ResizeMode.NoResize, WindowStartupLocation = WindowStartupLocation.CenterScreen };
        var panel = new StackPanel { Margin = new Thickness(28) };
        panel.Children.Add(new TextBlock { Text = Product + " · " + Version, FontSize = 22, FontWeight = FontWeights.SemiBold });
        var status = new TextBlock { Margin = new Thickness(0, 18, 0, 18), TextWrapping = TextWrapping.Wrap,
            Text = uninstall ? "PC 프로그램과 설치 시 추가한 anfyPDF 프린터를 제거합니다. 저장한 PDF와 편집기 복구 데이터는 유지됩니다."
            : "PC 편집기와 anfyPDF 가상 프린터를 설치합니다.\n다른 프로그램에서 anfyPDF로 출력하면 저장 창 없이 편집기에서 열립니다. 인쇄 수신기는 Windows 로그인 시 백그라운드에서 시작합니다.\n\n설치 위치: " + InstallRoot };
        panel.Children.Add(status);
        var button = new Button { Content = uninstall ? "제거" : "설치 및 업데이트", Height = 38 };
        bool completed = false, working = false;
        using var cancel = new CancellationTokenSource();
        window.Closing += (_, e) => {
            if (!working) return;
            e.Cancel = true;
            cancel.Cancel();
        };
        button.Click += async (_, _) => {
            if (completed) { window.Close(); return; }
            working = true; button.IsEnabled = false; status.Text = uninstall ? "제거 중…" : "설치 중…";
            try {
                await Task.Run(() => { if (uninstall) Uninstall(); else Install(text => window.Dispatcher.Invoke(() => { status.Text = text; }), cancel.Token); });
                status.Text = uninstall ? "제거했습니다. 이 창을 닫으면 설치 프로그램 파일도 삭제됩니다."
                    : "설치했습니다. 시작 메뉴에서 anfyPDF를 실행할 수 있습니다.";
                button.Content = "닫기"; button.IsEnabled = true;
                completed = true;
            } catch (OperationCanceledException) when (cancel.IsCancellationRequested) {
            } catch (Exception error) {
                status.Text = "완료하지 못했습니다.\n" + error.Message; button.IsEnabled = true;
            } finally {
                working = false;
                if (cancel.IsCancellationRequested) window.Close();
            }
        };
        panel.Children.Add(button); window.Content = panel;
        app.Run(window); return 0;
    }

    private static void ShowUpdateProgress()
    {
        var window = new Window {
            Title = Product + " 업데이트", Width = 360, SizeToContent = SizeToContent.Height,
            ResizeMode = ResizeMode.NoResize, ShowActivated = false, WindowStartupLocation = WindowStartupLocation.CenterScreen
        };
        var panel = new StackPanel { Margin = new Thickness(22) };
        panel.Children.Add(new TextBlock { Text = Product + " 업데이트 중", FontSize = 18, FontWeight = FontWeights.SemiBold });
        var status = new TextBlock { Text = "설치 파일 확인 중…", Margin = new Thickness(0, 10, 0, 14) };
        panel.Children.Add(status);
        panel.Children.Add(new ProgressBar { IsIndeterminate = true, Height = 4 });
        window.Content = panel;
        bool finished = false;
        Exception? failure = null;
        window.Closing += (_, e) => e.Cancel = !finished;
        window.Loaded += async (_, _) => {
            try { await Task.Run(() => Install(text => window.Dispatcher.Invoke(() => { status.Text = text; }), waitForPending: false)); }
            catch (Exception error) { failure = error; }
            finally { finished = true; window.Close(); }
        };
        new Application().Run(window);
        if (failure is not null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
    }

    private static Mutex AcquireSetupLock()
    {
        var mutex = new Mutex(false, @"Local\DayDayPDF.Setup." + PrintInbox.UserKey, out bool acquired);
        if (acquired) return mutex;
        mutex.Dispose();
        throw new IOException("다른 설치 작업이 진행 중입니다.");
    }

    private static void RequireOwnedDirectory()
    {
        string expected = Path.GetFullPath(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", InstallFolder));
        if (!Path.GetFullPath(InstallRoot).Equals(expected, StringComparison.OrdinalIgnoreCase)) throw new IOException("설치 경로가 올바르지 않습니다.");
        if (Directory.Exists(InstallRoot) && new DirectoryInfo(InstallRoot).Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new IOException("연결된 폴더에는 설치할 수 없습니다.");
        if (Directory.Exists(InstallRoot) && Directory.EnumerateFileSystemEntries(InstallRoot).Any() &&
            (!File.Exists(Marker) || File.ReadAllText(Marker) != "DaydayPDF.Setup.v1"))
            throw new IOException("설치 폴더에 다른 파일이 있습니다. 기존 폴더를 확인하세요.");
    }

    private static bool InstalledMatches(string path, Stream payload)
    {
        if (!payload.CanSeek || !File.Exists(path)) return false;
        using var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        if (file.Length != payload.Length) return false;
        try { return System.Security.Cryptography.SHA256.HashData(file).AsSpan().SequenceEqual(System.Security.Cryptography.SHA256.HashData(payload)); }
        finally { payload.Position = 0; }
    }

    private static bool ReceiverRunning()
    {
        var processes = Process.GetProcessesByName("DaydayPDF.PrintReceiver");
        try { return processes.Length != 0; }
        finally { foreach (var process in processes) process.Dispose(); }
    }

    private static string? PendingSetupWork(bool inspectJobs, bool preserveQueue, bool updateEditor)
    {
        if (inspectJobs)
        {
            using var server = new LocalPrintServer();
            using var queues = server.GetPrintQueues();
            foreach (var queue in queues)
            {
                if (!queue.Name.Equals(Product, StringComparison.OrdinalIgnoreCase) && !(queue.Name.Equals(InstallFolder, StringComparison.OrdinalIgnoreCase) && PrintInbox.IsDaydayPrinter(queue.Name, queue.QueueDriver.Name, queue.QueuePort.Name, queue.Comment)) && !IsLegacyQueue(queue)) continue;
                using var jobs = queue.GetPrintJobInfoCollection();
                foreach (var job in jobs)
                {
                    var status = job.JobStatus;
                    if (SetupPrintGate.Blocks(status, preserveQueue))
                        return $"{queue.Name} 작업 {job.JobIdentifier} · {SetupPrintGate.Describe(status)}";
                }
            }
        }
        if (updateEditor && File.Exists(Executable))
        {
            try { using var file = File.Open(Executable, FileMode.Open, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException error) when ((error.HResult & 0xffff) is 32 or 33)
            { return "편집기를 사용 중입니다. 열린 PDF를 저장하고 anfyPDF를 종료해 주세요."; }
        }
        return null;
    }

    private static void RecordAutoInstall(string value)
    {
        try { Registry.SetValue(@"HKEY_CURRENT_USER\Software\DaydayPDF\Updates", value, typeof(Program).Assembly.GetName().Version!.ToString()); }
        catch (UnauthorizedAccessException) { } catch (System.Security.SecurityException) { } catch (IOException) { }
    }

    private static void Install(Action<string>? report = null, CancellationToken cancel = default, bool waitForPending = true)
    {
        using var lockFile = AcquireSetupLock();
        RequireOwnedDirectory();
        using Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("DaydayPDF.exe")
            ?? throw new IOException("설치 파일에 PC 프로그램이 없습니다.");
        using Stream pdfIcon = Assembly.GetExecutingAssembly().GetManifestResourceStream("DaydayPDF.pdf.ico")
            ?? throw new IOException("PDF 파일 아이콘이 없습니다.");
        Directory.CreateDirectory(InstallRoot);
        using Stream receiver = Assembly.GetExecutingAssembly().GetManifestResourceStream("DaydayPDF.PrintReceiver.exe")
            ?? throw new IOException("인쇄 수신기 파일이 없습니다.");
        bool updateEditor = !InstalledMatches(Executable, payload), replacedEditor = false;
        bool updateReceiver = !InstalledMatches(ReceiverPath, receiver);
        bool configured = RunPrinterScript(false, checkOnly: true);
        bool stopReceiver = false, replacedReceiver = false;
        string? Pending()
        {
            stopReceiver = updateReceiver && ReceiverRunning();
            return PendingSetupWork(SetupPrintGate.NeedsQueueCheck(configured, stopReceiver), configured, updateEditor);
        }
        var waitStatus = waitForPending ? report : null;
        SetupPrintGate.Wait(Pending, waitStatus, cancel);
        string staging = Path.Combine(InstallRoot, "DaydayPDF.new");
        string backup = Path.Combine(InstallRoot, "DaydayPDF.previous");
        string receiverBackup = ReceiverPath + ".previous", receiverStaging = ReceiverPath + ".new";
        bool hadReceiver = File.Exists(ReceiverPath);
        string iconBackup = PdfIconPath + ".previous";
        bool hadPdfIcon = File.Exists(PdfIconPath);
        report?.Invoke("프린터 구성 확인 중…");
        NativePortMonitor.Ensure(false);
        if (!configured) SetupPrintGate.Wait(Pending, waitStatus, cancel);
        cancel.ThrowIfCancellationRequested();
        if (stopReceiver) StopReceiver();
        try
        {
            if (updateEditor)
            {
                report?.Invoke("편집기 업데이트 중…");
                using (var destination = new FileStream(staging, FileMode.Create, FileAccess.Write, FileShare.None)) payload.CopyTo(destination);
                if (File.Exists(Executable)) { File.Replace(staging, Executable, backup, true); replacedEditor = true; }
                else File.Move(staging, Executable);
            }
            File.WriteAllText(Marker, "DaydayPDF.Setup.v1");
            if (updateReceiver)
            {
                report?.Invoke("인쇄 수신기 업데이트 중…");
                using (var destination = File.Create(receiverStaging)) receiver.CopyTo(destination);
                if (hadReceiver) File.Replace(receiverStaging, ReceiverPath, receiverBackup, true);
                else File.Move(receiverStaging, ReceiverPath);
                replacedReceiver = true;
            }
            report?.Invoke("설치 마무리 중…");
            if (hadPdfIcon) File.Copy(PdfIconPath, iconBackup, true);
            using (var destination = File.Create(PdfIconPath)) pdfIcon.CopyTo(destination);
            StartReceiver();
            string self = Environment.ProcessPath ?? throw new IOException("설치 프로그램 경로를 찾지 못했습니다.");
            if (!self.Equals(SetupPath, StringComparison.OrdinalIgnoreCase)) File.Copy(self, SetupPath, true);
            RegisterApplication();
            CreateShortcut();
            if (!configured) RunPrinterScript(false);
            File.Delete(backup);
            File.Delete(receiverBackup);
            File.Delete(iconBackup);
        }
        catch
        {
            if (replacedReceiver) {
                StopReceiver();
                if (hadReceiver) File.Move(receiverBackup, ReceiverPath, true);
                else File.Delete(ReceiverPath);
            }
            if (replacedEditor && File.Exists(backup)) File.Move(backup, Executable, true);
            if (File.Exists(iconBackup)) File.Move(iconBackup, PdfIconPath, true);
            else if (!hadPdfIcon) File.Delete(PdfIconPath);
            if (stopReceiver && File.Exists(ReceiverPath)) StartReceiver();
            throw;
        }
        finally { File.Delete(staging); File.Delete(receiverStaging); }
    }

    private static void RegisterApplication()
    {
        using (var key = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            key.SetValue("DisplayName", Product); key.SetValue("DisplayVersion", Version);
            key.SetValue("Publisher", Product); key.SetValue("InstallLocation", InstallRoot);
            key.SetValue("DisplayIcon", Executable); key.SetValue("UninstallString", $"\"{SetupPath}\" --uninstall");
            key.SetValue("NoModify", 1); key.SetValue("NoRepair", 1);
        }
        using (var key = Registry.CurrentUser.CreateSubKey(@"SOFTWARE\Classes\" + ProgId)) key.SetValue("", "PDF 문서");
        using (var key = Registry.CurrentUser.CreateSubKey(@"SOFTWARE\Classes\" + ProgId + @"\shell\open\command")) key.SetValue("", $"\"{Executable}\" \"%1\"");
        using (var key = Registry.CurrentUser.CreateSubKey(@"SOFTWARE\Classes\" + ProgId + @"\DefaultIcon")) key.SetValue("", $"\"{PdfIconPath}\",0");
        using (var key = Registry.CurrentUser.CreateSubKey(@"SOFTWARE\Classes\.pdf\OpenWithProgids")) key.SetValue(ProgId, Array.Empty<byte>(), RegistryValueKind.None);
        using (var key = Registry.CurrentUser.CreateSubKey(@"SOFTWARE\DaydayPDF\Capabilities"))
        { key.SetValue("ApplicationName", Product); key.SetValue("ApplicationDescription", "PDF 편집 및 변환"); }
        using (var key = Registry.CurrentUser.CreateSubKey(@"SOFTWARE\DaydayPDF\Capabilities\FileAssociations")) key.SetValue(".pdf", ProgId);
        using (var key = Registry.CurrentUser.CreateSubKey(@"SOFTWARE\RegisteredApplications")) {
            key.SetValue(Product, @"SOFTWARE\DaydayPDF\Capabilities");
            if (Equals(key.GetValue(InstallFolder), @"SOFTWARE\DaydayPDF\Capabilities")) key.DeleteValue(InstallFolder, false);
        }
        using (var key = Registry.CurrentUser.CreateSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Run")) {
            key.SetValue(Product + " Print Receiver", $"\"{ReceiverPath}\"");
            if (Equals(key.GetValue("DaydayPDF Print Receiver"), $"\"{ReceiverPath}\"")) key.DeleteValue("DaydayPDF Print Receiver", false);
        }
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
    }

    private static string ShortcutPath => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Product + ".lnk");
    private static void CreateShortcut()
    {
        Type shellType = Type.GetTypeFromProgID("WScript.Shell") ?? throw new IOException("시작 메뉴 바로가기를 만들 수 없습니다.");
        dynamic shell = Activator.CreateInstance(shellType)!;
        try {
            dynamic shortcut = shell.CreateShortcut(ShortcutPath);
            try { shortcut.TargetPath = Executable; shortcut.WorkingDirectory = InstallRoot; shortcut.IconLocation = Executable + ",0"; shortcut.Save(); }
            finally { Marshal.FinalReleaseComObject(shortcut); }
            string previous = Path.Combine(Path.GetDirectoryName(ShortcutPath)!, InstallFolder + ".lnk");
            if (File.Exists(previous))
            {
                dynamic old = shell.CreateShortcut(previous);
                try { if (string.Equals((string)old.TargetPath, Executable, StringComparison.OrdinalIgnoreCase)) File.Delete(previous); }
                finally { Marshal.FinalReleaseComObject(old); }
            }
        } finally { Marshal.FinalReleaseComObject(shell); }
    }

    private static void Uninstall()
    {
        using var lockFile = AcquireSetupLock();
        RequireOwnedDirectory();
        if (!File.Exists(Marker)) throw new IOException("anfyPDF 설치 정보를 찾지 못했습니다.");
        if (File.Exists(Executable)) using (File.Open(Executable, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
        RunPrinterScript(true);
        NativePortMonitor.Ensure(true);
        StopReceiver();
        File.Delete(ReceiverPath);
        File.Delete(PdfIconPath);
        File.Delete(Executable); File.Delete(ShortcutPath);
        Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
        Registry.CurrentUser.DeleteSubKeyTree(@"SOFTWARE\Classes\" + ProgId, false);
        Registry.CurrentUser.DeleteSubKeyTree(@"SOFTWARE\DaydayPDF\Capabilities", false);
        using (var key = Registry.CurrentUser.OpenSubKey(@"SOFTWARE\Classes\.pdf\OpenWithProgids", true)) key?.DeleteValue(ProgId, false);
        using (var key = Registry.CurrentUser.OpenSubKey(@"SOFTWARE\RegisteredApplications", true)) key?.DeleteValue(Product, false);
        using (var key = Registry.CurrentUser.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Run", true))
            if (Equals(key?.GetValue(Product + " Print Receiver"), $"\"{ReceiverPath}\"")) key?.DeleteValue(Product + " Print Receiver", false);
        if (string.Equals(Environment.ProcessPath, SetupPath, StringComparison.OrdinalIgnoreCase))
        { ScheduleUninstallerCleanup(); }
        else { File.Delete(SetupPath); File.Delete(Marker); if (!Directory.EnumerateFileSystemEntries(InstallRoot).Any()) Directory.Delete(InstallRoot); }
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
    }

    private static void ScheduleUninstallerCleanup()
    {
        static string Quote(string value) => "'" + value.Replace("'", "''") + "'";
        string script = $"Wait-Process -Id {Environment.ProcessId} -ErrorAction SilentlyContinue; " +
            $"$installRoot = [IO.Path]::GetFullPath({Quote(InstallRoot)}); " +
            $"if ($installRoot -ne [IO.Path]::GetFullPath([IO.Path]::Combine([Environment]::GetFolderPath('LocalApplicationData'), 'Programs', 'DaydayPDF'))) {{ exit 1 }}; " +
            $"if ((Get-Content -LiteralPath {Quote(Marker)} -Raw -ErrorAction SilentlyContinue) -ne 'DaydayPDF.Setup.v1') {{ exit 1 }}; " +
            $"Remove-Item -LiteralPath {Quote(SetupPath)}, {Quote(Marker)} -Force -ErrorAction SilentlyContinue; " +
            "if (-not (Get-ChildItem -LiteralPath $installRoot -Force)) { [IO.Directory]::Delete($installRoot) }";
        var start = new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe"))
            { UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden };
        start.ArgumentList.Add("-NoProfile"); start.ArgumentList.Add("-NonInteractive"); start.ArgumentList.Add("-EncodedCommand");
        start.ArgumentList.Add(Convert.ToBase64String(Encoding.Unicode.GetBytes(script)));
        Process.Start(start)?.Dispose();
    }

    private static bool RunPrinterScript(bool uninstall, bool checkOnly = false)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("InstallPrinter.ps1")!;
        string script = new StreamReader(stream).ReadToEnd().Replace("\r\n", "\n");
        script = script.Replace("param([switch]$Uninstall, [string]$PipePort, [string]$EmfPort, [switch]$CheckConfiguration)",
            "$CheckConfiguration = " + (checkOnly ? "$true" : "$false") + "; $Uninstall = " + (uninstall ? "$true" : "$false") + "; $PipePort = '" + PrintInbox.PortName.Replace("'", "''") + "'; $EmfPort = '" + PrintInbox.EmfPortName.Replace("'", "''") + "'");
        var start = new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe")) {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
        start.ArgumentList.Add("-NoProfile"); start.ArgumentList.Add("-NonInteractive");
        start.ArgumentList.Add("-EncodedCommand");
        start.ArgumentList.Add(Convert.ToBase64String(Encoding.Unicode.GetBytes("[Console]::OutputEncoding = [Text.Encoding]::UTF8; " + script)));
        using var process = Process.Start(start) ?? throw new IOException("프린터 설치를 시작하지 못했습니다.");
        Task<string> stdout = process.StandardOutput.ReadToEndAsync(), stderr = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(180000)) throw new IOException("프린터 설치가 지연되고 있습니다. Windows 기능 상태를 확인한 뒤 다시 시도하세요.");
        if (checkOnly && process.ExitCode == 10) return false;
        if (process.ExitCode == 740 && !checkOnly) {
            var elevated = new ProcessStartInfo(start.FileName) { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden };
            foreach (string argument in start.ArgumentList) elevated.ArgumentList.Add(argument);
            using var admin = Process.Start(elevated) ?? throw new IOException("Windows PDF 인쇄 기능을 활성화하지 못했습니다.");
            admin.WaitForExit();
            if (admin.ExitCode != 0) throw new IOException("Windows PDF 인쇄 기능 활성화에 실패했습니다. Windows 기능을 확인한 뒤 다시 설치하세요.");
        } else if (process.ExitCode != 0) throw new IOException("프린터 등록 실패: " + stderr.GetAwaiter().GetResult());
        return true;
    }

    private static void StopReceiver()
    {
        if (!File.Exists(ReceiverPath)) return;
        var start = new ProcessStartInfo(ReceiverPath) { UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden };
        start.ArgumentList.Add("--stop");
        using var process = Process.Start(start) ?? throw new IOException("인쇄 수신기를 종료하지 못했습니다.");
        if (!process.WaitForExit(25000) || process.ExitCode != 0) throw new IOException("진행 중인 인쇄를 마친 뒤 다시 시도하세요.");
        for (int attempt = 0; ; attempt++)
        {
            try { using var file = File.Open(ReceiverPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None); break; }
            catch (IOException) when (attempt < 50) { Thread.Sleep(100); }
        }
    }

    private static void StartReceiver()
    {
        string eventName = @"Local\DaydayPDF.PrintReceiver." + PrintInbox.UserKey + ".Ready";
        try { using var ready = EventWaitHandle.OpenExisting(eventName); if (ready.WaitOne(0)) return; }
        catch (WaitHandleCannotBeOpenedException) { }
        var start = new ProcessStartInfo(ReceiverPath) { UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden };
        using var process = Process.Start(start) ?? throw new IOException("인쇄 수신기를 시작하지 못했습니다.");
        for (int attempt = 0; attempt < 200; attempt++)
        {
            try { using var ready = EventWaitHandle.OpenExisting(eventName); if (ready.WaitOne(100)) return; }
            catch (WaitHandleCannotBeOpenedException) { Thread.Sleep(100); }
            if (process.HasExited && process.ExitCode != 0) break;
        }
        throw new IOException("인쇄 수신기를 준비하지 못했습니다.");
    }

    [DllImport("shell32.dll")] private static extern void SHChangeNotify(uint eventId, uint flags, IntPtr item1, IntPtr item2);
}
