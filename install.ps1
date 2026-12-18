# Vulnerix v3.1.0 installer - Windows (PowerShell). Run from the Vulnerix folder:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
# Needs: Docker Desktop (running), Git, Python 3.10+. All logic is in install.py.
Set-Location $PSScriptRoot
$py = $null
foreach ($c in @("python", "py")) {
    $cmd = Get-Command $c -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -notlike "*WindowsApps*") { $py = $c; break }
}
if (-not $py) {
    Write-Host "[STOP] Python not found. Install Python 3 from https://www.python.org/downloads/ (tick 'Add python.exe to PATH')." -ForegroundColor Red
    exit 1
}
& $py install.py @args
exit $LASTEXITCODE
