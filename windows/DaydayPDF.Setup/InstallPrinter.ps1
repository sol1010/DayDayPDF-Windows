param([switch]$Uninstall, [string]$PipePort, [string]$EmfPort, [switch]$CheckConfiguration)
$ErrorActionPreference = 'Stop'
if (-not $PipePort.StartsWith('\\.\pipe\DaydayPDF.Print.S-1-5-')) { throw '인쇄 포트 경로가 올바르지 않습니다.' }
if ($EmfPort -notmatch '^\\\\\.\\pipe\\DaydayPDF Port-[A-F0-9]{12}$') { throw 'anfyPDF 전용 포트 이름이 올바르지 않습니다.' }
$previousEmfPort = $EmfPort
$EmfPort = 'anfyPDF Port'
$name = 'anfyPDF'
$location = $EmfPort
$driver = 'MS Publisher Imagesetter'
$oldDriver = 'MS Publisher Color Printer'
$native = 'Microsoft Print To PDF'
$legacyComment = 'DaydayPDF installed printer - unified EMF'
$pipeComment = 'DaydayPDF installed printer - Microsoft Print To PDF'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class DaydayPrinterSettings {
    [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool OpenPrinter(string name,out IntPtr handle,IntPtr defaults);
    [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern int DocumentProperties(IntPtr window,IntPtr printer,string name,IntPtr output,IntPtr input,int flags);
    [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool SetPrinter(IntPtr printer,int level,ref IntPtr info,int command);
    [DllImport("winspool.drv")] static extern bool ClosePrinter(IntPtr printer);
    [StructLayout(LayoutKind.Sequential)]
    struct Defaults { public IntPtr DataType, Mode; public uint Access; }
    [DllImport("winspool.drv", EntryPoint="OpenPrinterW", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool OpenForWrite(string name,out IntPtr handle,ref Defaults defaults);
    [DllImport("winspool.drv", CharSet=CharSet.Unicode)]
    static extern int SetPrinterData(IntPtr printer,string key,int type,ref int value,int bytes);
    public static void Mark(string name) {
        var defaults = new Defaults { Access=4 };
        IntPtr printer;
        if(!OpenForWrite(name,out printer,ref defaults))throw new Win32Exception();
        try {
            int value=1;
            int error=SetPrinterData(printer,"DaydayPDF.QueueOwner",4,ref value,4);
            if(error!=0)throw new Win32Exception(error);
        } finally { ClosePrinter(printer); }
    }
    public static void SetA4(string name) {
        IntPtr printer, mode=IntPtr.Zero;
        if(!OpenPrinter(name,out printer,IntPtr.Zero))throw new Win32Exception();
        try {
            int bytes=DocumentProperties(IntPtr.Zero,printer,name,IntPtr.Zero,IntPtr.Zero,0);
            if(bytes<166 || bytes>65536)throw new InvalidOperationException("Invalid printer settings");
            mode=Marshal.AllocHGlobal(bytes);
            if(DocumentProperties(IntPtr.Zero,printer,name,mode,IntPtr.Zero,2)!=1)throw new Win32Exception();
            Marshal.WriteInt32(mode,72,(Marshal.ReadInt32(mode,72)&~0x1000c)|3);
            Marshal.WriteInt16(mode,76,1);
            Marshal.WriteInt16(mode,78,9);
            if(DocumentProperties(IntPtr.Zero,printer,name,mode,mode,10)!=1 ||
               Marshal.ReadInt16(mode,76)!=1 || Marshal.ReadInt16(mode,78)!=9)
                throw new InvalidOperationException("A4 is unavailable");
            if(!SetPrinter(printer,9,ref mode,0))throw new Win32Exception();
        } finally { if(mode!=IntPtr.Zero)Marshal.FreeHGlobal(mode);ClosePrinter(printer); }
    }
}
'@
function Test-Marked($printerName = $name) {
    $key = "HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Control\Print\Printers\$printerName\PrinterDriverData"
    [Microsoft.Win32.Registry]::GetValue($key, 'DaydayPDF.QueueOwner', 0) -eq 1
}
function Test-EmfPrinter($p, $label) { $p -and $p.DriverName -eq $oldDriver -and $p.PortName -eq 'NUL:' -and $p.Comment -eq $label }
function Test-LegacyQueue($p) {
    if ($p.DriverName -ne $oldDriver -or $p.PortName -ne 'NUL:' -or $p.Name -notmatch '^DaydayPDF \(([a-zA-Z0-9]+) 고속\)$') { return $false }
    return $p.Comment -eq ('DaydayPDF installed printer - ' + $Matches[1] + ' EMF')
}
function Test-PipePrinter($p) { $p -and $p.DriverName -eq $native -and $p.Comment -eq $pipeComment -and $p.PortName -in @($PipePort, 'PORTPROMPT:') }
function Assert-Idle($printerName) {
    $job = Get-PrintJob -PrinterName $printerName -ErrorAction Stop | Select-Object -First 1
    if ($job) { throw "$printerName 작업 $($job.ID) · $($job.JobStatus). 대기열이 비면 다시 시도하세요." }
}
function Remove-OldPort {
    if ((Get-PrinterPort -Name $PipePort -ErrorAction SilentlyContinue) -and !(Get-Printer | Where-Object PortName -eq $PipePort)) {
        Remove-PrinterPort -Name $PipePort -ErrorAction SilentlyContinue
    }
}
$p = Get-Printer -Name $name -ErrorAction SilentlyContinue
$legacyQueues = @(Get-Printer | Where-Object { Test-LegacyQueue $_ })
if ($legacyQueues.Count -gt 1) { throw '이전 프린터 대기열을 하나로 식별할 수 없습니다.' }
$fast = $legacyQueues.Count -eq 1
$migrationComments = @($legacyComment)
if ($fast) {
    $oldName = $legacyQueues[0].Name
    $oldComment = $legacyQueues[0].Comment
    $migrationComments += $oldComment
}
$prior = Get-Printer -Name 'DaydayPDF' -ErrorAction SilentlyContinue
$rename = $prior -and ((Test-Marked $prior.Name) -or (Test-EmfPrinter $prior $legacyComment) -or (Test-PipePrinter $prior))
if ($rename -and $p) { throw '이전 프린터와 새 프린터 이름이 모두 사용 중입니다.' }
if ($rename) { $p = $prior }
$marked = $p -and (Test-Marked $p.Name)
$legacy = $p -and $p.DriverName -eq $oldDriver -and $p.PortName -eq 'NUL:' -and ($marked -or $p.Comment -eq $legacyComment)
$movePort = $marked -and $p.DriverName -eq $driver -and $p.PortName -in @($previousEmfPort, 'DaydayPDF Port')
$unified = $legacy -or $movePort -or ($marked -and $p.DriverName -eq $driver -and $p.PortName -eq $EmfPort)
$pipe = Test-PipePrinter $p
if ($CheckConfiguration) {
    if ($rename -or !$marked -or $fast -or !$p -or $p.DriverName -ne $driver -or $p.PortName -ne $EmfPort -or
        !$p.KeepPrintedJobs -or $p.Location -ne $location -or ([int]$p.PrinterStatus -band 1) -or $p.Comment -in $migrationComments) { exit 10 }
    $port = Get-PrinterPort -Name $EmfPort -ErrorAction SilentlyContinue
    if (!$port -or $port.PortMonitor -ne 'anfyPDF Port Monitor') { exit 10 }
    if (!(Get-Printer | Where-Object { $_.DriverName -eq $native -and $_.PortName -eq 'PORTPROMPT:' -and $_.Name -ne $name })) { exit 10 }
    exit 0
}
if ($Uninstall) {
    if ($unified -or $pipe) { Assert-Idle $p.Name }
    if ($fast) { Assert-Idle $oldName }
    if ($unified -or $pipe) { Remove-Printer -Name $p.Name }
    if ($fast) { Remove-Printer -Name $oldName }
    Remove-OldPort
    if ((Get-PrinterPort -Name $previousEmfPort -ErrorAction SilentlyContinue) -and !(Get-Printer | Where-Object PortName -eq $previousEmfPort)) { Remove-PrinterPort -Name $previousEmfPort -ErrorAction SilentlyContinue }
    exit 0
}
if ($p -and !($unified -or $pipe)) { throw 'anfyPDF 이름을 다른 프린터가 사용하고 있습니다.' }
if ($p) { Assert-Idle $p.Name }
if ($fast) { Assert-Idle $oldName }
$isAdmin = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (!(Get-PrinterDriver -Name $native -ErrorAction SilentlyContinue)) {
    if (!$isAdmin) { exit 740 }
    $feature = Get-WindowsOptionalFeature -Online -FeatureName Printing-PrintToPDFServices-Features
    if ($feature.State -ne 'Enabled') {
        $enabled = Enable-WindowsOptionalFeature -Online -FeatureName Printing-PrintToPDFServices-Features -All -NoRestart
        if ($enabled.RestartNeeded) { throw 'Windows를 다시 시작한 후 설치하세요.' }
    }
    Add-PrinterDriver -Name $native
}
if (!(Get-Printer | Where-Object { $_.DriverName -eq $native -and $_.PortName -eq 'PORTPROMPT:' -and $_.Name -ne $name })) {
    if (Get-Printer -Name 'Microsoft Print to PDF' -ErrorAction SilentlyContinue) { throw 'Windows PDF 프린터 설정을 확인하세요.' }
    Add-Printer -Name 'Microsoft Print to PDF' -DriverName $native -PortName 'PORTPROMPT:'
}
if (!(Get-PrinterDriver -Name $driver -ErrorAction SilentlyContinue)) {
    if (!$isAdmin) { exit 740 }
    Add-PrinterDriver -Name $driver
}
$existingPort = Get-PrinterPort -Name $EmfPort -ErrorAction SilentlyContinue
if (!$existingPort -or $existingPort.PortMonitor -ne 'anfyPDF Port Monitor') { throw 'anfyPDF 전용 포트 모니터를 확인할 수 없습니다.' }
$oldDefault = (Get-CimInstance Win32_Printer -Filter 'Default=True').Name
$backup = 'DaydayPDF-migration-' + [Guid]::NewGuid().ToString('N')
$movedPipe = $false
$movedFast = $false
$created = $false
$renamed = $false
try {
    if ($rename) {
        Assert-Idle $prior.Name
        Rename-Printer -Name $prior.Name -NewName $name
        $renamed = $true
    }
    if ($pipe) {
        Assert-Idle $name
        Rename-Printer -Name $name -NewName $backup
        $movedPipe = $true
    }
    if (!$unified) {
        if ($fast) {
            Assert-Idle $oldName
            Rename-Printer -Name $oldName -NewName $name
            $movedFast = $true
        } else {
            Add-Printer -Name $name -DriverName $driver -PortName $EmfPort -PrintProcessor winprint -KeepPrintedJobs
            $created = $true
        }
    }
    if ($movePort) { Set-Printer -Name $name -PortName $EmfPort }
    if ($legacy -or $movedFast) {
        Set-Printer -Name $name -DriverName $driver -PortName $EmfPort -KeepPrintedJobs $true
    }
    if ($created -or $movedFast -or $legacy) {
        [DaydayPrinterSettings]::SetA4($name)
    }
    if (!(Test-Marked)) {
        [DaydayPrinterSettings]::Mark($name)
        if (!(Test-Marked)) { throw 'anfyPDF 프린터 등록 정보를 확인하지 못했습니다.' }
    }
    $current = Get-Printer -Name $name
    if ($current.Comment -in $migrationComments) { Set-Printer -Name $name -Comment ([string]::Empty) }
    Set-Printer -Name $name -KeepPrintedJobs $true -Location $location
    $device = Get-CimInstance Win32_Printer -Filter "Name='$name'"
    if ([int](Get-Printer -Name $name).PrinterStatus -band 1) {
        if ((Invoke-CimMethod -InputObject $device -MethodName Resume).ReturnValue -ne 0) { throw '인쇄 대기열을 다시 시작하지 못했습니다.' }
    }
    $result = Get-Printer -Name $name
    if ((!(Test-Marked) -or $result.DriverName -ne $driver -or $result.PortName -ne $EmfPort -or $result.Comment -in $migrationComments) -or !$result.KeepPrintedJobs -or ([int]$result.PrinterStatus -band 1) -or $result.Location -ne $location) { throw 'anfyPDF 프린터 등록을 확인하지 못했습니다.' }
    if ($oldDefault -eq $name -or ($renamed -and $oldDefault -eq $prior.Name) -or ($fast -and $oldDefault -eq $oldName)) {
        if ((Invoke-CimMethod -InputObject $device -MethodName SetDefaultPrinter).ReturnValue -ne 0) { throw '기본 프린터를 복원하지 못했습니다.' }
    }
    if ($movedPipe) { Assert-Idle $backup; Remove-Printer -Name $backup }
    if ($unified -and $fast) { Assert-Idle $oldName; Remove-Printer -Name $oldName }
} catch {
    if ($rename -and !$renamed) { throw }
    if ($movePort) { Set-Printer -Name $name -PortName $p.PortName -Location $p.Location }
    if ($legacy -or $movedFast) { Set-Printer -Name $name -DriverName $oldDriver -PortName 'NUL:' -KeepPrintedJobs $true; if ($marked) { [DaydayPrinterSettings]::Mark($name) } }
    if ($unified -and $p.Comment -eq $legacyComment -and (Get-Printer -Name $name).Comment -eq '') { Set-Printer -Name $name -Comment $legacyComment }
    if ($created) { Assert-Idle $name; Remove-Printer -Name $name }
    if ($movedFast) { Assert-Idle $name; Set-Printer -Name $name -Comment $oldComment; Rename-Printer -Name $name -NewName $oldName }
    if ($movedPipe) { Rename-Printer -Name $backup -NewName $name }
    if ($renamed) { Rename-Printer -Name $name -NewName $prior.Name }
    throw
}
if ($movePort -and $p.PortName -eq $previousEmfPort -and !(Get-Printer | Where-Object PortName -eq $previousEmfPort)) { Remove-PrinterPort -Name $previousEmfPort -ErrorAction SilentlyContinue }
Remove-OldPort
