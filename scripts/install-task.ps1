<#
.SYNOPSIS
  Реєструє синхронізатор у Планувальнику завдань Windows.

.DESCRIPTION
  Щодня з -Start, далі кожні -EveryMinutes хвилин протягом -Hours годин.
  - «Запускати якнайшвидше після пропущеного запуску» (ПК увімкнули пізніше).
  - Друга копія не стартує, поки працює перша; тайм-аут 10 хв.
  - Тип входу S4U: працює у фоні без вікна консолі й без збереження пароля
    (запускати PowerShell від імені адміністратора).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1
  powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1 -Start 09:00 -Hours 11
  powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1 -Uninstall
#>
param(
  [string]$InstallDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
  [string]$TaskName = 'ProcraftSync',
  [string]$Start = '08:00',
  [int]$Hours = 12,
  [int]$EveryMinutes = 15,
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  throw 'Потрібні права адміністратора: Пуск -> PowerShell -> правою кнопкою -> "Запуск від імені адміністратора", і повторіть.'
}

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Завдання '$TaskName' видалено."
  exit 0
}

$node = (Get-Command node.exe).Source
if (-not (Test-Path (Join-Path $InstallDir 'config.json'))) { throw "Немає $InstallDir\config.json" }
if (-not (Test-Path (Join-Path $InstallDir '.env'))) { throw "Немає $InstallDir\.env" }

$action = New-ScheduledTaskAction -Execute $node -Argument 'src\index.js sync' -WorkingDirectory $InstallDir

$trigger = New-ScheduledTaskTrigger -Daily -At $Start
$repeat = New-ScheduledTaskTrigger -Once -At $Start `
  -RepetitionInterval (New-TimeSpan -Minutes $EveryMinutes) -RepetitionDuration (New-TimeSpan -Hours $Hours)
$trigger.Repetition = $repeat.Repetition

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Principal $principal -Description 'Синхронізація цін і залишків УкрСклад -> procraftshop.com' -Force | Out-Null

Write-Host "Завдання '$TaskName' зареєстровано: щодня з $Start, кожні $EveryMinutes хв протягом $Hours год."
Write-Host "Node: $node"
Write-Host "Папка: $InstallDir"
Write-Host "Запустити зараз:  Start-ScheduledTask -TaskName $TaskName"
Write-Host "Журнал:           $InstallDir\logs\"
