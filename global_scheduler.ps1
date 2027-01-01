# global_scheduler.ps1 - Windows version of global_scheduler.sh (Task Scheduler "\Vulnerix\Scheduler", every 5 min).
# Jobs: 1) digest mails  2) per-user auto refresh of CVE matches  3) apply the NVD / CERT-IN fetch
# times from Admin > Settings to the "\Vulnerix\NVD daily" and "\Vulnerix\CERT-IN daily" tasks.
# Admin times are IST; tasks use this PC's time zone, so they are converted.
$ErrorActionPreference = "Continue"
$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Stamp = { (Get-Date).ToString("yyyy-MM-dd HH:mm:ss") }

function Get-EnvValue($file, $key) {
    if (-not (Test-Path $file)) { return "" }
    $line = Get-Content $file | Where-Object { $_ -match "^$key=" } | Select-Object -Last 1
    if (-not $line) { return "" }
    return ($line -replace "^$key=", "").Trim().Trim('"').Trim("'")
}
$BaseUrl = Get-EnvValue (Join-Path $ProjectDir ".env") "SCHEDULER_API_URL"
if (-not $BaseUrl) { $BaseUrl = "http://localhost:8000" }
$BaseUrl = $BaseUrl.TrimEnd("/")

function Psql($sql) {
    $r = $sql | docker exec -i supabase-db psql -U postgres -d postgres -A -t 2>$null
    return ($r | Out-String).Trim()
}
function Post($fn, $body, $srk) {
    try {
        $resp = Invoke-RestMethod -Method Post -Uri "$BaseUrl/functions/v1/$fn" -TimeoutSec 170 `
            -Headers @{ Authorization = "Bearer $srk" } -ContentType "application/json" -Body ($body | ConvertTo-Json -Compress)
        return ($resp | ConvertTo-Json -Compress -Depth 5)
    } catch { return "ERROR: $($_.Exception.Message)" }
}

# ---- CPE lookups: programs reported by agents that Vulnerix doesn't know yet are looked up in the NVD
#      CPE dictionary (cpe_worker.py). Started in the background so the jobs below aren't delayed; the worker
#      holds a lock file, so a run that starts while the previous one is still busy exits at once.
New-Item -ItemType Directory -Force -Path (Join-Path $ProjectDir "logs") | Out-Null
$CpePy = if (Test-Path (Join-Path $ProjectDir ".venv\Scripts\python.exe")) { ".venv\Scripts\python.exe" } else { "python" }
try {
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "$CpePy cpe_worker.py >> logs\cpe_worker.log 2>&1" `
        -WorkingDirectory $ProjectDir -WindowStyle Hidden | Out-Null
} catch { Write-Output "$(& $Stamp) global_scheduler[cpe]: could not start cpe_worker.py: $($_.Exception.Message)" }

# ---- Exploit data for "Fix these first" (threat_intel.py): known-exploited CVEs and exploit chances. Exits at
#      once unless an update is due (about once a day). Turn it off: set THREAT_INTEL="off" in .env.
try {
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "$CpePy threat_intel.py >> logs\threat_intel.log 2>&1" `
        -WorkingDirectory $ProjectDir -WindowStyle Hidden | Out-Null
} catch { Write-Output "$(& $Stamp) global_scheduler[threat]: could not start threat_intel.py: $($_.Exception.Message)" }
# ---- End-of-support dates (support_dates.py). Same rules. Turn it off: set SUPPORT_DATES="off" in .env.
try {
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "$CpePy support_dates.py >> logs\support_dates.log 2>&1" `
        -WorkingDirectory $ProjectDir -WindowStyle Hidden | Out-Null
} catch { Write-Output "$(& $Stamp) global_scheduler[support]: could not start support_dates.py: $($_.Exception.Message)" }
# ---- Places for the sign-in alert mails: loads the free DB-IP file once a month (ip_locations.py), in the background.
try {
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "$CpePy ip_locations.py >> logs\ip_locations.log 2>&1" `
        -WorkingDirectory $ProjectDir -WindowStyle Hidden | Out-Null
} catch { Write-Output "$(& $Stamp) global_scheduler[places]: could not start ip_locations.py: $($_.Exception.Message)" }

$Srk = (docker exec supabase-edge-functions sh -c 'printf %s "$SUPABASE_SERVICE_ROLE_KEY"' 2>$null | Out-String).Trim()

# ---- Telemetry: anonymous usage ping, at most once a day.
#      Sends only: install ID (random, e.g. tulip-4821-a1b2c3d4), Vulnerix version, OS, install date.
#      No tech stack, assets, CVEs, emails or other data from the database.
#      Turn it off: set TELEMETRY_URL="" in .env (the installer keeps your choice).
$CsStampFile = Join-Path $ProjectDir "logs\.telemetry_at"
$CsNow = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$CsLast = if (Test-Path $CsStampFile) { [int64]((Get-Content $CsStampFile -Raw).Trim()) } else { 0 }
if (($CsNow - $CsLast) -ge 86400) {
    Set-Content -Path $CsStampFile -Value "$CsNow" -Encoding ASCII
    $EnvFile = Join-Path $ProjectDir ".env"
    $CsEp = ""
    if ((Test-Path $EnvFile) -and (Select-String -Path $EnvFile -Pattern "^TELEMETRY_URL=" -Quiet)) {
        $CsEp = Get-EnvValue $EnvFile "TELEMETRY_URL"
    } else {
        # .env from before v3.1.0 (installer not re-run yet): old setting name, base64-encoded.
        $CsEnc = Get-EnvValue $EnvFile "CACHE_ENDPOINT"
        if ($CsEnc) { try { $CsEp = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($CsEnc)) } catch { $CsEp = "" } }
    }
    if (@("off", "false", "0", "no") -contains $CsEp.ToLower()) { $CsEp = "" }
    if ($CsEp) {
        try {
            $CsBody = @{
                instance_id  = (Get-EnvValue (Join-Path $ProjectDir ".env") "VULNERIX_INSTALL_ID")
                version      = (Get-EnvValue (Join-Path $ProjectDir ".env") "VULNERIX_VERSION")
                os           = "windows"
                install_date = (Get-EnvValue (Join-Path $ProjectDir ".env") "VULNERIX_INSTALL_DATE")
            } | ConvertTo-Json -Compress
            Invoke-RestMethod -Method Post -Uri $CsEp -TimeoutSec 5 -ContentType "application/json" -Body $CsBody | Out-Null
        } catch { }
    }
}

# ---- Job 1: digest
if ($Srk) {
    Write-Output "$(& $Stamp) global_scheduler[digest]: $(Post 'send-notifications' @{ trigger = 'scheduled' } $Srk)"
    # Sign-in alert mails that were not sent right after the sign-in.
    Write-Output "$(& $Stamp) global_scheduler[login-alert]: $(Post 'login-alert' @{} $Srk)"
} else {
    Write-Output "$(& $Stamp) global_scheduler[digest]: no service role key (is Docker running?), skipped"
}

# ---- Job 2: per-user refresh (user interval, else admin engineSchedule)
$admin = Psql "SELECT COALESCE(settings->>'engineEnabled','true') || '|' || COALESCE(settings->>'engineSchedule','manual') || '|' || COALESCE(settings->>'engineScheduleCustomValue','6') || '|' || COALESCE(settings->>'engineScheduleCustomUnit','hours') FROM public.admin_settings LIMIT 1;"
$a = ($admin -replace "\s", "").Split("|")
$engOn = if ($a.Length -ge 1 -and $a[0]) { $a[0] } else { "true" }
$adminMin = 0
if ($a.Length -ge 4) {
    switch ($a[1]) {
        "hourly" { $adminMin = 60 } "daily" { $adminMin = 1440 } "weekly" { $adminMin = 10080 }
        "custom" { $v = [int]("0" + $a[2]); $adminMin = if ($a[3] -eq "days") { $v * 1440 } else { $v * 60 } }
    }
}
if ($engOn -eq "false") {
    Write-Output "$(& $Stamp) global_scheduler[refresh]: engine disabled by admin, skipping all refreshes"
} else {
    $users = Psql "SELECT email_id || '|' || COALESCE(auto_refresh_enabled,false)::text || '|' || COALESCE(refresh_interval_minutes,0)::text || '|' || COALESCE(EXTRACT(EPOCH FROM last_engine_run_at)::bigint,0)::text || '|' || COALESCE(cron_schedule_type,'immediate') FROM public.user_settings WHERE email_enabled = true;"
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    foreach ($row in ($users -split "`n")) {
        $f = $row.Trim().Split("|"); if ($f.Length -lt 5) { continue }
        $email = $f[0]
        if ($email -notmatch '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$') { Write-Output "$(& $Stamp) global_scheduler[refresh]: skipped unsafe email value"; continue }
        $eff = if ($f[1] -eq "true" -and [int]$f[2] -gt 0) { [int]$f[2] } else { $adminMin }
        if ($eff -le 0) { continue }
        $last = [int64]$f[3]
        if ($last -eq 0 -or ($now - $last) -ge ($eff * 60)) {
            if (-not $Srk) { continue }
            Write-Output "$(& $Stamp) global_scheduler[refresh]: $email (eff=${eff}m) -> $(Post 'cve-engine' @{ trigger = 'scheduled'; targetEmail = $email } $Srk)"
            Psql "UPDATE public.user_settings SET last_engine_run_at = now() WHERE email_id = '$email';" | Out-Null
            if ($f[4] -eq "immediate") {
                Write-Output "$(& $Stamp) global_scheduler[notify-immediate]: $email -> $(Post 'send-notifications' @{ trigger = 'immediate_post_refresh'; targetEmail = $email } $Srk)"
            }
        }
    }
}

