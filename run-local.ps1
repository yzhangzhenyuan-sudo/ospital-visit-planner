$ErrorActionPreference = "Stop"

$repositoryRoot = $PSScriptRoot
$environmentFile = Join-Path $repositoryRoot ".env"

if (-not (Test-Path -LiteralPath $environmentFile)) {
  Write-Host "未找到 .env。先复制 .env.example，填写 AMAP_WEB_KEY 后再运行。"
  Copy-Item -LiteralPath (Join-Path $repositoryRoot ".env.example") -Destination $environmentFile
  Write-Host "已创建 $environmentFile"
  exit 1
}

$previousLocation = Get-Location
Set-Location -LiteralPath $repositoryRoot
Write-Host "启动看病出行管家 http://127.0.0.1:8000"
Write-Host "按 Ctrl+C 停止服务。不会打印 AMAP_WEB_KEY。"
& node --env-file=.env server.js
$nodeExitCode = $LASTEXITCODE
Set-Location -LiteralPath $previousLocation
exit $nodeExitCode
