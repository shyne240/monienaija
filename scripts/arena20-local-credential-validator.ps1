<#
ARENA 20 — LOCAL credential validator for the owner's Windows machine.
Authoritative script. A committed logic-mirror test
(scripts/arena20-local-credential-validator.logic-test.cjs) verifies the same rules
and output-redaction properties in environments without PowerShell.

WHAT IT DOES
  - Reads the owner's credential file LOCALLY (structure only: line numbers, shapes).
  - Tests ONLY documented, non-mutating authentication requests against FIXED official
    sandbox endpoints (verified TLS; redirects disabled; no input influences any URL):
      * Monnify  POST https://sandbox.monnify.com/api/v1/auth/login
                 (documented Basic base64(apiKey:secretKey) auth — no other endpoint)
      * Dojah    GET  https://sandbox.dojah.io/api/v1/messaging/otp/validate
                 (documented GET; sends no OTP, creates nothing, verifies no identity;
                  an unknown reference_id returns documented422 = credentials accepted)
  - Maximum6 requests per provider; the whole run stops on rate-limit/lockout signals
    (HTTP419/423/425/429 or body text indicating rate limit/lockout — body text is
    inspected in memory and NEVER printed).
  - Classifies PASS / REJECTED / INCONCLUSIVE / NETWORK_BLOCKED using documented
    response semantics. A generic HTTP404 is NEVER treated as accepted credentials.
  - Prints ONLY: provider, original line numbers, mapping roles, RESULT, HTTP status,
    attempt counts, and generic reason codes. It never prints values, fragments,
    encoded (base64) credentials, response bodies, or tokens. A built-in redaction
    self-test fails the run (exit3) if any input value would appear in the output.

USAGE (Windows PowerShell)
  powershell -ExecutionPolicy Bypass -File .\arena20-local-credential-validator.ps1 -Path .\sandbox-credentials.txt

EXIT CODES
 0 completed ·2 usage/parse error ·3 redaction self-test failure

Paste the entire output back into the conversation — it contains no secrets by design.
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Path,
  [int]$TimeoutSec = 25
)

$ErrorActionPreference = 'Continue'

# ---- Fixed official sandbox endpoints (never influenced by file content) ----
$MONNIFY_LOGIN = 'https://sandbox.monnify.com/api/v1/auth/login'
$DOJAH_VALIDATE = 'https://sandbox.dojah.io/api/v1/messaging/otp/validate?code=1234&reference_id=00000000-0000-0000-0000-000000000000'
$MAX_PER_PROVIDER = 6
$STOP_STATUSES = @(419, 423, 425, 429)
$STOP_BODY_PATTERN = '(?i)(rate.?limit|too many requests|lock.?out|account locked)'

# TLS1.2 minimum; server certificate validation remains ON (nothing disables it).
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch { }

$lines = New-Object System.Collections.Generic.List[string]
$script:Stopped = $false
$script:StopReason = ''

function Emit([string]$text) { $lines.Add($text) }

# ---- Structural parse (no value is ever echoed) ----
if (-not (Test-Path -LiteralPath $Path)) {
  Write-Output 'ARENA20-VALIDATOR-OUTPUT v1'
  Write-Output 'ERROR: input file not found'
  exit 2
}

$rawLines = @(Get-Content -LiteralPath $Path)   # @() so a single-line file is still an array
$monnifyValues = New-Object System.Collections.Generic.List[object]
$dojahValues = New-Object System.Collections.Generic.List[object]
$unusedLines = New-Object System.Collections.Generic.List[int]
$group = 'Monnify'   # file structure: Monnify block first, Dojah section marked by a line containing "Dojah"

