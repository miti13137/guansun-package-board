$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Set-Location $PSScriptRoot
$taskName = 'GuansunPackageSync-' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$form = New-Object Windows.Forms.Form
$form.Text = '觀日大地包裹同步 V2.0'
$form.ClientSize = New-Object Drawing.Size(680, 180)
$label = New-Object Windows.Forms.Label
$label.SetBounds(15, 15, 650, 90)
$form.Controls.Add($label)
function Add-Action($title, $x, $action) {
    $button = New-Object Windows.Forms.Button
    $button.Text = $title
    $button.SetBounds($x, 115, 150, 38)
    $button.Add_Click($action)
    $form.Controls.Add($button)
}
Add-Action '立即同步／啟動' 15 {
    New-Item 'sync-now' -ItemType File -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName
}
Add-Action '停止同步' 180 { Stop-ScheduledTask -TaskName $taskName }
Add-Action '登入智生活' 345 {
    if ((Get-ScheduledTask -TaskName $taskName).State -eq 'Running') {
        [Windows.Forms.MessageBox]::Show('請先按「停止同步」，再登入智生活。') | Out-Null
        return
    }
    Start-Process node.exe -ArgumentList 'worker.mjs login' -WorkingDirectory $PSScriptRoot
}
Add-Action '開啟戶別設定' 510 { Start-Process notepad.exe -ArgumentList 'households.json' }
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 1000
$timer.Add_Tick({
    $task = Get-ScheduledTask -TaskName $taskName
    $state = if ($task.State -eq 'Running') { '執行中' } else { '已停止' }
    $label.Text = "同步程式：$state"
    if (Test-Path 'status.json') {
        try {
            $data = Get-Content 'status.json' -Raw -Encoding UTF8 | ConvertFrom-Json
            $last = if ($data.lastSuccess) { ([datetime]$data.lastSuccess).ToLocalTime().ToString('yyyy/MM/dd HH:mm:ss') } else { '尚未成功' }
            $label.Text += "`n$($data.message)`n最後成功：$last"
        } catch {}
    }
})
$timer.Start()
try { $form.ShowDialog() | Out-Null } finally { $timer.Dispose(); $form.Dispose() }
