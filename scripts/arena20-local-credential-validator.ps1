<#
ARENA 20 — LOCAL credential validator for the owner's Windows machine.
Authoritative script. A committed logic-mirror test
(scripts/arena20-local-credential-validator.logic-test.cjs) mirrors the same rules
for environments without PowerShell (JS mirror — NOT native PowerShell).
A native test script (scripts/arena20-local-credential-validator.native-test.ps1)
exercises this script's real behaviour offline on Windows.

WHAT IT DOES
  - Reads the owner's LABELLED credential file LOCALLY using EXPLICIT whitelisted
    field parsing (no shape guessing, no order guessing, no credential swapping):
      * section headers ("For ...Monify" / "For ...Dojah") set the section
      * "label: value" lines are mapped to whitelisted field names only
      * Dojah bare values are mapped via their header ("Sandbox public keys" ->
        DOJAH_APP_ID, "Sandbox private keys" -> DOJAH_SECRET_KEY)
      * MISSING whitelist fields, DUPLICATE assignments and UNKNOWN assignment
        lines are reported by field name / line number ONLY — never by value
  - Tests ONLY documented, non-mutating authentication requests against FIXED official
    sandbox endpoints (verified TLS; redirects disabled; no input influences any URL):
      * Monnify  POST https://sandbox.monnify.com/api/v1/auth/login
                 (documented Basic base64(apiKey:secretKey) auth — no other endpoint)
      * Dojah    GET  https://sandbox.dojah.io/api/v1/messaging/otp/validate
                 (documented GET; sends no OTP, creates nothing, verifies no identity)
  - Exactly ONE attempt per provider (whitelisted roles as parsed; NO swapping).
  - Classifies PASS / REJECTED / INCONCLUSIVE / NETWORK_BLOCKED using documented
    response semantics. Success requires documented POSITIVE semantics only:
      * Monnify: HTTP 200 + requestSuccessful=true + accessToken present
      * Dojah:   HTTP 200 + documented response shape (boolean "valid" flag)
    A generic non-401 (incl. 404/403/422) is NEVER treated as success.
  - Prints ONLY: field names, original line numbers, RESULT, HTTP status, attempt
    counts and generic reason codes. It never prints values, fragments, encoded
    (base64) credentials, response bodies or tokens. A built-in redaction self-test
    fails the run (exit 3) printing ONLY the fixed message "REDACTION_TEST=FAIL" —
    the contaminated output is never printed.

TEST/DIAGNOSTIC SWITCHES (offline; used by the native regression test)
  -ParseOnly                 parse + report only; NEVER performs network requests
  -TestInjectRedactionLeak   test-only: forces the redaction failure path

USAGE (Windows PowerShell)
  powershell -ExecutionPolicy Bypass -File .\arena20-local-credential-validator.ps1 -Path .\sandbox-credentials.txt

EXIT CODES
 0 completed · 2 usage/parse error · 3 redaction self-test failure

Paste the entire output back into the conversation — it contains no secrets by design.
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Path,
  [int]$TimeoutSec = 25,
  [switch]$ParseOnly,
  [switch]$TestInjectRedactionLeak
)

$ErrorActionPreference = 'Continue'

# ---- Fixed official sandbox endpoints (never influenced by file content) ----
$MONNIFY_LOGIN = 'https://sandbox.monnify.com/api/v1/auth/login'
$DOJAH_VALIDATE = 'https://sandbox.dojah.io/api/v1/messaging/otp/validate?code=1234&reference_id=00000000-0000-0000-0000-000000000000'
$MAX_PER_PROVIDER = 1   # exactly one attempt per provider (owner rule)
$STOP_STATUSES = @(419, 423, 425, 429)
$STOP_BODY_PATTERN = '(?i)(rate.?limit|too many requests|lock.?out|account locked)'

# ---- Whitelisted fields (explicit parsing; no guessing) ----
$WHITELIST = @(
  'BANKING_MONNIFY_API_KEY',
  'BANKING_MONNIFY_SECRET_KEY',
  'BANKING_MONNIFY_CLIENT_SECRET',
  'BANKING_MONNIFY_CONTRACT_CODE',
  'BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER',
  'DOJAH_APP_ID',
  'DOJAH_SECRET_KEY'
)

# TLS1.2 minimum; server certificate validation remains ON (nothing disables it).
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch { }

$lines = New-Object System.Collections.Generic.List[string]
$script:Stopped = $false
$script:StopReason = ''

function Emit([string]$text) { $lines.Add($text) }

# ---- Input file ----
if (-not (Test-Path -LiteralPath $Path)) {
  Write-Output 'ARENA20-VALIDATOR-OUTPUT v1'
  Write-Output 'ERROR: input file not found'
  exit 2
}

$rawLines = @(Get-Content -LiteralPath $Path)

