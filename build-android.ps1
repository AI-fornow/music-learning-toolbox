#requires -Version 5.1
<#
Build the Debug APK for Music Learning Toolbox.

Usage:
  powershell -NoProfile -ExecutionPolicy Bypass -File .\build-android.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File .\build-android.ps1 -JdkPath "D:\Tools\jdk-21"
  powershell -NoProfile -ExecutionPolicy Bypass -File .\build-android.ps1 -Clean

JDK resolution order:
  1. -JdkPath parameter
  2. jdkPath in build.local.json (project root, ignored by git)
  3. JAVA_HOME environment variable
  4. Local JDK 21 discovery under %USERPROFILE%\.jdks and standard Program Files folders

Environment variables are only changed for this PowerShell process.
#>
[CmdletBinding()]
param(
  [string]$JdkPath = '',
  [string]$AndroidHome = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }),
  [string]$GradleUserHome = $(if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { Join-Path $HOME '.gradle' }),
  [switch]$Clean
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectRoot

function Fail([string]$Message) {
  Write-Host "[build] ERROR: $Message" -ForegroundColor Red
  exit 1
}

function Get-JavaMajor([string]$JavaExe) {
  # java -version writes to stderr; avoid treating it as a terminating error
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & $JavaExe -version 2>&1 | Out-String
    if ($output -match 'version "(\d+)') {
      return [int]$Matches[1]
    }
  } catch {
  } finally {
    $ErrorActionPreference = $previous
  }
  return 0
}

# ---------- 1. Resolve JDK 21 ----------

$jdkCandidates = @()
if ($JdkPath) { $jdkCandidates += $JdkPath }

$localConfig = Join-Path $ProjectRoot 'build.local.json'
if (Test-Path $localConfig) {
  try {
    $config = Get-Content -Raw -Path $localConfig | ConvertFrom-Json
    if ($config.jdkPath) { $jdkCandidates += [string]$config.jdkPath }
    if ($config.androidHome) { $AndroidHome = [string]$config.androidHome }
    if ($config.gradleUserHome) { $GradleUserHome = [string]$config.gradleUserHome }
  } catch {
    Fail "Invalid build.local.json: $($_.Exception.Message)"
  }
}

if (-not $jdkCandidates -and $env:JAVA_HOME) {
  $jdkCandidates += $env:JAVA_HOME
}

$searchRoots = @(
  (Join-Path $env:USERPROFILE '.jdks'),
  'C:\Program Files\Java',
  'C:\Program Files\Eclipse Adoptium',
  'C:\Program Files\Microsoft'
)
foreach ($root in $searchRoots) {
  if (Test-Path $root) {
    Get-ChildItem -Path $root -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '21' } |
      ForEach-Object { $jdkCandidates += $_.FullName }
  }
}

$resolvedJdk = $null
foreach ($candidate in $jdkCandidates) {
  if (-not $candidate) { continue }
  $javaExe = Join-Path $candidate 'bin\java.exe'
  $javacExe = Join-Path $candidate 'bin\javac.exe'
  if ((Test-Path $javaExe) -and (Test-Path $javacExe) -and ((Get-JavaMajor $javaExe) -eq 21)) {
    $resolvedJdk = (Resolve-Path $candidate).Path
    break
  }
}

if (-not $resolvedJdk) {
  Fail 'JDK 21 was not found. Pass -JdkPath <path>, set jdkPath in build.local.json, or point JAVA_HOME to a JDK 21.'
}

# ---------- 2. Validate Android SDK and Gradle wrapper ----------

if (-not (Test-Path $AndroidHome)) {
  Fail "Android SDK not found at $AndroidHome. Pass -AndroidHome or set androidHome in build.local.json."
}
foreach ($dir in @('platforms', 'build-tools', 'platform-tools')) {
  if (-not (Test-Path (Join-Path $AndroidHome $dir))) {
    Fail "Android SDK is missing directory '$dir' under $AndroidHome."
  }
}

