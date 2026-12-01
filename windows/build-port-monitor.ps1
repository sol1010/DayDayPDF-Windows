param([string]$Zig = $env:DAYDAY_ZIG)
$ErrorActionPreference = 'Stop'
if (!$Zig) {
    $command = Get-Command zig -ErrorAction SilentlyContinue
    if ($command) { $Zig = $command.Source }
    else {
        $Zig = & python -c "import pathlib,ziglang; print(pathlib.Path(ziglang.__file__).with_name('zig.exe'))"
    }
}
if (!$Zig -or !(Test-Path -LiteralPath $Zig -PathType Leaf)) { throw 'Set DAYDAY_ZIG to the Zig compiler path.' }
$src = Join-Path $PSScriptRoot 'DaydayPDF.PortMonitor'
$out = Join-Path $PSScriptRoot 'artifacts/port-monitor'
[IO.Directory]::CreateDirectory($out) | Out-Null
& $Zig cc -target x86_64-windows-gnu -std=c11 -O2 -Wall -Wextra -Werror -shared (Join-Path $src 'port-monitor.c') (Join-Path $src 'port-monitor.def') -lwinspool -o (Join-Path $out 'DaydayPDF.PortMonitor.dll')
if ($LASTEXITCODE -ne 0) { throw "Port monitor compiler failed ($LASTEXITCODE)" }
