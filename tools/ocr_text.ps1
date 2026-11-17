# OCR text recognition script (tools/ocr_text.ps1)
# Same Windows built-in OCR engine as 知识库/管理/工作资料/结构化底库/ocr_images.ps1 (unmodified).
# Differences: accepts any *.png in InputDir (segment crops are named p0004_0.png etc.)
# and outputs {name, text} so the Python side can reassemble multi-column pages.
# NOTE: keep this file ASCII-only. PowerShell 5.1 reads BOM-less .ps1 as ANSI;
# non-ASCII comments break the parser. WinRT Rect structs cannot be read in PS 5.1
# (BoundingRect returns zeros), so column detection is done on the image in Python.
param(
    [Parameter(Mandatory = $true)][string]$InputDir,
    [Parameter(Mandatory = $true)][string]$OutputFile
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
function Await($operation, $resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.Wait()
    return $task.Result
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { throw 'Windows OCR engine is unavailable' }
$output = [IO.StreamWriter]::new($OutputFile, $false, [Text.UTF8Encoding]::new($false))
try {
    foreach ($file in (Get-ChildItem -LiteralPath $InputDir -File -Filter *.png | Sort-Object Name)) {
        $name = $file.BaseName
        $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
        $writer = New-Object Windows.Storage.Streams.DataWriter($stream)
        try {
            $writer.WriteBytes([IO.File]::ReadAllBytes($file.FullName))
            $null = Await ($writer.StoreAsync()) ([UInt32])
            $stream.Seek(0)
            $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
            $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
            $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            $output.WriteLine((@{ name = $name; text = $result.Text } | ConvertTo-Json -Compress -Depth 3))
            $output.Flush()
            Remove-Item -LiteralPath $file.FullName
        }
        finally {
            if ($bitmap -is [IDisposable]) { $bitmap.Dispose() }
            if ($writer -is [IDisposable]) { $writer.Dispose() }
            if ($stream -is [IDisposable]) { $stream.Dispose() }
        }
    }
}
finally { $output.Dispose() }
