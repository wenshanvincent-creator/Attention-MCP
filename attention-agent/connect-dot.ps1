param([switch]$UpdateKey)
$ErrorActionPreference = 'Stop'
# This launcher runs in Windows PowerShell; inherited PowerShell 7 module paths
# can load an incompatible Microsoft.PowerShell.Security module.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
Import-Module Microsoft.PowerShell.Security -ErrorAction Stop
$attentionRoot = $PSScriptRoot
if (Test-Path -LiteralPath (Join-Path $attentionRoot '.attention/deploy/cloud.json')) {
    Write-Host 'Attention now runs in the cloud. Its private tunnel starts with the server; do not start a second local tunnel.'
    return
}
$attentionClient = Join-Path $attentionRoot '.attention/tools/tunnel-client.exe'
$attentionProfiles = Join-Path $attentionRoot '.attention/tunnel-profiles'
$attentionKeyPath = Join-Path $attentionRoot '.attention/tunnel-runtime-key.dpapi'
$attentionTunnelId = 'tunnel_6ad0b79c99488191916b2a33cf35c291'

if (-not (Test-Path -LiteralPath $attentionClient)) { throw 'Tunnel client is missing. Please finish installation first.' }
if ($UpdateKey -or -not (Test-Path -LiteralPath $attentionKeyPath)) {
    Write-Host 'Paste the OpenAI runtime API key below. Input is hidden; do not paste it into chat.'
    $attentionSecureKey = Read-Host 'OpenAI runtime key' -AsSecureString
    if ($attentionSecureKey.Length -eq 0) { throw 'No key entered. Nothing was connected.' }
    $attentionSecureKey | ConvertFrom-SecureString | Set-Content -LiteralPath $attentionKeyPath
} else {
    $attentionSecureKey = (Get-Content -LiteralPath $attentionKeyPath -Raw).Trim() | ConvertTo-SecureString
}

$attentionPreviousKey = $env:CONTROL_PLANE_API_KEY
$attentionPreviousHealth = $env:HEALTH_LISTEN_ADDR
$attentionKeyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($attentionSecureKey)
try {
    $env:CONTROL_PLANE_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($attentionKeyPointer)
    $env:HEALTH_LISTEN_ADDR = '127.0.0.1:0'
    $attentionNode = (Get-Command node.exe).Source.Replace('\','/')
    $attentionPortableRoot = $attentionRoot.Replace('\','/')
    $attentionCommand = '"' + $attentionNode + '" "' + $attentionPortableRoot + '/node_modules/tsx/dist/cli.mjs" "' + $attentionPortableRoot + '/src/mcp-stdio.ts"'
    # Windows PowerShell's native argument binder strips nested quotes unless escaped.
    $attentionNativeCommand = $attentionCommand.Replace('"','\"')
    & $attentionClient init --force --sample sample_mcp_stdio_local --profile attention-dot --profile-dir $attentionProfiles --tunnel-id $attentionTunnelId --mcp-command $attentionNativeCommand --health-listen-addr 127.0.0.1:0
    if ($LASTEXITCODE -ne 0) { throw 'Unable to configure the local MCP command.' }
    & $attentionClient doctor --profile attention-dot --profile-dir $attentionProfiles --explain
    if ($LASTEXITCODE -ne 0) { throw 'Connection checks failed. Check key permissions and network; no successful connection is claimed.' }
    & $attentionClient runtimes connect --alias attention-dot --profile attention-dot --profile-dir $attentionProfiles --tunnel-id $attentionTunnelId --mcp-command $attentionNativeCommand --runtime-api-key env:CONTROL_PLANE_API_KEY
    if ($LASTEXITCODE -ne 0) { throw 'Managed tunnel startup failed.' }
    $attentionStatusJson = & $attentionClient runtimes status attention-dot --json
    if ($LASTEXITCODE -ne 0) { throw 'Unable to verify managed tunnel status.' }
    $attentionStatus = $attentionStatusJson | ConvertFrom-Json
    $attentionStatus | Select-Object alias,runtime_state,process_running,healthy,ready,ui_url | ConvertTo-Json
    if (-not $attentionStatus.process_running -or -not $attentionStatus.healthy -or -not $attentionStatus.ready) {
        throw 'Tunnel has not reached a healthy ready state. Inspect the local status before connecting ChatGPT.'
    }
    Write-Host 'Next: add a custom MCP plugin in ChatGPT, select this tunnel, then call attention_status.'
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($attentionKeyPointer)
    $attentionSecureKey.Dispose()
    $env:CONTROL_PLANE_API_KEY = $attentionPreviousKey
    $env:HEALTH_LISTEN_ADDR = $attentionPreviousHealth
}
