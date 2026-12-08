$ErrorActionPreference = 'Stop'
Get-Command node.exe, npm.cmd | Out-Null
$version = [int](((& node.exe --version).TrimStart('v')).Split('.')[0])
if ($version -lt 22) { throw '請先安裝 Node.js 22 或更新版。' }
$path = Join-Path $env:LOCALAPPDATA 'GuansunPackageSync'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$taskName = "GuansunPackageSync-$sid"
if ((Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue).State -eq 'Running') {
    throw '請先從管理介面停止同步再安裝更新。'
}
New-Item $path -ItemType Directory -Force | Out-Null
if (Test-Path (Join-Path $PSScriptRoot 'worker.mjs')) {
    throw '請從解壓縮後的 windows 資料夾執行安裝。'
}
Copy-Item (Join-Path $PSScriptRoot '..\sync\*') $path -Force
foreach ($name in 'Manage.ps1','Run.ps1','Uninstall.ps1') {
    Copy-Item (Join-Path $PSScriptRoot $name) $path -Force
}
Set-Location $path
& npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE) { throw '同步元件安裝失敗。' }
if (!(Test-Path 'households.json')) { '{}' | Set-Content 'households.json' -Encoding UTF8 }
if (!(Test-Path 'secret.dpapi')) {
    $secret = Read-Host '輸入 Supabase 秘密金鑰（不顯示）' -AsSecureString
    if ($secret.Length -eq 0) { throw '未輸入秘密金鑰。' }
    $secret | ConvertFrom-SecureString | Set-Content 'secret.dpapi' -Encoding ASCII
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$pwsh = Join-Path $PSHOME 'powershell.exe'
$action = New-ScheduledTaskAction -Execute $pwsh -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$path\Run.ps1`"" -WorkingDirectory $path
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit ([timespan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut((Join-Path $shell.SpecialFolders('Desktop') '觀日大地包裹同步.lnk'))
$link.TargetPath = $pwsh
$link.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$path\Manage.ps1`""
$link.WorkingDirectory = $path
$link.Save()
& "$path\Manage.ps1"
