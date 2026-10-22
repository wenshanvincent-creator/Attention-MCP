# Read-only one-hour local container observation. Does not qualify message delivery.
param([Parameter(Mandatory=$true)][string]$EvidenceDirectory)
$ErrorActionPreference='Stop'
$dockerPath=Join-Path $env:USERPROFILE 'AppData/Local/Programs/DockerDesktop/resources/bin/docker.exe'
$statePath=Join-Path $EvidenceDirectory 'resource-observation-1018.json'
$eventsPath=Join-Path $EvidenceDirectory 'resource-observation-1018.jsonl'
if(Test-Path -LiteralPath $statePath){throw 'Observation already exists; inspect it instead of restarting.'}
$started=[DateTimeOffset]::UtcNow
$state=[ordered]@{status='observing';observer_pid=$PID;started_at=$started.ToString('o');ends_at=$started.AddHours(1).ToString('o');samples=0;errors=@();delivery_qualified=$false}
$identities=@{}
try{
    do{
        foreach($name in @('attention-wechat-local-desktop-1','attention-wechat-local-mcp-1')){
            $raw=& $dockerPath inspect --format '{{json .State}}' $name
            if($LASTEXITCODE-ne 0){throw "Cannot inspect $name; no restart performed"}
            $item=$raw|ConvertFrom-Json
            if(-not $item.Running-or$item.OOMKilled-or$item.Restarting){throw "Container is not healthy: $name"}
            if($identities.ContainsKey($name)){
                if($item.Pid-ne$identities[$name]){throw "Container PID changed: $name"}
            }else{$identities[$name]=$item.Pid}
            $sample=[ordered]@{at=[DateTimeOffset]::UtcNow.ToString('o');container=$name;running=$item.Running;oom=$item.OOMKilled;pid=$item.Pid}
            $stats=& $dockerPath stats --no-stream --format '{{.MemUsage}}|{{.CPUPerc}}' $name
            if($LASTEXITCODE-ne 0){throw "Cannot read resource sample: $name"}
            $sample.resources=$stats
            ($sample|ConvertTo-Json -Compress)|Add-Content -LiteralPath $eventsPath -Encoding utf8
        }
        $state.samples++
        $state.last_heartbeat=[DateTimeOffset]::UtcNow.ToString('o')
        $state|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $statePath -Encoding utf8
        if([DateTimeOffset]::UtcNow-ge$started.AddHours(1)){break}
        Start-Sleep -Seconds 300
    }while($true)
    $state.status='resource_observation_complete'
}catch{
    $state.status='failed'
    $state.errors+= $_.Exception.Message
}finally{
    $state.finished_at=[DateTimeOffset]::UtcNow.ToString('o')
    $state|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $statePath -Encoding utf8
}