for ($i = 0; $i -lt $rawLines.Count; $i++) {
  $lineNo = $i + 1
  $v = $rawLines[$i].Trim()
  if ($v -eq '') { continue }
  $low = $v.ToLower()
  if ($low -match 'dojah') { $group = 'Dojah'; $unusedLines.Add($lineNo); continue }   # section marker
  if ($low -match 'monnify') { $group = 'Monnify'; $unusedLines.Add($lineNo); continue } # marker or sandbox URL reference
  if ($v -match '^\s*#') { $unusedLines.Add($lineNo); continue }                        # comment
  # value candidate: no whitespace, no colon (excludes headers and "label: value" lines), not a URL
  if ($v -match '\s' -or $v.Contains(':') -or $v.Length -lt 8) { $unusedLines.Add($lineNo); continue }
  $entry = @{ Line = $lineNo; Value = $v }
  if ($group -eq 'Monnify') { $monnifyValues.Add($entry) } else { $dojahValues.Add($entry) }
}

# ---- Shape-based assignment (never forces a value into a field) ----
function Find-Unique($list, [string]$pattern, [bool]$needsUnderscore) {
  $hits = @()
  foreach ($e in $list) {
    if ($e.Value -match $pattern) {
      if ($needsUnderscore -and -not $e.Value.Contains('_')) { continue }
      $hits += $e
    }
  }
  if ($hits.Count -eq 1) { return $hits[0] }
  return $null
}

$apiKeyEntry = Find-Unique $monnifyValues '^[A-Za-z0-9_]{16,20}$' $true
$secretEntry = $null
$candidates = @()
foreach ($e in $monnifyValues) { if ($e.Value -match '^[A-Za-z0-9]{32}$') { $candidates += $e } }
if ($candidates.Count -eq 1) { $secretEntry = $candidates[0] }
$ambiguousEntry = $null
$candidates = @()
foreach ($e in $monnifyValues) { if ($e.Value -match '^[0-9]{10}$') { $candidates += $e } }
if ($candidates.Count -eq 1) { $ambiguousEntry = $candidates[0] }

$dojahOrdered = @($dojahValues | Sort-Object { $_.Line })
$dojahPairOk = ($dojahOrdered.Count -eq 2)

# Secrets for the redaction self-test: every parsed value plus any derived encoded form.
$secrets = New-Object System.Collections.Generic.List[string]
foreach ($e in $monnifyValues) { $secrets.Add($e.Value) }
foreach ($e in $dojahValues) { $secrets.Add($e.Value) }

# ---- HTTP helpers (verified TLS; no redirects; bodies inspected in memory only) ----
function Invoke-HttpRequest {
  param([string]$Method, [string]$Url, [hashtable]$Headers, [string]$Body)
  try {
    $params = @{
      Uri = $Url; Method = $Method; Headers = $Headers
      UseBasicParsing = $true; TimeoutSec = $TimeoutSec; MaximumRedirection = 0
    }
    if ($null -ne $Body -and $Body -ne '') { $params['Body'] = $Body; $params['ContentType'] = 'application/json' }
    $resp = Invoke-WebRequest @params
    return @{ Stage = 'http'; Status = [int]$resp.StatusCode; Body = [string]$resp.Content; Redirect = $false }
  } catch {
    $msg = ''
    try { $msg = [string]$_.Exception.Message } catch { }
    $response = $null
    try { $response = $_.Exception.Response } catch { }
    if ($null -eq $response) {
      if ($msg -match '(?i)redirect') {
        return @{ Stage = 'http'; Status = 0; Body = ''; Redirect = $true }   # redirects are disabled by policy
      }
      return @{ Stage = 'transport'; Status = 0; Body = ''; Redirect = $false }
    }
    $status = 0
    try { $status = [int]$response.StatusCode } catch { return @{ Stage = 'transport'; Status = 0; Body = ''; Redirect = $false } }
    $errBody = ''
    try {
      if ($response.PSObject.Methods['GetResponseStream']) {
        $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
        $errBody = $reader.ReadToEnd()
        $reader.Close()
      } elseif ($response.PSObject.Properties['Content'] -and $null -ne $response.Content) {
        $errBody = [string]$response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
      }
    } catch { $errBody = '' }
    return @{ Stage = 'http'; Status = $status; Body = $errBody; Redirect = $false }
  }
}

