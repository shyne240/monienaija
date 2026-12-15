<#
ARENA 20 — NATIVE PowerShell regression test for arena20-local-credential-validator.ps1

Runs the ACTUAL validator script (not a mirror) entirely OFFLINE:
  - labelled-file parsing (explicit whitelist): parsed / missing / duplicate / unknown
  - redaction failure path prints ONLY the fixed generic message
  - preserved properties: fixed sandbox hosts, verified TLS, no redirects,
    one request per provider, no swapping
No network requests are made: every invocation uses -ParseOnly and/or
-TestInjectRedactionLeak, which never perform HTTP.

USAGE (Windows PowerShell or pwsh):
  powershell -ExecutionPolicy Bypass -File .\arena20-local-credential-validator.native-test.ps1

PROVENANCE (native Windows verification,2026-12):
  The published validator (commit 079a61bbe68e2798987e1f2ac9c9a2f68ce5c778) is
  UNCHANGED by this harness. Native Windows verification of the validator passed
  all24 offline checks using a corrected harness. Two defects were test-side only
  and are fixed here:
    1. fake App ID/secret literals were shorter than the Substring(0,33) calls
       (31/32 chars -> ArgumentOutOfRangeException) — now exact33-char literals
       with a build-time length guard (no Substring on fixture values);
    2. the validator is now invoked in a CHILD PowerShell process with -File so
       named arguments and native exit codes are handled reliably.

EXIT CODES: 0 all tests passed · 1 one or more tests failed
Output: test names + PASS/FAIL + summary only (fake values are asserted ABSENT
from every captured output; they are never printed).
#>
param(
  [string]$ValidatorPath = (Join-Path $PSScriptRoot 'arena20-local-credential-validator.ps1')
)

$ErrorActionPreference = 'Stop'
$failures = 0

function Check([string]$name, [bool]$ok) {
  if ($ok) { Write-Output ($name + ': PASS') }
  else { Write-Output ($name + ': FAIL'); $script:failures++ }
}

if (-not (Test-Path -LiteralPath $ValidatorPath)) {
  Write-Output ('validator not found: ' + $ValidatorPath)
  exit 1
}

# ---- FAKE labelled fixture (zero real values; mirrors the owner's file shape) ----
$fakeApiKey   = 'MK_TEST_NATIVFAKE01'                          # 19, underscore, caps+digits
$fakeSecret   = 'NATIVESecretABCDEFGH12345678901X'             # 32 alnum
$fakeWallet   = '1122334455'                                   # 10 digits
$fakeContract = '5566778899'                                   # 10 digits
# exact33-char literals (2 underscores) — NO Substring: fixture values must be
# built safely; a length guard below fails fast if they ever regress.
$fakeAppId    = 'Cg1_FakeNativeApp_Xyz123456789012'
$fakeDjoah    = 'Dh2_NativeSecretKey_9876543210Abc'
if ($fakeAppId.Length -ne 33 -or $fakeDjoah.Length -ne 33) {
  Write-Output 'FIXTURE-BUILD-FAIL: fake App ID/secret must be exactly33 characters'
  exit 1
}
$fakeValues   = @($fakeApiKey, $fakeSecret, $fakeWallet, $fakeContract, $fakeAppId, $fakeDjoah)

$fixture = @(
  'For Monify',
  '',
  ('Api Key: ' + $fakeApiKey),
  '',
  ('secret Key: ' + $fakeSecret),
  '',
  'base URL: https://sandbox.monnify.com',
  '',
  ('wallet account number: ' + $fakeWallet),
  '',
  ('Contract Code: ' + $fakeContract),
  '',
  '',
  'For DOjah',
  '',
  'Sandbox public keys',
  '',
  $fakeAppId,
  '',
  '',
  'Sandbox private keys',
  '',
  $fakeDjoah,
  '',
  'api token',
  '',
  'key: NativePubKey12345',
  '',
  'token name: NativeTok01'
)

$tmp = Join-Path ([IO.Path]::GetTempPath()) ('arena20-native-test-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null

function Write-Fixture([string]$name, [string[]]$lines) {
  $p = Join-Path $tmp $name
  # UTF8 without BOM so line numbering matches exactly
  [IO.File]::WriteAllText($p, (($lines -join "`n") + "`n"))
  return $p
}

function Invoke-Validator([string[]]$argList) {
  # Correction: run the validator in a CHILD PowerShell process with -File so
  # named arguments bind exactly as documented and exit codes are native.
  $exe = $null
  try { $exe = (Get-Process -Id $PID).Path } catch { }
  if (-not $exe) { $exe = 'powershell' }
  $childArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $ValidatorPath) + $argList
  $out = @(& $exe @childArgs 2>&1 | ForEach-Object { $_.ToString() })
  $code = $LASTEXITCODE
  return @{ Text = ($out -join "`n"); Lines = $out; Exit = $code }
}

function Assert-NoValues([string]$testName, [string]$text) {
  $leak = $false
  foreach ($v in $fakeValues) { if ($text.Contains($v)) { $leak = $true } }
  Check ($testName + ' output contains no fake values') (-not $leak)
}

