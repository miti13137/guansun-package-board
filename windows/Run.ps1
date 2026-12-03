$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$key = Get-Content -Raw 'secret.dpapi' | ConvertTo-SecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($key)
try {
    [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) | & node.exe worker.mjs *> $null
    exit $LASTEXITCODE
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}
