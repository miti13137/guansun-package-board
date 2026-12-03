$ErrorActionPreference = 'Stop'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$taskName = "GuansunPackageSync-$sid"
$path = Join-Path $env:LOCALAPPDATA 'GuansunPackageSync'
if ((Read-Host '輸入 YES 移除同步程式、本機金鑰、登入狀態與戶別對照表') -cne 'YES') { return }
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $taskName
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
}
$shell = New-Object -ComObject WScript.Shell
$link = Join-Path $shell.SpecialFolders('Desktop') '觀日大地包裹同步.lnk'
if (Test-Path $link) { Remove-Item $link -Force }
Set-Location $env:LOCALAPPDATA
if (Test-Path $path) { Remove-Item $path -Recurse -Force }
