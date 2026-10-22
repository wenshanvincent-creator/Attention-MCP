param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSCommandPath
if (Test-Path -LiteralPath (Join-Path $taskRoot '.attention/deploy/cloud.json')) {
    & (Join-Path $taskRoot 'start-cloud-attention.ps1') -NoBrowser:$NoBrowser
    return
}
$taskData = Join-Path $taskRoot '.attention'
$taskUrl = 'http://127.0.0.1:4318'
New-Item -ItemType Directory -Path $taskData -Force | Out-Null
function Get-AttentionStatus {
    try { Invoke-RestMethod -Uri ($taskUrl + '/health') -TimeoutSec 2 } catch { $null }
}
$taskStatus = Get-AttentionStatus
if (-not $taskStatus -or $taskStatus.service -ne 'Attention') {
    $taskNode = (Get-Command node.exe -ErrorAction Stop).Source
    $taskRunner = Join-Path $taskRoot 'node_modules\tsx\dist\cli.mjs'
    $taskServer = Join-Path $taskRoot 'src\server.ts'
    if (-not (Test-Path -LiteralPath $taskRunner)) { throw '请先在项目目录运行 npm install。' }
    $taskProcess = Start-Process -FilePath $taskNode -ArgumentList @(('"' + $taskRunner + '"'), ('"' + $taskServer + '"')) -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $taskData 'runner.stdout.log') -RedirectStandardError (Join-Path $taskData 'runner.stderr.log')
    $taskProcess.Id | Set-Content -LiteralPath (Join-Path $taskData 'runner.pid')
    for ($taskAttempt = 0; $taskAttempt -lt 30; $taskAttempt++) {
        Start-Sleep -Milliseconds 500
        $taskStatus = Get-AttentionStatus
        if ($taskStatus -and $taskStatus.service -eq 'Attention') { break }
        if ($taskProcess.HasExited) { throw 'Attention 启动失败，请查看 .attention 中的运行日志。' }
    }
    if (-not $taskStatus -or $taskStatus.service -ne 'Attention') { throw 'Attention 尚未启动，请稍后重试。' }
}
if (-not $NoBrowser) { Start-Process $taskUrl }
Write-Output ('Attention 已运行：' + $taskUrl)
