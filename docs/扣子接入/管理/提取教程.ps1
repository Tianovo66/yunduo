param([string]$Workspace = 'D:\yun_duo')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$sourceDir = Join-Path $Workspace '扣子教程'
$outputDir = Join-Path $Workspace '知识库\管理\技术学习\扣子教程\逐课原文'
[System.IO.Directory]::CreateDirectory($outputDir) | Out-Null
$manifest = @()
$paragraphCounts = @{}
$utf8 = [System.Text.UTF8Encoding]::new($false)
foreach ($file in (Get-ChildItem -LiteralPath $sourceDir -Filter '*.docx' | Sort-Object { [int]($_.Name -replace '^([0-9]+).*','$1') })) {
    $stream = [System.IO.FileStream]::new($file.FullName,[System.IO.FileMode]::Open,[System.IO.FileAccess]::Read,[System.IO.FileShare]::ReadWrite)
    try {
        $zip = [System.IO.Compression.ZipArchive]::new($stream,[System.IO.Compression.ZipArchiveMode]::Read,$true)
        $reader = [System.IO.StreamReader]::new($zip.GetEntry('word/document.xml').Open())
        try { [xml]$xml = $reader.ReadToEnd() } finally { $reader.Dispose() }
        $ns = [System.Xml.XmlNamespaceManager]::new($xml.NameTable)
        $ns.AddNamespace('w','http://schemas.openxmlformats.org/wordprocessingml/2006/main')
        $paragraphs = @($xml.SelectNodes('//w:body//w:p',$ns) | ForEach-Object {
            $text = ($_.SelectNodes('.//w:t',$ns) | ForEach-Object { $_.InnerText }) -join ''
            if ($text.Trim()) { $text }
        })
        foreach ($p in $paragraphs) {
            if ($paragraphCounts.ContainsKey($p)) { $paragraphCounts[$p]++ } else { $paragraphCounts[$p] = 1 }
        }
        $outName = [System.IO.Path]::GetFileNameWithoutExtension($file.Name) + '.md'
        $outPath = Join-Path $outputDir $outName
        $lines = @(('# ' + [System.IO.Path]::GetFileNameWithoutExtension($file.Name)), '', '以下为原文提取，保留转写表达与可能的转写错误，供课程核对，不作为技术事实校验。', '')
        for ($i = 0; $i -lt $paragraphs.Count; $i++) { $lines += ('[P{0:D4}] {1}' -f ($i + 1), $paragraphs[$i]); $lines += '' }
        [System.IO.File]::WriteAllLines($outPath,$lines,$utf8)
        $manifest += [pscustomobject]@{
            lesson = [int]($file.Name -replace '^([0-9]+).*','$1')
            source = $file.FullName
            extracted = $outPath
            paragraphs = $paragraphs.Count
            chars = ($paragraphs -join "`n").Length
            images = @($zip.Entries | Where-Object { $_.FullName -like 'word/media/*' }).Count
            tables = $xml.SelectNodes('//w:tbl',$ns).Count
            source_sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
        }
        $zip.Dispose()
    } finally { $stream.Dispose() }
}
$manifestPath = Join-Path (Split-Path $outputDir -Parent) '教程清单.json'
[System.IO.File]::WriteAllText($manifestPath,($manifest | ConvertTo-Json -Depth 5),$utf8)
[pscustomobject]@{
    files = $manifest.Count
    paragraphs = ($manifest | Measure-Object paragraphs -Sum).Sum
    chars = ($manifest | Measure-Object chars -Sum).Sum
    uniqueParagraphs = $paragraphCounts.Count
    uniqueChars = (($paragraphCounts.Keys | ForEach-Object { $_.Length }) | Measure-Object -Sum).Sum
    manifest = $manifestPath
} | ConvertTo-Json