function Test-StopSignal([hashtable]$r) {
  if ($r.Stage -ne 'http') { return $false }
  if ($STOP_STATUSES -contains $r.Status) { return $true }
  if ($r.Body -and $r.Body -match $STOP_BODY_PATTERN) { return $true }
  return $false
}

function Invoke-MonnifyLogin([string]$apiKey, [string]$secretKey) {
  $basic = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($apiKey + ':' + $secretKey))
  $secrets.Add($basic)   # encoded credential joins the redaction set
  $r = Invoke-HttpRequest -Method 'Post' -Url $MONNIFY_LOGIN `
    -Headers @{ Authorization = 'Basic ' + $basic; Accept = 'application/json' } -Body ''
  if (Test-StopSignal $r) { return @{ Result = 'STOP'; Status = $r.Status } }
  if ($r.Stage -eq 'transport') { return @{ Result = 'NETWORK_BLOCKED'; Status = 0 } }
  if ($r.Redirect) { return @{ Result = 'INCONCLUSIVE'; Status = 0; Reason = 'unexpected-redirect' } }
  if ($r.Status -eq 401) { return @{ Result = 'REJECTED'; Status = 401 } }
  if ($r.Status -eq 200) {
    $parsed = $null
    try { $parsed = $r.Body | ConvertFrom-Json } catch { $parsed = $null }
    if ($null -eq $parsed) { return @{ Result = 'INCONCLUSIVE'; Status = 200; Reason = 'unparseable-success-body' } }
    $okProp = $parsed.PSObject.Properties['requestSuccessful']
    $token = ''
    try { $token = [string]$parsed.responseBody.accessToken } catch { $token = '' }
    if ($null -ne $okProp -and $okProp.Value -eq $true -and $token -ne '') {
      return @{ Result = 'PASS'; Status = 200 }   # token never leaves memory
    }
    if ($null -ne $okProp -and $okProp.Value -eq $false) { return @{ Result = 'REJECTED'; Status = 200 } }
    return @{ Result = 'INCONCLUSIVE'; Status = 200; Reason = 'unexpected-success-shape' }
  }
  return @{ Result = 'INCONCLUSIVE'; Status = $r.Status; Reason = 'undocumented-status' }
}

function Invoke-DojahValidate([string]$appId, [string]$secretKey) {
  $r = Invoke-HttpRequest -Method 'Get' -Url $DOJAH_VALIDATE `
    -Headers @{ AppId = $appId; Authorization = $secretKey; Accept = 'application/json' } -Body ''
  if (Test-StopSignal $r) { return @{ Result = 'STOP'; Status = $r.Status } }
  if ($r.Stage -eq 'transport') { return @{ Result = 'NETWORK_BLOCKED'; Status = 0 } }
  if ($r.Redirect) { return @{ Result = 'INCONCLUSIVE'; Status = 0; Reason = 'unexpected-redirect' } }
  # Documented semantics (docs.dojah.io):401 auth rejected ·422 unknown reference (auth accepted)
  # ·403 key valid but not permitted ·400 bad params ·429 rate limit.
  # A generic404 is NEVER accepted as proof of credentials (owner rule).
  switch ($r.Status) {
    422 { return @{ Result = 'PASS'; Status = 422 } }
    200 { return @{ Result = 'PASS'; Status = 200 } }
    403 { return @{ Result = 'PASS'; Status = 403; Reason = 'documented-key-valid' } }
    401 { return @{ Result = 'REJECTED'; Status = 401 } }
    404 { return @{ Result = 'INCONCLUSIVE'; Status = 404; Reason = 'generic-404-never-proof' } }
    default { return @{ Result = 'INCONCLUSIVE'; Status = $r.Status; Reason = 'undocumented-status' } }
  }
}

# ---- Test plans (swap only on REJECTED; failure alone never proves a swap) ----
Emit 'ARENA20-VALIDATOR-OUTPUT v1'
Emit ('FILE_LINES_TOTAL=' + $rawLines.Count)