# ---- Whitelisted labelled-file parser (no value is ever echoed) ----
function Get-FieldForLabel([string]$section, [string]$label) {
  $l = ($label -replace '[^a-z0-9]', '').ToLower()   # normalize label
  if ($section -eq 'Monnify') {
    if ($l -eq 'apikey') { return 'BANKING_MONNIFY_API_KEY' }
    if ($l -eq 'clientsecret' -or $l -eq 'webhooksecret' -or $l -eq 'webhookkey') { return 'BANKING_MONNIFY_CLIENT_SECRET' }
    if ($l -eq 'secretkey' -or $l -eq 'secret') { return 'BANKING_MONNIFY_SECRET_KEY' }
    if ($l -eq 'contractcode') { return 'BANKING_MONNIFY_CONTRACT_CODE' }
    if ($l -eq 'walletaccountnumber' -or $l -eq 'disbursementaccount' -or $l -eq 'disbursementsourceaccountnumber' -or $l -eq 'sourceaccountnumber') { return 'BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER' }
    return $null
  }
  if ($section -eq 'Dojah') {
    if ($l -eq 'appid' -or $l -eq 'applicationid') { return 'DOJAH_APP_ID' }
    if ($l -eq 'secretkey' -or $l -eq 'secret') { return 'DOJAH_SECRET_KEY' }
    return $null
  }
  return $null
}

$assigned = @{}        # field -> @{ Line = n; Value = v }
$duplicateLines = @{}  # field -> int[] of line numbers
$unknownLines = New-Object System.Collections.Generic.List[int]
$structuralLines = New-Object System.Collections.Generic.List[int]
$secrets = New-Object System.Collections.Generic.List[string]
$section = ''
$header = ''

for ($i = 0; $i -lt $rawLines.Count; $i++) {
  $lineNo = $i + 1
  $v = $rawLines[$i].Trim()
  if ($v -eq '') { continue }
  $low = $v.ToLower()

  # section headers (e.g. "For Monify" / "For DOjah")
  if ($low -match '^for\b' -and $low -match 'mon') { $section = 'Monnify'; $header = ''; $structuralLines.Add($lineNo); continue }
  if ($low -match '^for\b' -and $low -match 'dojah') { $section = 'Dojah'; $header = ''; $structuralLines.Add($lineNo); continue }

  # "label: value" (or "label=value") assignment
  if ($v -match '^([^:=]{1,60})[:=]\s*(.*)$') {
    $label = $Matches[1].Trim()
    $val = $Matches[2].Trim()
    if ($val -eq '') { $unknownLines.Add($lineNo); continue }
    $field = Get-FieldForLabel $section $label
    if ($null -ne $field) {
      $secrets.Add($val)
      if ($assigned.ContainsKey($field)) {
        if (-not $duplicateLines.ContainsKey($field)) { $duplicateLines[$field] = @($assigned[$field].Line) }
        $duplicateLines[$field] += $lineNo
      } else {
        $assigned[$field] = @{ Line = $lineNo; Value = $val }
      }
    } else {
      $unknownLines.Add($lineNo)   # unknown assignment — reported by line number only
    }
    continue
  }

  # bare line: multi-word = structural header; single-word = value under the current header
  if ($v -match '\s') { $header = $low; $structuralLines.Add($lineNo); continue }
  if ($section -eq 'Dojah' -and $header -match 'public') {
    $field = 'DOJAH_APP_ID'
  } elseif ($section -eq 'Dojah' -and $header -match 'private') {
    $field = 'DOJAH_SECRET_KEY'
  } else {
    $unknownLines.Add($lineNo); continue
  }
  $secrets.Add($v)
  if ($assigned.ContainsKey($field)) {
    if (-not $duplicateLines.ContainsKey($field)) { $duplicateLines[$field] = @($assigned[$field].Line) }
    $duplicateLines[$field] += $lineNo
  } else {
    $assigned[$field] = @{ Line = $lineNo; Value = $v }
  }
}

$missingFields = @($WHITELIST | Where-Object { -not $assigned.ContainsKey($_) })
$duplicateFields = @($duplicateLines.Keys | Sort-Object)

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
  return @{ Result = 'INCONCLUSIVE'; Status = $r.Status; Reason = 'non-401-without-documented-success' }
}

