<#
  Builds the Android app: web part, sync, then a signed APK (to install directly) and AAB (for Google Play).
    powershell -ExecutionPolicy Bypass -File scripts\build-android.ps1 [-DebugOnly]
  Needs a JDK and Android SDK in %LOCALAPPDATA%\docuedit-android and the signing key in %USERPROFILE%\.docuedit.
#>
param([switch]$DebugOnly, [switch]$WithEmulator)
$root = Split-Path -Parent $PSScriptRoot
$tools = "$env:LOCALAPPDATA\docuedit-android"
$env:JAVA_HOME = "$tools\jdk"
$env:ANDROID_HOME = "$tools\sdk"
# The company network re-signs HTTPS; use the certificates Windows already trusts.
$env:JAVA_TOOL_OPTIONS = '-Djavax.net.ssl.trustStoreType=Windows-ROOT'
function Step([scriptblock]$Run) {
  & $Run 2>&1 | ForEach-Object { "$_" }
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
Set-Location $root
Step { npx vite build --config mobile/vite.config.ts --logLevel warn }
if ($WithEmulator) { Step { node scripts/android-node.mjs --with-x86 } } else { Step { node scripts/android-node.mjs } }
Set-Location "$root\mobile"
Step { npx cap sync android }
Set-Location "$root\mobile\android"
if ($DebugOnly) { Step { .\gradlew.bat assembleDebug --console=plain -q } }
else { Step { .\gradlew.bat assembleRelease bundleRelease --console=plain -q } }
Get-ChildItem app\build\outputs -Recurse -Include *.apk, *.aab | ForEach-Object { "$($_.FullName)  $([math]::Round($_.Length / 1MB, 1)) MB" }
