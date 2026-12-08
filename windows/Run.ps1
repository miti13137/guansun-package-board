$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$process = New-Object System.Diagnostics.Process
$process.StartInfo.FileName = (Get-Command node.exe -ErrorAction Stop).Source
$process.StartInfo.Arguments = 'worker.mjs'
$process.StartInfo.WorkingDirectory = $PSScriptRoot
$process.StartInfo.UseShellExecute = $false
$process.StartInfo.CreateNoWindow = $true
$process.StartInfo.RedirectStandardInput = $true
$process.StartInfo.RedirectStandardError = $true
try {
    $key = (Get-Content -Raw 'secret.dpapi').Trim() | ConvertTo-SecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($key)
    try {
        if (!$process.Start()) { throw '同步程式無法啟動。' }
        try {
            $process.StandardInput.WriteLine([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr))
        } finally {
            $process.StandardInput.Close()
        }
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
        $key.Dispose()
    }
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        $stderr | Set-Content 'startup-error.log' -Encoding UTF8
    }
    exit $process.ExitCode
} catch {
    $_.Exception.Message | Set-Content 'startup-error.log' -Encoding UTF8
    exit 1
} finally {
    $process.Dispose()
}
