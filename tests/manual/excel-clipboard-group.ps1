param([Parameter(Mandatory)][string]$BuildDirectory)

$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,PresentationCore
$assembly=[Reflection.Assembly]::LoadFrom((Join-Path (Resolve-Path $BuildDirectory) 'anfyPDF.dll'))
$prepare=$assembly.GetType('PdfEditor.Preview.SpreadsheetClipboard').GetMethod('Prepare',[Reflection.BindingFlags]'Static,NonPublic')
$work=[IO.Directory]::CreateTempSubdirectory('anfy-clipboard-').FullName
$png=[Windows.Media.Imaging.BitmapSource]::Create(2,2,96,96,[Windows.Media.PixelFormats]::Bgra32,$null,[byte[]]@(0,0,255,255,0,255,0,255,255,0,0,255,255,255,0,255),8)
$encoder=[Windows.Media.Imaging.PngBitmapEncoder]::new()
$encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($png))
$stream=[IO.MemoryStream]::new();$encoder.Save($stream);$sourceBytes=$stream.ToArray();$stream.Dispose()
$uri='data:image/png;base64,'+[Convert]::ToBase64String($sourceBytes)
$payload=@{
    rows=@(@('수량','0012'),@('문자','=1+1'))
    grid=@{left=10;top=12}
    pictures=@(
        @{x=20;y=24;w=12;h=12;width=16;height=16;png=$uri}
        @{x=28;y=30;w=27;h=2;width=36;height=3;png=$uri;rule=@{x=28;y=30;w=27;h=.75;color='#000000';horizontal=$true}}
    )
}
$document=[Text.Json.JsonDocument]::Parse(($payload|ConvertTo-Json -Compress -Depth 8))
$excel=$book=$zip=$null
try {
    $data=$prepare.Invoke($null,[object[]]@($document.RootElement,$work))
    if($data.GetData('UnicodeText',$false) -ne "수량`t0012`r`n문자`t=1+1"){throw 'Plain text lost cell boundaries'}
    if(!$data.GetDataPresent('PNG',$false) -or !$data.GetDataPresent('DeviceIndependentBitmap',$false)){throw 'Missing image format'}
    $excel=New-Object -ComObject Excel.Application
    $excel.DisplayAlerts=$false
    $book=$excel.Workbooks.Open((Join-Path $work 'selection.htm'),0,$true)
    $sheet=$book.Worksheets(1)
    if($sheet.Range('B1').Text -ne '0012' -or $sheet.Range('B2').HasFormula){throw 'Excel changed literal text'}
    $group=$sheet.Shapes.Item('PDFGraphics')
    if($group.Type -ne 6 -or $group.GroupItems.Count -ne 2){throw 'Missing Excel group or child'}
    $width=$group.Width;$height=$group.Height
    $sheet.Range('A1').ColumnWidth=24;$sheet.Range('A1').RowHeight=40
    if([math]::Abs($group.Width-$width) -gt .1 -or [math]::Abs($group.Height-$height) -gt .1){throw 'Cell resize stretched the group'}
    $result=Join-Path $work 'saved.xlsx'
    $book.SaveAs($result,51);$book.Close($false);$book=$null
    $zip=[IO.Compression.ZipFile]::OpenRead($result)
    $drawing=$zip.GetEntry('xl/drawings/drawing1.xml')
    $input=[IO.StreamReader]::new($drawing.Open())
    try{[xml]$xml=$input.ReadToEnd()}finally{$input.Dispose()}
    if($xml.DocumentElement.ChildNodes.Count -ne 1 -or !$xml.SelectSingleNode("//*[local-name()='grpSp']")){throw 'Duplicate fallback image in Excel'}
    $media=@($zip.Entries|Where-Object FullName -like 'xl/media/*')
    if($media.Count -ne 1){throw 'Embedded picture missing'}
    $content=$media[0].Open()
    try{$hash=[Security.Cryptography.SHA256]::HashData($content)}finally{$content.Dispose()}
    if([Convert]::ToHexString($hash) -ne [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($sourceBytes))){throw 'Embedded picture bytes changed'}
    $payload.grid=@{left=100;top=95}
    $shifted=[Text.Json.JsonDocument]::Parse(($payload|ConvertTo-Json -Compress -Depth 8))
    try { $null=$prepare.Invoke($null,[object[]]@($shifted.RootElement,$work)) } finally { $shifted.Dispose() }
    $book=$excel.Workbooks.Open((Join-Path $work 'selection.htm'),0,$true)
    $sheet=$book.Worksheets(1);$group=$sheet.Shapes.Item('PDFGraphics');$first=$sheet.Range('B2')
    if($first.Text -ne $payload.rows[0][0] -or [math]::Abs($first.Left-$group.Left-80) -gt 2 -or [math]::Abs($first.Top-$group.Top-71) -gt 2){
        throw "Graphics preceding text shifted: cell=$($first.Text), dx=$($first.Left-$group.Left), dy=$($first.Top-$group.Top)"
    }
    'PASS: literal cells, editable group, embedded PNG, fixed proportions, preceding graphics and clipboard alternatives'
} finally {
    if($zip){$zip.Dispose()}
    if($book){$book.Close($false)}
    if($excel){$excel.Quit()}
    $document.Dispose()
    $resolved=[IO.Path]::GetFullPath($work)
    if([IO.Path]::GetDirectoryName($resolved) -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -and [IO.Path]::GetFileName($resolved).StartsWith('anfy-clipboard-')){
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