function Invoke-DojahValidate([string]$appId, [string]$secretKey) {
  $r = Invoke-HttpRequest -Method 'Get' -Url $DOJAH_VALIDATE `
    -Headers @{ AppId = $appId; Authorization = $secretKey; Accept = 'application/json' } -Body ''
  if (Test-StopSignal $r) { return @{ Result = 'STOP'; Status = $r.Status } }
  if ($r.Stage -eq 'transport') { return @{ Result = 'NETWORK_BLOCKED'; Status = 0 } }
  if ($r.Redirect) { return @{ Result = 'INCONCLUSIVE'; Status = 0; Reason = 'unexpected-redirect' } }
  # Owner rules:
  #  - HTTP 200 ALONE IS NOT ENOUGH: the documented response shape must validate
  #    (entity with a boolean "valid" flag per docs.dojah.io Validate OTP).
  #    Unexpected bodies stay INCONCLUSIVE.
  #  - 401 = documented credential rejection.
  #  - Every other non-401 (422/403/400/generic404/5xx) = INCONCLUSIVE, never success.
  if ($r.Status -eq 200) {
    $parsed = $null
    try { $parsed = $r.Body | ConvertFrom-Json } catch { $parsed = $null }
    if ($null -ne $parsed -and $null -ne $parsed.PSObject.Properties['valid'] -and $parsed.valid -is [bool]) {
      return @{ Result = 'PASS'; Status = 200; Reason = 'documented-shape-valid-flag' }
    }
    return @{ Result = 'INCONCLUSIVE'; Status = 200; Reason = 'unexpected-200-shape' }
  }
  if ($r.Status -eq 401) { return @{ Result = 'REJECTED'; Status = 401 } }
  if ($r.Status -eq 404) { return @{ Result = 'INCONCLUSIVE'; Status = 404; Reason = 'generic-404-never-proof' } }
  return @{ Result = 'INCONCLUSIVE'; Status = $r.Status; Reason = 'non-401-without-documented-success' }
}

# ---- Report header: parsed / missing / duplicate / unknown (names + lines only) ----
Emit 'ARENA20-VALIDATOR-OUTPUT v1'
Emit ('FILE_LINES_TOTAL=' + $rawLines.Count)

$parsedList = @($WHITELIST | Where-Object { $assigned.ContainsKey($_) } | ForEach-Object { $_ + '@' + $assigned[$_].Line })
Emit ('PARSED_FIELDS=' + ($(if ($parsedList.Count) { $parsedList -join ',' } else { 'NONE' })))
Emit ('MISSING_FIELDS=' + ($(if ($missingFields.Count) { $missingFields -join ',' } else { 'NONE' })))
Emit ('DUPLICATE_FIELDS=' + ($(if ($duplicateFields.Count) {
      ($duplicateFields | ForEach-Object { $_ + '@' + ($duplicateLines[$_] -join '/') }) -join ','
    } else { 'NONE' })))
Emit ('UNKNOWN_LINES=' + ($(if ($unknownLines.Count) { ($unknownLines | Sort-Object) -join ',' } else { 'NONE' })))
$unusedSorted = ($structuralLines | Sort-Object) -join ','
Emit ('UNUSED_LINES=' + $unusedSorted)

# ---- Test plan: exactly one attempt per provider; no credential swapping ----
$monnifyAttempts = 0
$dojahAttempts = 0

function Test-DuplicateFor([string[]]$fields) {
  foreach ($f in $fields) { if ($duplicateLines.ContainsKey($f)) { return $f } }
  return $null
}
function Test-MissingFor([string[]]$fields) {
  $m = @($fields | Where-Object { -not $assigned.ContainsKey($_) })
  if ($m.Count) { return ($m -join ',') }
  return $null
}

if (-not $script:Stopped) {
  $need = @('BANKING_MONNIFY_API_KEY', 'BANKING_MONNIFY_SECRET_KEY')
  $dup = Test-DuplicateFor $need
  $miss = Test-MissingFor $need
  if ($null -ne $dup) {
    Emit ('MAP Monnify RESULT=INCONCLUSIVE reason=duplicate-field:' + $dup + ' ATTEMPT=0/' + $MAX_PER_PROVIDER)
  } elseif ($null -ne $miss) {
    Emit ('MAP Monnify RESULT=INCONCLUSIVE reason=missing-field:' + $miss + ' ATTEMPT=0/' + $MAX_PER_PROVIDER)
  } elseif ($ParseOnly) {
    Emit ('MAP Monnify RESULT=INCONCLUSIVE reason=parse-only ATTEMPT=0/' + $MAX_PER_PROVIDER)
  } else {
    $monnifyAttempts = 1
    $res = Invoke-MonnifyLogin -apiKey $assigned['BANKING_MONNIFY_API_KEY'].Value -secretKey $assigned['BANKING_MONNIFY_SECRET_KEY'].Value
    $mapLine = 'MAP Monnify LINE=' + $assigned['BANKING_MONNIFY_API_KEY'].Line + '->BANKING_MONNIFY_API_KEY LINE=' + $assigned['BANKING_MONNIFY_SECRET_KEY'].Line + '->BANKING_MONNIFY_SECRET_KEY'
    if ($res.Result -eq 'STOP') {
      $script:Stopped = $true
      $script:StopReason = 'rate-limit-or-lockout-signal'
      Emit ($mapLine + ' RESULT=INCONCLUSIVE HTTP=' + $res.Status + ' ATTEMPT=1/' + $MAX_PER_PROVIDER + ' STOP=rate-limit-or-lockout-signal')
    } elseif ($res.Result -eq 'PASS') {
      Emit ($mapLine + ' RESULT=PASS HTTP=' + $res.Status + ' ATTEMPT=1/' + $MAX_PER_PROVIDER)
    } else {
      Emit ('ATTEMPT Monnify RESULT=' + $res.Result + ' HTTP=' + $res.Status + ' ATTEMPT=1/' + $MAX_PER_PROVIDER)
      if ($res.Result -eq 'REJECTED') {
        Emit ($mapLine + ' RESULT=REJECTED ATTEMPT=1/' + $MAX_PER_PROVIDER + ' note=auth-failure-not-proof-of-swap-no-swap-performed')
      }
    }
  }
}

if (-not $script:Stopped) {
  $need = @('DOJAH_APP_ID', 'DOJAH_SECRET_KEY')
  $dup = Test-DuplicateFor $need
  $miss = Test-MissingFor $need
  if ($null -ne $dup) {
    Emit ('MAP Dojah RESULT=INCONCLUSIVE reason=duplicate-field:' + $dup + ' ATTEMPT=0/' + $MAX_PER_PROVIDER)
  } elseif ($null -ne $miss) {
    Emit ('MAP Dojah RESULT=INCONCLUSIVE reason=missing-field:' + $miss + ' ATTEMPT=0/' + $MAX_PER_PROVIDER)
  } elseif ($ParseOnly) {
    Emit ('MAP Dojah RESULT=INCONCLUSIVE reason=parse-only ATTEMPT=0/' + $MAX_PER_PROVIDER)
  } else {
    $dojahAttempts = 1
    $res = Invoke-DojahValidate -appId $assigned['DOJAH_APP_ID'].Value -secretKey $assigned['DOJAH_SECRET_KEY'].Value
    $mapLine = 'MAP Dojah LINE=' + $assigned['DOJAH_APP_ID'].Line + '->DOJAH_APP_ID LINE=' + $assigned['DOJAH_SECRET_KEY'].Line + '->DOJAH_SECRET_KEY'
    $reason = ''
    if ($res.ContainsKey('Reason') -and [string]$res.Reason -ne '') { $reason = ' reason=' + $res.Reason }
    if ($res.Result -eq 'STOP') {
      $script:Stopped = $true
      $script:StopReason = 'rate-limit-or-lockout-signal'
      Emit ($mapLine + ' RESULT=INCONCLUSIVE HTTP=' + $res.Status + ' ATTEMPT=1/' + $MAX_PER_PROVIDER + ' STOP=rate-limit-or-lockout-signal')
    } elseif ($res.Result -eq 'PASS') {
      Emit ($mapLine + ' RESULT=PASS HTTP=' + $res.Status + ' ATTEMPT=1/' + $MAX_PER_PROVIDER + $reason)
    } else {
      Emit ('ATTEMPT Dojah RESULT=' + $res.Result + ' HTTP=' + $res.Status + ' ATTEMPT=1/' + $MAX_PER_PROVIDER + $reason)
      if ($res.Result -eq 'REJECTED') {
        Emit ($mapLine + ' RESULT=REJECTED ATTEMPT=1/' + $MAX_PER_PROVIDER + ' note=auth-failure-not-proof-of-swap-no-swap-performed')
      }
    }
  }
}

if ($script:Stopped) { Emit ('RUN_STOPPED reason=' + $script:StopReason) }
Emit ('REQUESTS Monnify=' + $monnifyAttempts + '/' + $MAX_PER_PROVIDER + ' Dojah=' + $dojahAttempts + '/' + $MAX_PER_PROVIDER)

# ---- Redaction self-test: no input value (or encoded form) may appear in the output ----
$outputText = ($lines -join "`n")
$checkText = $outputText
if ($TestInjectRedactionLeak -and $secrets.Count -gt 0) {
  $checkText = $outputText + $secrets[0]   # test-only: force the detection path in memory
}
$leak = $false
for ($i = 0; $i -lt $secrets.Count; $i++) {
  $s = $secrets[$i]
  if ($s.Length -ge 4 -and $checkText.Contains($s)) { $leak = $true; break }
}
if ($leak) {
  # FAIL-CLOSED: print ONLY this fixed generic message — never the contaminated output.
  Write-Output 'REDACTION_TEST=FAIL'
  exit 3
}
Emit 'REDACTION_TEST=PASS'
Emit 'DONE no-values-printed'
Write-Output (($lines) -join [Environment]::NewLine)
exit 0