$gradlew = Join-Path $ProjectRoot 'android\gradlew.bat'
if (-not (Test-Path $gradlew)) {
  Fail "Gradle wrapper not found: $gradlew"
}

if (-not (Test-Path $GradleUserHome)) {
  New-Item -ItemType Directory -Path $GradleUserHome -Force | Out-Null
}

# ---------- 3. Process-level environment ----------

$env:JAVA_HOME = $resolvedJdk
$env:ANDROID_HOME = $AndroidHome
$env:ANDROID_SDK_ROOT = $AndroidHome
$env:GRADLE_USER_HOME = $GradleUserHome
$env:PATH = "$resolvedJdk\bin;$AndroidHome\platform-tools;$env:PATH"

$sdkDirValue = $AndroidHome -replace '\\', '/'
$localProps = Join-Path $ProjectRoot 'android\local.properties'
Set-Content -Path $localProps -Value "sdk.dir=$sdkDirValue" -Encoding ASCII

Write-Host "[build] JDK 21:       $resolvedJdk"
Write-Host "[build] Android SDK:  $AndroidHome"
Write-Host "[build] Gradle home:  $GradleUserHome"
Write-Host "[build] Project root: $ProjectRoot"

# ---------- 4. Clean only project-owned generated artifacts ----------

if ($Clean) {
  foreach ($target in @(
    (Join-Path $ProjectRoot 'dist'),
    (Join-Path $ProjectRoot 'android\app\build\outputs\apk\debug'),
    (Join-Path $ProjectRoot 'android\app\src\main\assets\public')
  )) {
    if (Test-Path $target) {
      Write-Host "[build] Clean: $target"
      Remove-Item -Recurse -Force -Path $target
    }
  }
}

# Remove stale Web / Capacitor assets so old hashed bundles never linger in the APK
foreach ($generated in @(
  (Join-Path $ProjectRoot 'dist'),
  (Join-Path $ProjectRoot 'android\app\src\main\assets\public')
)) {
  if (Test-Path $generated) {
    Remove-Item -Recurse -Force -Path $generated
  }
}

# ---------- 5. Build pipeline (fail fast) ----------

Write-Host ''
Write-Host '[build] ==> npm test' -ForegroundColor Cyan
& npm.cmd test
if ($LASTEXITCODE -ne 0) { Fail "npm test failed (exit code $LASTEXITCODE)" }

Write-Host ''
Write-Host '[build] ==> npm run build' -ForegroundColor Cyan
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { Fail "npm run build failed (exit code $LASTEXITCODE)" }

Write-Host ''
Write-Host '[build] ==> npx cap sync android' -ForegroundColor Cyan
& npx.cmd cap sync android
if ($LASTEXITCODE -ne 0) { Fail "npx cap sync android failed (exit code $LASTEXITCODE)" }

Write-Host ''
Write-Host '[build] ==> gradlew assembleDebug' -ForegroundColor Cyan
Push-Location (Join-Path $ProjectRoot 'android')
try {
  & .\gradlew.bat assembleDebug --console=plain
  $gradleExit = $LASTEXITCODE
} finally {
  Pop-Location
}
if ($gradleExit -ne 0) { Fail "gradlew assembleDebug failed (exit code $gradleExit)" }

# ---------- 6. Verify and report APK ----------

$apkPath = Join-Path $ProjectRoot 'android\app\build\outputs\apk\debug\app-debug.apk'
if (-not (Test-Path $apkPath)) {
  Fail "APK not found after build: $apkPath"
}

$apk = Get-Item $apkPath
$sha256 = (Get-FileHash -Path $apkPath -Algorithm SHA256).Hash.ToLower()

Write-Host ''
Write-Host '[build] BUILD SUCCESS' -ForegroundColor Green
Write-Host "[build] APK path: $($apk.FullName)"
Write-Host "[build] APK size: $($apk.Length) bytes"
Write-Host "[build] SHA-256:  $sha256"
exit 0
