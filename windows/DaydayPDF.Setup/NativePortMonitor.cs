using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;

namespace DaydayPDF.Setup;

internal static class NativePortMonitor
{
    private const string Name = "DaydayPDF Port Monitor";
    private const string Library = "DaydayPDF.PortMonitor.dll";
    internal const string Register = "--register-dayday-port";
    internal const string Remove = "--unregister-dayday-port";

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MonitorInfo { public string Name, Environment, Dll; }

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool EnumMonitors(string? server, uint level, IntPtr data, uint size, out uint needed, out uint count);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool AddMonitor(string? server, uint level, ref MonitorInfo monitor);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool DeleteMonitor(string? server, string environment, string name);

    private static bool Registered()
    {
        for (int retry = 0; retry < 3; retry++)
        {
            if (EnumMonitors(null, 2, IntPtr.Zero, 0, out uint size, out _)) return false;
            if (Marshal.GetLastWin32Error() != 122 || size is 0 or > 4_194_304) throw new Win32Exception();
            IntPtr buffer = Marshal.AllocHGlobal(checked((int)size));
            try
            {
                if (!EnumMonitors(null, 2, buffer, size, out _, out uint count))
                {
                    if (Marshal.GetLastWin32Error() == 122) continue;
                    throw new Win32Exception();
                }
                int stride = Marshal.SizeOf<MonitorInfo>();
                for (uint i = 0; i < count; i++)
                {
                    var info = Marshal.PtrToStructure<MonitorInfo>(IntPtr.Add(buffer, checked((int)i * stride)));
                    if (!string.Equals(info.Name, Name, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!string.Equals(info.Dll, Library, StringComparison.OrdinalIgnoreCase))
                        throw new IOException("같은 이름에 다른 포트 모니터가 등록되어 있습니다.");
                    return true;
                }
                return false;
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }
        throw new IOException("Windows 포트 목록이 변경되어 등록 상태를 확인할 수 없습니다.");
    }

    internal static void Ensure(bool remove)
    {
        if (Registered() == !remove) return;
        using var identity = WindowsIdentity.GetCurrent();
        if (new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
        {
            Apply(remove);
            return;
        }
        var request = new ProcessStartInfo(Environment.ProcessPath!) { Verb = "runas", UseShellExecute = true };
        request.ArgumentList.Add(remove ? Remove : Register);
        using var process = Process.Start(request) ?? throw new IOException("포트 모니터 설치를 열 수 없습니다.");
        process.WaitForExit();
        if (process.ExitCode != 0) throw new Win32Exception(process.ExitCode);
    }

    internal static void Apply(bool remove)
    {
        if (RuntimeInformation.ProcessArchitecture != Architecture.X64) throw new PlatformNotSupportedException();
        bool registered = Registered();
        string path = Path.Combine(Environment.SystemDirectory, Library);
        using var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(Library)
            ?? throw new IOException("설치 파일에 포트 모니터가 없습니다.");
        byte[] bytes = new byte[checked((int)resource.Length)];
        resource.ReadExactly(bytes);
        byte[] expected = SHA256.HashData(bytes);

        bool Matches()
        {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return false;
            using var existing = File.OpenRead(path);
            return existing.Length == bytes.Length && SHA256.HashData(existing).AsSpan().SequenceEqual(expected);
        }

        if (remove)
        {
            if (!registered) return;
            using (var server = new System.Printing.LocalPrintServer())
            using (var queues = server.GetPrintQueues())
                if (queues.Any(q => string.Equals(q.QueuePort?.Name, "DaydayPDF Port", StringComparison.OrdinalIgnoreCase))) return;
            if (!Matches()) throw new IOException("설치한 포트 모니터 파일과 일치하지 않습니다.");
            if (!DeleteMonitor(null, "Windows x64", Name)) throw new Win32Exception();
            File.Delete(path);
            return;
        }
        bool created = false;
        try
        {
            if (!File.Exists(path))
            {
                using var target = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                created = true;
                target.Write(bytes);
                target.Flush(true);
            }
            if (!Matches()) throw new IOException("기존 파일이 이번 포트 모니터와 일치하지 않습니다.");
            if (registered) return;
            var info = new MonitorInfo { Name = Name, Environment = "Windows x64", Dll = Library };
            if (!AddMonitor(null, 2, ref info))
            {
                int error = Marshal.GetLastWin32Error();
                if (!Registered()) throw new Win32Exception(error);
            }
        }
        catch
        {
            if (created && !Registered()) File.Delete(path);
            throw;
        }
    }
}
