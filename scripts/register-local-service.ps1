$ErrorActionPreference = 'Stop'

$project = Split-Path -Parent $PSScriptRoot
$nodePath = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$runner = Join-Path $PSScriptRoot 'run-local-hidden.vbs'
$server = Join-Path $project 'server\local.mjs'
$taskName = 'WPS Toolbox Local Service'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name

& $nodePath (Join-Path $PSScriptRoot 'build.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Could not build WPS Toolbox.' }

$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$arguments = '//B //NoLogo "{0}" "{1}" "{2}"' -f $runner, $nodePath, $server
$action = New-ScheduledTaskAction -Execute (Join-Path $env:WINDIR 'System32\wscript.exe') -Argument $arguments -WorkingDirectory $project
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName -Principal $principal -Trigger $trigger -Action $action -Settings $settings `
    -Description 'Serves this user''s WPS Toolbox add-in on 127.0.0.1:3889.' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
