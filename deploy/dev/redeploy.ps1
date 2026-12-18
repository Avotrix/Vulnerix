# Fresh Vulnerix deployment on the Windows dev host, used by .github/workflows/dev-deploy.yml.
# Needs PowerShell 7 (pwsh), Docker Desktop (running), Git and Python 3.10+, and an elevated account
# (the installer registers Task Scheduler jobs as SYSTEM).
#
# Every run:
#   1. removes the previous dev deployment in $VX_DEV_ROOT (containers, database, Supabase folder,
#      scheduled tasks). Containers of any other project are never touched: if another Supabase
#      install holds the container names Vulnerix needs, the run stops instead.
#   2. copies the checked-out code to $VX_DEV_ROOT\Vulnerix
#   3. runs install.py with no questions
#   4. runs check_install.py --quick and deploy/dev/smoke_test.py
#
# NVD API key: NVD_API_KEY, else the file $VX_NVD_KEY_FILE on this host (C:\vulnerix-dev-secrets\nvd-api-key.txt)
# Optional: VX_ADMIN_PASSWORD (else one is generated once and kept in $VX_PASSWORD_FILE on this host),
#           VX_PASSWORD_FILE (C:\vulnerix-dev-secrets\admin-password.txt), VX_ADMIN_EMAIL (admin@vulnerix.dev), VX_HOST (192.168.102.1), VX_WEB_PORT (8080),
#           VX_API_PORT (8000), VX_DEV_ROOT (C:\vulnerix-dev), VX_NVD_START_YEAR (this year),
#           VX_REPORT (file for the Markdown summary)
$ErrorActionPreference = 'Continue'
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'

function Opt($name, $default) { $v = [Environment]::GetEnvironmentVariable($name); if ($v) { $v } else { $default } }
$Src       = (Resolve-Path "$PSScriptRoot\..\..").Path
$Root      = Opt 'VX_DEV_ROOT' 'C:\vulnerix-dev'
$App       = Join-Path $Root 'Vulnerix'
$SbDocker  = Join-Path $Root 'supabase\docker'
$WebPort   = Opt 'VX_WEB_PORT' '8080'
$ApiPort   = Opt 'VX_API_PORT' '8000'
$HostAddr  = Opt 'VX_HOST' '192.168.102.1'
$Admin     = Opt 'VX_ADMIN_EMAIL' 'admin@vulnerix.dev'
$NvdYear   = Opt 'VX_NVD_START_YEAR' (Get-Date).Year
$Report    = Opt 'VX_REPORT' (Join-Path $env:TEMP 'vulnerix-dev-report.md')
$LogDir    = Join-Path (Opt 'RUNNER_TEMP' $env:TEMP) 'vulnerix-dev-logs'
New-Item -ItemType Directory -Force $LogDir | Out-Null

$NvdFile = Opt 'VX_NVD_KEY_FILE' 'C:\vulnerix-dev-secrets\nvd-api-key.txt'
if (-not $env:NVD_API_KEY -and (Test-Path $NvdFile)) { $env:NVD_API_KEY = (Get-Content $NvdFile -Raw).Trim() }
if (-not $env:NVD_API_KEY) { Write-Host "::error::No NVD API key: set the NVD_API_KEY secret or put the key in $NvdFile on this host"; exit 1 }
Write-Host "::add-mask::$($env:NVD_API_KEY)"