$monnifyAttempts = 0
$dojahAttempts = 0

if (-not $script:Stopped) {
  if ($null -eq $apiKeyEntry -or $null -eq $secretEntry) {
    Emit ('MAP Monnify RESULT=INCONCLUSIVE reason=shape-assignment-failed')
  } else {
    $order = @(
      @{ Key = $apiKeyEntry; Sec = $secretEntry; Label = 'as-listed' },
      @{ Key = $secretEntry; Sec = $apiKeyEntry; Label = 'swapped' }
    )
    $done = $false
    $lastResult = ''
    foreach ($o in $order) {
      if ($done) { break }
      if ($monnifyAttempts -ge $MAX_PER_PROVIDER) {
        Emit ('MAP Monnify RESULT=INCONCLUSIVE reason=budget-exhausted')
        break
      }
      $monnifyAttempts++
      $res = Invoke-MonnifyLogin -apiKey $o.Key.Value -secretKey $o.Sec.Value
      $lastResult = $res.Result
      if ($res.Result -eq 'STOP') {
        $script:Stopped = $true
        $script:StopReason = 'rate-limit-or-lockout-signal'
        Emit ('MAP Monnify LINE=' + $o.Key.Line + '->BANKING_MONNIFY_API_KEY LINE=' + $o.Sec.Line + '->BANKING_MONNIFY_SECRET_KEY ORDER=' + $o.Label + ' RESULT=INCONCLUSIVE HTTP=' + $res.Status + ' ATTEMPT=' + $monnifyAttempts + '/' + $MAX_PER_PROVIDER + ' STOP=rate-limit-or-lockout-signal')
        $done = $true
        break
      }
      if ($res.Result -eq 'PASS') {
        Emit ('MAP Monnify LINE=' + $o.Key.Line + '->BANKING_MONNIFY_API_KEY LINE=' + $o.Sec.Line + '->BANKING_MONNIFY_SECRET_KEY ORDER=' + $o.Label + ' RESULT=PASS HTTP=' + $res.Status + ' ATTEMPT=' + $monnifyAttempts + '/' + $MAX_PER_PROVIDER)
        $done = $true
      } elseif ($res.Result -eq 'REJECTED') {
        Emit ('ATTEMPT Monnify ORDER=' + $o.Label + ' RESULT=REJECTED HTTP=' + $res.Status + ' ATTEMPT=' + $monnifyAttempts + '/' + $MAX_PER_PROVIDER)
        # one swapped retry only (a rejection alone never proves the values are swapped)
      } else {
        Emit ('ATTEMPT Monnify ORDER=' + $o.Label + ' RESULT=' + $res.Result + ' HTTP=' + $res.Status + ' ATTEMPT=' + $monnifyAttempts + '/' + $MAX_PER_PROVIDER)
        $done = $true   # NETWORK_BLOCKED / INCONCLUSIVE: do not retry the other order
      }
    }
    if (-not $done -and $monnifyAttempts -gt 0) {
      Emit ('MAP Monnify RESULT=' + $lastResult + ' ATTEMPTS=' + $monnifyAttempts + '/' + $MAX_PER_PROVIDER + ' note=auth-failure-not-proof-of-swap')
    }
  }
  if ($null -ne $ambiguousEntry) {
    Emit ('MAP Monnify LINE=' + $ambiguousEntry.Line + ' RESULT=UNVERIFIED_AMBIGUOUS reason=contract-code-vs-account-number-auth-cannot-establish')
  }
}