try {
  # ---- N1: valid labelled file, ParseOnly — explicit parsing, no network ----
  $f1 = Write-Fixture 'valid.txt' $fixture
  $r1 = Invoke-Validator @('-Path', $f1, '-ParseOnly')
  Check 'N1 exit 0' ($r1.Exit -eq 0)
  Check 'N1 parsed fields with correct line numbers' ($r1.Text.Contains(
    'PARSED_FIELDS=BANKING_MONNIFY_API_KEY@3,BANKING_MONNIFY_SECRET_KEY@5,BANKING_MONNIFY_CONTRACT_CODE@11,BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER@9,DOJAH_APP_ID@18,DOJAH_SECRET_KEY@23'))
  Check 'N1 missing CLIENT_SECRET reported by name' ($r1.Text.Contains('MISSING_FIELDS=BANKING_MONNIFY_CLIENT_SECRET'))
  Check 'N1 unknown assignments reported by line only (7,27,29)' ($r1.Text.Contains('UNKNOWN_LINES=7,27,29'))
  Check 'N1 no duplicates' ($r1.Text.Contains('DUPLICATE_FIELDS=NONE'))
  Check 'N1 parse-only: zero requests (0/1 each)' ($r1.Text.Contains('MAP Monnify RESULT=INCONCLUSIVE reason=parse-only ATTEMPT=0/1') -and
    $r1.Text.Contains('MAP Dojah RESULT=INCONCLUSIVE reason=parse-only ATTEMPT=0/1') -and
    $r1.Text.Contains('REQUESTS Monnify=0/1 Dojah=0/1'))
  Check 'N1 redaction self-test PASS' ($r1.Text.Contains('REDACTION_TEST=PASS'))
  Assert-NoValues 'N1' $r1.Text

  # ---- N2: missing Dojah section — reported without values, no call ----
  $f2 = Write-Fixture 'missing-dojah.txt' $fixture[0..10]
  $r2 = Invoke-Validator @('-Path', $f2, '-ParseOnly')
  Check 'N2 exit 0' ($r2.Exit -eq 0)
  Check 'N2 missing Dojah fields by name' ($r2.Text.Contains('MISSING_FIELDS=BANKING_MONNIFY_CLIENT_SECRET,DOJAH_APP_ID,DOJAH_SECRET_KEY'))
  Check 'N2 Dojah skipped with missing-field reason' ($r2.Text.Contains('MAP Dojah RESULT=INCONCLUSIVE reason=missing-field:DOJAH_APP_ID,DOJAH_SECRET_KEY ATTEMPT=0/1'))
  Assert-NoValues 'N2' $r2.Text

  # ---- N3: duplicate assignment — reported, provider skipped, no swap ----
  $dupLines = @()
  foreach ($l in $fixture) {
    $dupLines += $l
    if ($l -like 'Api Key:*') { $dupLines += ('Api Key: ' + 'MK_TEST_NATIVEDUP02') }
  }
  $f3 = Write-Fixture 'duplicate.txt' $dupLines
  $r3 = Invoke-Validator @('-Path', $f3, '-ParseOnly')
  Check 'N3 exit 0' ($r3.Exit -eq 0)
  Check 'N3 duplicate reported (BANKING_MONNIFY_API_KEY@3/4)' ($r3.Text.Contains('DUPLICATE_FIELDS=BANKING_MONNIFY_API_KEY@3/4'))
  Check 'N3 Monnify skipped with duplicate-field reason (no swap)' ($r3.Text.Contains('MAP Monnify RESULT=INCONCLUSIVE reason=duplicate-field:BANKING_MONNIFY_API_KEY ATTEMPT=0/1'))
  Check 'N3 no swapped logic anywhere' (-not (Select-String -LiteralPath $ValidatorPath -Pattern 'swapped' -Quiet))
  Assert-NoValues 'N3' $r3.Text

  # ---- N4: redaction failure — ONLY the fixed generic message, exit 3 ----
  $r4 = Invoke-Validator @('-Path', $f1, '-ParseOnly', '-TestInjectRedactionLeak')
  Check 'N4 exit 3' ($r4.Exit -eq 3)
  Check 'N4 output is exactly the fixed message' (($r4.Lines.Count -eq 1) -and ($r4.Lines[0].Trim() -eq 'REDACTION_TEST=FAIL'))
  Check 'N4 contaminated report suppressed (no PARSED_FIELDS leaked)' (-not $r4.Text.Contains('PARSED_FIELDS'))
  Assert-NoValues 'N4' $r4.Text

  # ---- N5: preserved properties in the actual script source ----
  $src = [IO.File]::ReadAllText($ValidatorPath)
  $urls = [regex]::Matches($src, "https?://[^'`"\s\)]+") | ForEach-Object { $_.Value }
  $hostsOk = $true
  foreach ($u in $urls) {
    if (-not ($u.StartsWith('https://sandbox.monnify.com/') -or $u.StartsWith('https://sandbox.dojah.io/'))) { $hostsOk = $false }
  }
  Check 'N5 fixed official sandbox hosts only' $hostsOk
  Check 'N5 verified TLS (no bypass) + redirects disabled' (
    (-not ($src -match 'SkipCertificateCheck|ServerCertificateValidationCallback|DangerousAllowAny')) -and
    $src.Contains('MaximumRedirection = 0'))
  Check 'N5 one attempt per provider + fixed redaction failure message' (
    $src.Contains('$MAX_PER_PROVIDER = 1') -and
    $src.Contains("Write-Output 'REDACTION_TEST=FAIL'"))

  Write-Output ('SUMMARY failures=' + $failures)
  if ($failures -eq 0) { exit 0 } else { exit 1 }
} finally {
  try { Remove-Item -LiteralPath $tmp -Recurse -Force } catch { }
}
