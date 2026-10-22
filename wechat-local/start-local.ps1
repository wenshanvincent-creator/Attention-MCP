# Explicit local startup. Docker Desktop must already be running.
# No historical send tests, cloud services, tunnel or automatic replies are started.
$ErrorActionPreference = 'Stop'
$localRoot = $PSScriptRoot
$dockerPath = Join-Path $env:USERPROFILE 'AppData/Local/Programs/DockerDesktop/resources/bin/docker.exe'
$desktopName = 'attention-wechat-local-desktop-1'
$mcpName = 'attention-wechat-local-mcp-1'
function Invoke-LocalDocker {
    param([string[]]$Arguments)
    $result = & $dockerPath @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'Local Docker operation failed; no restart or retry performed.' }
    return $result
}
Invoke-LocalDocker @('info','--format','{{.OSType}}') | Out-Null
Invoke-LocalDocker @('compose','--project-directory',$localRoot,'-f',"$localRoot/compose.yaml",'up','-d','--no-deps','desktop') | Out-Null

# Frozen desktop startup removes its filesystem socket; share only a private Unix
# bridge. Existing processes are preserved, never terminated for a fresh start.
$bridgeProbe = @'
from pathlib import Path
import socket
p=Path('/tmp/.X11-unix/X1')
if p.exists():
    s=socket.socket(socket.AF_UNIX)
    s.connect(str(p))
    s.close()
    print('ready')
else:
    print('missing')
'@
$bridgeState = Invoke-LocalDocker @('exec','-u','abc',$desktopName,'/lsiopy/bin/python3','-c',$bridgeProbe)
if ($bridgeState.Trim() -eq 'missing') {
    Invoke-LocalDocker @('cp',"$localRoot/x11-bridge.py", "${desktopName}:/config/attention-filehelper/x11-bridge.py") | Out-Null
    Invoke-LocalDocker @('exec',$desktopName,'chown','1000:1000','/tmp/.X11-unix') | Out-Null
    Invoke-LocalDocker @('exec','-d','-u','abc',$desktopName,'/lsiopy/bin/python3','/config/attention-filehelper/x11-bridge.py') | Out-Null
}

# Always locate the current owned main window; never reuse a former PID binding.
# If phone confirmation is pending, this fails instead of sending or guessing.
foreach ($source in @('bootstrap-filehelper.py','source/verify-desktop-identity.py','source/health-desktop.py')) {
    $leaf = Split-Path $source -Leaf
    Invoke-LocalDocker @('cp',"$localRoot/$source", "${desktopName}:/config/attention-filehelper/$leaf") | Out-Null
}
Invoke-LocalDocker @('exec','-u','abc',$desktopName,'/lsiopy/bin/python3','/config/attention-filehelper/bootstrap-filehelper.py') | Out-Null
Invoke-LocalDocker @('exec','-u','abc',$desktopName,'/lsiopy/bin/python3','/config/attention-filehelper/verify-desktop-identity.py') | Out-Null
$health = (Invoke-LocalDocker @('exec','-u','abc',$desktopName,'/lsiopy/bin/python3','/config/attention-filehelper/health-desktop.py')) | ConvertFrom-Json
if (-not $health.ready) { throw "WeChat is not ready: $($health.reason). Check login; no send attempted." }
Invoke-LocalDocker @('compose','--project-directory',$localRoot,'-f',"$localRoot/compose.yaml",'-f',"$localRoot/compose.mcp.yaml",'--profile','mcp','up','-d','--no-deps','mcp') | Out-Null
Write-Output 'Local WeChat and MCP started. No messages sent. The PC must stay powered on and awake.'
