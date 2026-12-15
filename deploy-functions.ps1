param(
    [string]$FunctionName = ""
)
# Deploy Vulnerix edge functions into the Supabase stack (Windows).
# Deploys every folder in supabase\functions that has an index.ts.
# Usage: .\deploy-functions.ps1 [function-name]
Set-Location $PSScriptRoot
$SOURCE = "supabase\functions"
$SupabaseDocker = if ($env:SUPABASE_DOCKER_DIR) { $env:SUPABASE_DOCKER_DIR } else { "..\supabase\docker" }
$TARGET = Join-Path $SupabaseDocker "volumes\functions"
$CONTAINER = if ($env:FUNCTIONS_CONTAINER) { $env:FUNCTIONS_CONTAINER } else { "supabase-edge-functions" }

if (-not (Test-Path $TARGET)) {
    Write-Host "[ERROR] $TARGET not found. Set SUPABASE_DOCKER_DIR to your supabase\docker folder." -ForegroundColor Red
    exit 1
}
$all = Get-ChildItem $SOURCE -Directory | Where-Object { Test-Path (Join-Path $_.FullName "index.ts") } | ForEach-Object { $_.Name }
if ($FunctionName -ne "") {
    if (-not ($all -contains $FunctionName)) {
        Write-Host "[ERROR] Unknown function '$FunctionName'. Available: $($all -join ', ')" -ForegroundColor Red
        exit 1
    }
    $toDeploy = @($FunctionName)
} else {
    $toDeploy = $all
}
Write-Host "Deploying $($toDeploy.Count) function(s) to $TARGET ..." -ForegroundColor Cyan
foreach ($fn in $toDeploy) {
    $dst = Join-Path $TARGET $fn
    if (-not (Test-Path $dst)) { New-Item -ItemType Directory -Path $dst | Out-Null }
    Copy-Item -Recurse -Force (Join-Path $SOURCE "$fn\*") "$dst\"
    Write-Host "  [OK] $fn" -ForegroundColor Green
}
Write-Host "Restarting $CONTAINER ..." -ForegroundColor Cyan
docker restart $CONTAINER | Out-Null
if ($LASTEXITCODE -eq 0) {
    Write-Host "Done. Functions are live." -ForegroundColor Green
} else {
    Write-Host "[ERROR] Could not restart $CONTAINER." -ForegroundColor Red
    exit 1
}
