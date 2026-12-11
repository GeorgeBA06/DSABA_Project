# Load the procurement dataset through the API. Requires Python 3.9+.
param(
    [string]$ApiUrl = 'http://127.0.0.1:8082/api/v1',
    [string]$AdminLogin = 'admin',
    [string]$Batch = ''
)

$ErrorActionPreference = 'Stop'
$scriptArguments = @(
    '-B',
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