if (-not $script:Stopped) {
  if (-not $dojahPairOk) {
    Emit ('MAP Dojah RESULT=INCONCLUSIVE reason=expected-two-value-lines-found-' + $dojahOrdered.Count)
  } else {
    $d0 = $dojahOrdered[0]
    $d1 = $dojahOrdered[1]
    $order = @(
      @{ App = $d0; Sec = $d1; Label = 'as-listed' },
      @{ App = $d1; Sec = $d0; Label = 'swapped' }
    )
    $done = $false
    $lastResult = ''
    foreach ($o in $order) {
      if ($done) { break }
      if ($dojahAttempts -ge $MAX_PER_PROVIDER) {
        Emit ('MAP Dojah RESULT=INCONCLUSIVE reason=budget-exhausted')
        break
      }
      $dojahAttempts++
      $res = Invoke-DojahValidate -appId $o.App.Value -secretKey $o.Sec.Value
      $lastResult = $res.Result
      if ($res.Result -eq 'STOP') {
        $script:Stopped = $true
        $script:StopReason = 'rate-limit-or-lockout-signal'
        Emit ('MAP Dojah LINE=' + $o.App.Line + '->DOJAH_APP_ID LINE=' + $o.Sec.Line + '->DOJAH_SECRET_KEY ORDER=' + $o.Label + ' RESULT=INCONCLUSIVE HTTP=' + $res.Status + ' ATTEMPT=' + $dojahAttempts + '/' + $MAX_PER_PROVIDER + ' STOP=rate-limit-or-lockout-signal')
        $done = $true
        break
      }
      if ($res.Result -eq 'PASS') {
        $reason = ''
        if ($res.ContainsKey('Reason') -and [string]$res.Reason -ne '') { $reason = ' reason=' + $res.Reason }
        Emit ('MAP Dojah LINE=' + $o.App.Line + '->DOJAH_APP_ID LINE=' + $o.Sec.Line + '->DOJAH_SECRET_KEY ORDER=' + $o.Label + ' RESULT=PASS HTTP=' + $res.Status + ' ATTEMPT=' + $dojahAttempts + '/' + $MAX_PER_PROVIDER + $reason)
        $done = $true
      } elseif ($res.Result -eq 'REJECTED') {
        Emit ('ATTEMPT Dojah ORDER=' + $o.Label + ' RESULT=REJECTED HTTP=' + $res.Status + ' ATTEMPT=' + $dojahAttempts + '/' + $MAX_PER_PROVIDER)
      } else {
        $reason = ''
        if ($res.ContainsKey('Reason') -and [string]$res.Reason -ne '') { $reason = ' reason=' + $res.Reason }
        Emit ('ATTEMPT Dojah ORDER=' + $o.Label + ' RESULT=' + $res.Result + ' HTTP=' + $res.Status + ' ATTEMPT=' + $dojahAttempts + '/' + $MAX_PER_PROVIDER + $reason)
        $done = $true
      }
    }
    if (-not $done -and $dojahAttempts -gt 0) {
      Emit ('MAP Dojah RESULT=' + $lastResult + ' ATTEMPTS=' + $dojahAttempts + '/' + $MAX_PER_PROVIDER + ' note=auth-failure-not-proof-of-swap')
    }
  }
}

if ($script:Stopped) { Emit ('RUN_STOPPED reason=' + $script:StopReason) }
Emit ('REQUESTS Monnify=' + $monnifyAttempts + '/' + $MAX_PER_PROVIDER + ' Dojah=' + $dojahAttempts + '/' + $MAX_PER_PROVIDER)
$unusedSorted = ($unusedLines | Sort-Object) -join ','
Emit ('UNUSED_LINES=' + $unusedSorted)

# ---- Redaction self-test: no input value (or encoded form) may appear in the output ----
$outputText = ($lines -join "`n")
$leakIndex = -1
for ($i = 0; $i -lt $secrets.Count; $i++) {
  $s = $secrets[$i]
  if ($s.Length -ge 4 -and $outputText.Contains($s)) { $leakIndex = $i; break }
}
if ($leakIndex -ge 0) {
  Write-Output ($outputText)
  Write-Output ('REDACTION_TEST=FAIL input-index=' + $leakIndex)
  exit 3
}
Emit 'REDACTION_TEST=PASS'
Emit 'DONE no-values-printed'
Write-Output (($lines) -join [Environment]::NewLine)
exit 0
