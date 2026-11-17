$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath('D:/yun_duo')
$competition = [IO.Path]::GetFullPath((Join-Path $workspace '比赛资料/智能体大赛'))
function Assert-WithinWorkspace([string]$candidate) {
  $resolved = [IO.Path]::GetFullPath($candidate)
  if (-not $resolved.StartsWith($workspace + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "目标不在工作区内：$resolved" }
  return $resolved
}
$management = Assert-WithinWorkspace (Join-Path $competition '管理')
$archive = Assert-WithinWorkspace (Join-Path $competition '交付/已有发布包')
$events = Assert-WithinWorkspace (Join-Path $competition '赛事资料')
New-Item -ItemType Directory -Path $management,$archive,$events -Force | Out-Null
$before = Get-ChildItem -LiteralPath $competition -File -Recurse | Select-Object FullName,Length
$before | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $management '整理前文件清单.json') -Encoding utf8
$moves = [Collections.Generic.List[object]]::new()
$packages = Get-ChildItem -LiteralPath (Join-Path $competition '交付') -File | Where-Object { $_.Name.EndsWith('.zip') -or $_.Name.EndsWith('.tar.gz') }
$eventNames = @('2026-09-11 14-32-53.docx','关于开展2026年四川省大学生“智能体+”大赛的通知.pdf')
$targets = @($packages | ForEach-Object { [pscustomobject]@{ Source=$_.FullName; Target=(Join-Path $archive $_.Name) } })
$targets += @($eventNames | ForEach-Object { [pscustomobject]@{ Source=(Join-Path $competition $_); Target=(Join-Path $events $_) } })
foreach ($entry in $targets) {
  $source = Assert-WithinWorkspace $entry.Source
  $target = Assert-WithinWorkspace $entry.Target
  if (-not (Test-Path -LiteralPath $source)) { continue }
  if (Test-Path -LiteralPath $target) { throw "拒绝覆盖已有目标：$target" }
  $hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
  Move-Item -LiteralPath $source -Destination $target
  if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $hash) { throw '移动后校验不一致' }
  $moves.Add([pscustomobject]@{ from=$source; to=$target; sha256=$hash })
}
$moves | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $management '移动记录_20261024.json') -Encoding utf8
# Update active references only. Published snapshots and archived packages remain unchanged.
$referenceFiles = @('项目说明.md','比赛资料/智能体大赛/参赛方案.md','比赛资料/智能体大赛/执行计划_20261013.md','比赛资料/智能体大赛/比赛冲刺准备计划_20261016.md','比赛资料/智能体大赛/报告工作底稿/_pdf.py')
foreach ($relative in $referenceFiles) {
  $p = Assert-WithinWorkspace (Join-Path $workspace $relative)
  $content = [IO.File]::ReadAllText($p)
  foreach ($name in $eventNames) {
    if ($relative -eq '项目说明.md' -or $relative.EndsWith('.py')) { $content = $content.Replace('比赛资料/智能体大赛/' + $name, '比赛资料/智能体大赛/赛事资料/' + $name) }
    else { $content = $content.Replace($name, '赛事资料/' + $name) }
  }
  [IO.File]::WriteAllText($p,$content,[Text.UTF8Encoding]::new($false))
}
Write-Output "已移动并核对 $($moves.Count) 个文件；没有删除或覆盖文件。"
