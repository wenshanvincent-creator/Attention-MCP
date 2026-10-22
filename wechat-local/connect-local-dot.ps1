# Reuse only the existing Attention WeChat tunnel, not the Attention tunnel.
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$privateRoot=Join-Path $projectRoot 'attention-agent/.attention'
$client=Join-Path $privateRoot 'tools/tunnel-client.exe'
$profiles=Join-Path $privateRoot 'wechat-local/tunnel-profiles'
$keyPath=Join-Path $privateRoot 'tunnel-runtime-key.dpapi'
$profile='attention-wechat-local'
$tunnelId='tunnel_6ad343c0bd888191a815b8ed3472d914'
$previousKey=$env:CONTROL_PLANE_API_KEY
$previousHealth=$env:HEALTH_LISTEN_ADDR
$secureKey=(Get-Content -LiteralPath $keyPath -Raw).Trim()|ConvertTo-SecureString
$keyPointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
try{
    $env:CONTROL_PLANE_API_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer)
    $env:HEALTH_LISTEN_ADDR='127.0.0.1:0'
    $profilePath=Join-Path $profiles "$profile.yaml"
    if(-not(Test-Path -LiteralPath $profilePath)){
        & $client init --profile $profile --profile-dir $profiles --tunnel-id $tunnelId --mcp-server-url http://127.0.0.1:14321/mcp --health-listen-addr 127.0.0.1:0
        if($LASTEXITCODE-ne 0){throw 'WeChat tunnel profile initialization failed.'}
    }
    & $client doctor --profile $profile --profile-dir $profiles --explain
    if($LASTEXITCODE-ne 0){throw 'WeChat tunnel diagnosis failed; no connection success claimed.'}
    & $client runtimes connect --alias $profile --profile $profile --profile-dir $profiles --tunnel-id $tunnelId --mcp-server-url http://127.0.0.1:14321/mcp --runtime-api-key env:CONTROL_PLANE_API_KEY
    if($LASTEXITCODE-ne 0){throw 'WeChat managed runtime startup failed.'}
    $statusJson=& $client runtimes status $profile --json
    if($LASTEXITCODE-ne 0){throw 'Cannot inspect WeChat managed runtime.'}
    $status=$statusJson|ConvertFrom-Json
    $status|Select-Object alias,runtime_state,process_running,healthy,ready,ui_url|ConvertTo-Json
    if(-not$status.process_running-or-not$status.healthy-or-not$status.ready){throw 'WeChat tunnel is not ready.'}
}finally{
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer)
    $secureKey.Dispose()
    $env:CONTROL_PLANE_API_KEY=$previousKey
    $env:HEALTH_LISTEN_ADDR=$previousHealth
}