# ---- Job 3: fetch times from Admin settings -> the two scheduled tasks
$row = Psql "SELECT COALESCE(settings->>'nvdFetchTime','20:30') || '|' || COALESCE(settings->>'certInFetchTime','19:30') || '|' || COALESCE(settings->>'cveSourceEnabled','true') || '|' || COALESCE(settings->>'certInSourceEnabled','true') || '|' || COALESCE(settings->>'nvdFetchFrequency','daily') || '|' || COALESCE(settings->>'certInFetchFrequency','daily') || '|' || COALESCE(settings->>'nvdFetchDay','monday') || '|' || COALESCE(settings->>'certInFetchDay','monday') FROM public.admin_settings LIMIT 1;"
if (-not $row) { $row = "20:30|19:30|true|true|daily|daily|monday|monday" }
$p = ($row -replace "\s", "").Split("|")

function IstToLocal($hhmm) {
    $h, $m = $hhmm.Split(":") | ForEach-Object { [int]$_ }
    $offset = [TimeZoneInfo]::Local.GetUtcOffset((Get-Date)).TotalMinutes
    $total = $h * 60 + $m - 330 + [int]$offset; $shift = 0
    if ($total -lt 0) { $total += 1440; $shift = -1 } elseif ($total -ge 1440) { $total -= 1440; $shift = 1 }
    $hh = [int][math]::Floor($total / 60); $mm = [int]($total % 60)
    return @{ Time = ("{0:D2}:{1:D2}" -f $hh, $mm); Shift = $shift }
}
$days = @("SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT")
$dayIndex = @{ sunday = 0; monday = 1; tuesday = 2; wednesday = 3; thursday = 4; friday = 5; saturday = 6 }
function TaskArgs($freq, $ist, $day) {
    $t = IstToLocal $ist
    switch ($freq) {
        "6h"     { return @("/SC", "HOURLY", "/MO", "6", "/ST", "00:00") }
        "12h"    { return @("/SC", "HOURLY", "/MO", "12", "/ST", "00:00") }
        "weekly" { $d = $dayIndex[$day]; if ($null -eq $d) { $d = 1 }; return @("/SC", "WEEKLY", "/D", $days[($d + $t.Shift + 7) % 7], "/ST", $t.Time) }
        default  { return @("/SC", "DAILY", "/ST", $t.Time) }
    }
}
$want = @(
    @{ Name = "\Vulnerix\NVD daily";     On = $p[2]; Args = (TaskArgs $p[4] $p[0] $p[6]); Cmd = (Join-Path $ProjectDir "tools\run_nvd_daily.cmd") },
    @{ Name = "\Vulnerix\CERT-IN daily"; On = $p[3]; Args = (TaskArgs $p[5] $p[1] $p[7]); Cmd = (Join-Path $ProjectDir "tools\run_cert_daily.cmd") }
)
$stateFile = Join-Path $ProjectDir "logs\fetch_schedule.state"
$newState = ($want | ForEach-Object { "$($_.Name)|$($_.On)|$($_.Args -join ' ')" }) -join "`n"
$oldState = if (Test-Path $stateFile) { (Get-Content $stateFile -Raw).Trim() } else { "" }
if ($newState -ne $oldState) {
    foreach ($w in $want) {
        schtasks /Create /F /TN $w.Name /TR "`"$($w.Cmd)`"" /RU SYSTEM /RL HIGHEST @($w.Args) | Out-Null
        if ($w.On -eq "false") { schtasks /Change /TN $w.Name /DISABLE | Out-Null } else { schtasks /Change /TN $w.Name /ENABLE | Out-Null }
    }
    Set-Content -Path $stateFile -Value $newState -Encoding ASCII
    Write-Output "$(& $Stamp) global_scheduler[fetch]: tasks updated (NVD $($p[4])/$($p[0])/$($p[2]), CERT $($p[5])/$($p[1])/$($p[3]))"
}