# Dev admin password: the DEV_ADMIN_PASSWORD secret if set, else one generated on the first run and kept
# on this host only (readable by Administrators and SYSTEM), so it stays the same across deployments.
$PwFile = Opt 'VX_PASSWORD_FILE' 'C:\vulnerix-dev-secrets\admin-password.txt'
if (-not $env:VX_ADMIN_PASSWORD) {
  if (-not (Test-Path $PwFile)) {
    $dir = Split-Path $PwFile
    New-Item -ItemType Directory -Force $dir | Out-Null
    icacls $dir /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
    $sets = 'ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '#%+-=@_'
    $all = -join $sets
    $chars = @($sets | ForEach-Object { $_[[System.Security.Cryptography.RandomNumberGenerator]::GetInt32($_.Length)] })
    $chars += 1..16 | ForEach-Object { $all[[System.Security.Cryptography.RandomNumberGenerator]::GetInt32($all.Length)] }
    $pw = -join ($chars | Sort-Object { [System.Security.Cryptography.RandomNumberGenerator]::GetInt32(1000000) })
    Set-Content -Path $PwFile -Value $pw -NoNewline -Encoding ascii
    Write-Host "Generated the dev admin password and saved it in $PwFile"
  }
  $env:VX_ADMIN_PASSWORD = (Get-Content $PwFile -Raw).Trim()
}
Write-Host "::add-mask::$($env:VX_ADMIN_PASSWORD)"
if ($Root.TrimEnd('\').Length -le 3 -or $Root.TrimEnd('\') -eq $env:USERPROFILE) { Write-Host "VX_DEV_ROOT must be a folder of its own, not $Root"; exit 1 }

function Under-Root($path) { $path -and $path.Replace('/', '\').ToLower().StartsWith($Root.TrimEnd('\').ToLower() + '\') }
function Write-Report($lines) { Set-Content -Path $Report -Value ($lines -join "`n") -Encoding utf8 }

# ---------------------------------------------------------------- 1. teardown
Write-Host '::group::Remove the previous dev deployment'
Get-CimInstance Win32_Process -Filter "Name like 'python%'" |
  Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($App.ToLower()) } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-ScheduledTask -TaskPath '\Vulnerix\' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
if (Test-Path (Join-Path $SbDocker 'docker-compose.yml')) {
  Push-Location $SbDocker; docker compose down -v --remove-orphans; Pop-Location
}
docker rm -f vulnerix-frontend 2>$null | Out-Null
docker image rm -f vulnerix-frontend 2>$null | Out-Null
# Leftover supabase-* containers: ours (started from a folder under $Root) are removed;
# any other project's are left alone and the run stops, because Vulnerix needs those names.
$foreign = @()
foreach ($c in (docker ps -a --format '{{.Names}}' | Where-Object { $_ -like 'supabase-*' })) {
  $wd = docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' $c
  if (Under-Root $wd) { docker rm -f $c | Out-Null } else { $foreign += "$c ($wd)" }
}
if ($foreign) {
  $msg = "Another project's Supabase containers are on this host and use the names Vulnerix needs: $($foreign -join ', '). Nothing was changed. Stop that project or use another host."
  Write-Host "::error::$msg"
  Write-Report @('| Check | Result |', '|---|---|', "| Fresh install | ❌ not started |", '', $msg)
  exit 1
}
if (Test-Path $Root) {
  for ($i = 0; $i -lt 5 -and (Test-Path $Root); $i++) { Remove-Item -Recurse -Force $Root -ErrorAction SilentlyContinue; Start-Sleep 3 }
  if (Test-Path $Root) { Write-Host "::error::Could not delete $Root (a file is in use)"; exit 1 }
}
New-Item -ItemType Directory -Force $App | Out-Null
Write-Host '::endgroup::'

# ---------------------------------------------------------------- 2. copy code
Write-Host "::group::Copy the code under test to $App"
robocopy $Src $App /E /XD .git node_modules /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Write-Host "::error::copy failed (robocopy $LASTEXITCODE)"; exit 1 }
Write-Host "commit: $env:GITHUB_SHA"
Write-Host '::endgroup::'

# ---------------------------------------------------------------- 3. install
Write-Host '::group::Run the installer (no questions)'
$start = Get-Date
# Questions left after the flags: admin password, then "Keep Supabase Studio running?" (no).
"$($env:VX_ADMIN_PASSWORD)`nn`n" | & python "$App\install.py" `
  --site-url "http://${HostAddr}:$WebPort" --api-url "http://${HostAddr}:$ApiPort" `
  --web-port $WebPort --api-port $ApiPort --admin-email $Admin `
  --nvd-key $env:NVD_API_KEY --nvd-start-year $NvdYear --no-mail 2>&1 | Tee-Object "$LogDir\install.log"
$installRc = $LASTEXITCODE
$installSecs = [int]((Get-Date) - $start).TotalSeconds
Write-Host '::endgroup::'

# ---------------------------------------------------------------- 4. checks
$checkRc = 1; $smokeRc = 1
$py = "$App\.venv\Scripts\python.exe"
if ($installRc -eq 0) {
  Write-Host '::group::Install check (check_install.py --quick)'
  Push-Location $App
  & $py check_install.py --quick 2>&1 | Tee-Object "$LogDir\check_install.log"
  $checkRc = $LASTEXITCODE
  Pop-Location
  Write-Host '::endgroup::'
  Write-Host '::group::Smoke test (web app, API, admin login)'
  $env:VX_ADMIN_EMAIL = $Admin
  $env:VX_API_URL = "http://localhost:$ApiPort"
  $env:VX_WEB_URL = "http://localhost:$WebPort"
  $env:VX_PUBLIC_API_URL = "http://${HostAddr}:$ApiPort"
  & $py "$Src\deploy\dev\smoke_test.py" "$SbDocker\.env" 2>&1 | Tee-Object "$LogDir\smoke.log"
  $smokeRc = $LASTEXITCODE
  Write-Host '::endgroup::'
}

# ---------------------------------------------------------------- report
function Icon($rc) { if ($rc -eq 0) { '✅' } else { '❌' } }
function LastLine($f) { if (Test-Path $f) { (Get-Content $f -Tail 1).Trim() } else { '' } }
$containers = docker ps -a --filter name=supabase- --filter name=vulnerix-frontend --format "{{.Names}}`t{{.Status}}"
$r = @('| Check | Result |', '|---|---|', "| Fresh install (``install.py``, ${installSecs}s) | $(Icon $installRc) |")
if ($installRc -eq 0) {
  $r += "| Install check (``check_install.py --quick``) | $(Icon $checkRc) $(LastLine "$LogDir\check_install.log") |"
  $r += "| Smoke test (web app, API, admin login) | $(Icon $smokeRc) $(LastLine "$LogDir\smoke.log") |"
}
$r += '', "Web app: http://${HostAddr}:$WebPort  ·  API: http://${HostAddr}:$ApiPort  ·  admin: ``$Admin``", ''
$r += '<details><summary>Details</summary>', '', '```'
if ($installRc -ne 0) {
  $r += '--- last 40 lines of the installer'; $r += Get-Content "$LogDir\install.log" -Tail 40
} else {
  $bad = Select-String -Path "$LogDir\check_install.log" -Pattern '^\s+(FAIL|WARN)' | ForEach-Object { $_.Line }
  $r += $(if ($bad) { $bad } else { 'check_install: no FAIL or WARN lines' })
  $r += ''; $r += Select-String -Path "$LogDir\smoke.log" -Pattern '^\s+(FAIL|PASS)' | ForEach-Object { $_.Line }
}
$r += '', '--- containers'; $r += $containers; $r += '```', '</details>'
Write-Report $r

if ($installRc -eq 0 -and $checkRc -eq 0 -and $smokeRc -eq 0) { exit 0 } else { exit 1 }
