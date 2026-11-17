$ErrorActionPreference = 'Stop'
$workspaceRoot = 'D:\yun_duo'
$moves = @(
    @('feixing_yuanli', '知识库\原始资料\飞行原理'),
    @('民航知识库整理', '知识库\管理\工作资料\飞行原理'),
    @('民航Agent知识库', '知识库\管理\工作资料\结构化底库'),
    @('最新编排结果_2026-10-15', '知识库\管理\工作资料\其他四科'),
    @('知识库总整理_20261017', '知识库\管理\历史整理\总整理_20261017'),
    @('女娲知识库录入包_20261017', '知识库\管理\历史整理\专题录入包_20261017'),
    @('其他四科完整资料_20261017', '知识库\管理\历史整理\四科归集包_20261017'),
    @('女娲知识库录入包_20261017.zip', '知识库\管理\历史整理\女娲知识库录入包_20261017.zip'),
    @('女娲知识库录入包_20261017.zip.sha256', '知识库\管理\历史整理\女娲知识库录入包_20261017.zip.sha256'),
    @('归档\AIC2026', '比赛资料\AIC2026'),
    @('docs\AIC2026_正式提交版', '比赛资料\AIC2026\报告\正式提交版'),
    @('docs\AIC2026_软件创新申报草稿', '比赛资料\AIC2026\报告\软件创新申报草稿'),
    @('docs\2026AIC_赛道评估与软件创新提交清单.md', '比赛资料\AIC2026\参赛评估与提交清单.md'),
    @('附件1AIC·智能体互联竞赛规则及作品提交要求.pdf', '比赛资料\AIC2026\规则\附件1AIC·智能体互联竞赛规则及作品提交要求.pdf')
)
$records = @()
foreach ($move in $moves) {
    $source = [IO.Path]::GetFullPath((Join-Path $workspaceRoot $move[0]))
    $destination = [IO.Path]::GetFullPath((Join-Path $workspaceRoot $move[1]))
    if (-not $source.StartsWith($workspaceRoot + '\', [StringComparison]::OrdinalIgnoreCase) -or
        -not $destination.StartsWith($workspaceRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw '移动路径超出工作区'
    }
    $resolvedSource = (Resolve-Path -LiteralPath $source).Path
    if (-not $resolvedSource.StartsWith($workspaceRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw '源路径解析后超出工作区'
    }
    if (Test-Path -LiteralPath $destination) { throw ('目标已存在，拒绝覆盖：' + $destination) }
    $files = if ((Get-Item -LiteralPath $source).PSIsContainer) { @(Get-ChildItem -LiteralPath $source -Recurse -Force -File) } else { @(Get-Item -LiteralPath $source) }
    $records += [PSCustomObject]@{ Source=$source; Destination=$destination; FileCount=$files.Count; Bytes=($files | Measure-Object Length -Sum).Sum; Status='planned' }
}
$log = Join-Path $workspaceRoot '知识库\管理\目录迁移记录.json'
$records | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $log -Encoding utf8
foreach ($record in $records) {
    $parent = Split-Path -Parent $record.Destination
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    $resolvedParent = (Resolve-Path -LiteralPath $parent).Path
    if (-not $resolvedParent.StartsWith($workspaceRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '目标父目录解析后超出工作区' }
    Move-Item -LiteralPath $record.Source -Destination $record.Destination
    $files = if ((Get-Item -LiteralPath $record.Destination).PSIsContainer) { @(Get-ChildItem -LiteralPath $record.Destination -Recurse -Force -File) } else { @(Get-Item -LiteralPath $record.Destination) }
    if ($files.Count -ne $record.FileCount -or ($files | Measure-Object Length -Sum).Sum -ne $record.Bytes) { throw ('移动后数量或大小不一致：' + $record.Destination) }
    $record.Status = 'moved_and_count_checked'
    $records | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $log -Encoding utf8
}
$records | Select-Object Source,Destination,FileCount,Status | ConvertTo-Json -Depth 3
