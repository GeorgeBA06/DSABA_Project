# Run from PowerShell with Python 3.9+ installed.
param(
    [string]$ApiUrl = 'http://127.0.0.1:8082/api/v1',
    [string]$AdminLogin = 'admin',
    [string]$Batch = ''
)

$ErrorActionPreference = 'Stop'
$scriptArguments = @(
    (Join-Path $PSScriptRoot 'seed-demo.py'),
    '--api', $ApiUrl,
    '--admin-login', $AdminLogin
)
if ($Batch) {
    $scriptArguments += @('--batch', $Batch)
}
if (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3 @scriptArguments
}
else {
    & python @scriptArguments
}
exit $LASTEXITCODE
