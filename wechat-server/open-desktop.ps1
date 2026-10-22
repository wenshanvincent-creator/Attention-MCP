$ErrorActionPreference = 'Stop'
$sshPath = 'C:\Program Files\Git\usr\bin\ssh.exe'
$keyPath = 'C:\Users\wensh\Desktop\projects\Attention\attention-agent\.attention\deploy\attention-do-rsa'
$privateDir = 'C:\Users\wensh\Desktop\projects\Attention\attention-agent\.attention\deploy'
$cloud = Get-Content -LiteralPath (Join-Path $privateDir 'cloud.json') -Raw | ConvertFrom-Json
$sshTarget = 'root@' + $cloud.host
$knownHosts = Join-Path $privateDir 'known_hosts'
$loginPath = Join-Path $privateDir 'wechat-desktop-login.txt'
$sshCommon = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-o', "UserKnownHostsFile=$knownHosts", '-o', 'IdentitiesOnly=yes', '-i', $keyPath)

# The password stays in private local storage and is never printed.
$secret = & $sshPath @sshCommon $sshTarget 'cat /opt/wechat-server/.env'
if ($LASTEXITCODE -ne 0) { throw 'Cannot read the private desktop credential.' }
$password = ($secret | Where-Object { $_.StartsWith('WECHAT_DESKTOP_PASSWORD=') }).Substring(24)
if ([string]::IsNullOrWhiteSpace($password)) { throw 'Desktop credential is missing.' }
$loginText = "Address: http://127.0.0.1:13310`r`nUsername: attention`r`nPassword: $password`r`n"
if (-not (Test-Path -LiteralPath $loginPath)) {
    New-Item -ItemType File -Path $loginPath | Out-Null
}
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $loginPath /inheritance:r /grant:r "*$($currentSid):(F)" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Cannot restrict the desktop credential file.' }
[IO.File]::WriteAllText($loginPath, $loginText, [Text.UTF8Encoding]::new($false))
$secret = $null
$password = $null
$loginText = $null

$existingListener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 13310 -State Listen -ErrorAction SilentlyContinue
if ($existingListener) { throw 'Port 13310 is already in use; inspect the existing forward before starting another.' }
$forwardArgs = @('-N', '-T', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '-o', 'StrictHostKeyChecking=yes', '-o', "UserKnownHostsFile=$knownHosts", '-o', 'IdentitiesOnly=yes', '-i', $keyPath, '-L', '127.0.0.1:13310:127.0.0.1:3310', $sshTarget)
$forward = Start-Process -FilePath $sshPath -ArgumentList $forwardArgs -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $privateDir 'wechat-desktop-tunnel.log')
Write-Output "SSH desktop forward started, PID $($forward.Id). Credential file: $loginPath"
