<#
  Publish a DocuEdit release to GitHub (ahnsangwon13-crypto/docuedit) so installed apps see the update popup.

  Usage (after bumping "version" in package.json, editing release-notes.json, and building the installer):
    $env:NODE_TLS_REJECT_UNAUTHORIZED='0'; npm run build
    npx electron-builder --win nsis --publish never --config.directories.output="$env:TEMP\docuedit-release"
    powershell -ExecutionPolicy Bypass -File scripts\publish-release.ps1
    # or with an explicit installer path:
    powershell -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -SetupPath "C:\path\DocuEdit Setup 2.6.4.exe"

  What it does:
    1. Reads the version from package.json and the notes/history from release-notes.json.
    2. Uploads the installer as "DocuEdit.Setup.X.Y.Z.exe" (GitHub turns spaces into dots anyway).
    3. Writes updates.json { version, notes, history, url } pointing at that asset.
    4. Creates (or updates) release vX.Y.Z with both assets, not prerelease, marked latest.
       Apps fetch releases/latest/download/updates.json.
    5. Re-uploads the same updates.json to the v2.1.0 prerelease (the URL baked into 2.1.0-2.6.2).
  Re-running for the same version is safe: assets with the same sha256 are skipped, changed ones are replaced.
  Any failure stops the script. Assets are uploaded with curl because gh stalls on the 180MB installer here.
  Only release assets are uploaded; no source code is pushed.
#>
param(
  [string]$SetupPath,
  [string]$Repo = 'ahnsangwon13-crypto/docuedit',
  [string]$ShimTag = 'v2.1.0'
)

$ErrorActionPreference = 'Stop'
$gh = Join-Path $env:ProgramFiles 'GitHub CLI\gh.exe'
if (-not (Test-Path $gh)) { throw "GitHub CLI not found at $gh" }

function Invoke-Gh {
  & $gh @args
  if ($LASTEXITCODE -ne 0) { throw "gh $($args -join ' ') failed (exit $LASTEXITCODE)" }
}

function Write-Utf8 ([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}

$root = Split-Path -Parent $PSScriptRoot
$package = Get-Content -Raw -Encoding UTF8 (Join-Path $root 'package.json') | ConvertFrom-Json
$version = $package.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "Unexpected package.json version: $version" }
$tag = "v$version"

if (-not $SetupPath) { $SetupPath = Join-Path $env:TEMP "docuedit-release\DocuEdit Setup $version.exe" }
if (-not (Test-Path -LiteralPath $SetupPath)) { throw "Installer not found: $SetupPath" }
$setup = Get-Item -LiteralPath $SetupPath
if ($setup.Name -notmatch [regex]::Escape($version)) { throw "Installer name '$($setup.Name)' does not contain version $version" }
if ($setup.Length -lt 5MB) { throw "Installer is too small ($($setup.Length) bytes)" }

$notesFile = Join-Path $root 'release-notes.json'
$releaseNotes = Get-Content -Raw -Encoding UTF8 $notesFile | ConvertFrom-Json
$notes = @($releaseNotes.notes | Where-Object { $_ -and $_.Trim() })
if ($notes.Count -eq 0) { throw "release-notes.json has no notes" }
if ($notes.Count -gt 12) { throw "release-notes.json: at most 12 notes are shown" }
$history = @($releaseNotes.history)
if ($history.Count -gt 8) { throw "release-notes.json: at most 8 history entries are shown" }

$assetName = "DocuEdit.Setup.$version.exe"
$url = "https://github.com/$Repo/releases/download/$tag/$assetName"

$stage = Join-Path $env:TEMP "docuedit-publish-$version"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path $stage | Out-Null
$stagedSetup = Join-Path $stage $assetName
Copy-Item -LiteralPath $setup.FullName -Destination $stagedSetup

$manifest = [ordered]@{
  version = $version
  notes   = $notes
  history = $history
  url     = $url
}
$manifestPath = Join-Path $stage 'updates.json'
Write-Utf8 $manifestPath ($manifest | ConvertTo-Json -Depth 8)

$bodyPath = Join-Path $stage 'body.md'
Write-Utf8 $bodyPath ((($notes | ForEach-Object { "- $_" }) -join "`n") + "`n")

# Drafts are not returned by releases/tags/{tag}, so look the release up in the full list.
function Get-ReleaseId ([string]$Tag) {
  $lines = Invoke-Gh api "repos/$Repo/releases?per_page=100" --paginate --jq '.[] | {id, tag_name}'
  foreach ($line in @($lines)) {
    $release = $line | ConvertFrom-Json
    if ($release.tag_name -eq $Tag) { return [long]$release.id }
  }
  return $null
}

# gh release upload stalls on large files behind the corporate proxy, so assets go up with curl.
$token = (Invoke-Gh auth token | Out-String).Trim()
function Send-Asset ([long]$ReleaseId, [string]$Path, [string]$Name) {
  $digest = 'sha256:' + (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLower()
  $release = (Invoke-Gh api "repos/$Repo/releases/$ReleaseId" | Out-String) | ConvertFrom-Json
  foreach ($asset in @($release.assets | Where-Object { $_.name -eq $Name })) {
    if ($asset.state -eq 'uploaded' -and $asset.digest -eq $digest) {
      Write-Host "  $Name already uploaded (same sha256), skipping"
      return
    }
    Invoke-Gh api -X DELETE "repos/$Repo/releases/assets/$($asset.id)" | Out-Null
  }
  Write-Host "  uploading $Name ($((Get-Item -LiteralPath $Path).Length) bytes)"
  $response = Join-Path $stage 'upload-response.json'
  $code = curl.exe -k -sS -o $response -w '%{http_code}' -X POST `
    -H "Authorization: Bearer $token" -H 'Content-Type: application/octet-stream' `
    --data-binary "@$Path" "https://uploads.github.com/repos/$Repo/releases/$ReleaseId/assets?name=$Name"
  if ($LASTEXITCODE -ne 0 -or $code -ne '201') { throw "Upload of $Name failed (curl exit $LASTEXITCODE, http $code): $(Get-Content -Raw $response -ErrorAction SilentlyContinue)" }
  $uploaded = Get-Content -Raw -Encoding UTF8 $response | ConvertFrom-Json
  if ($uploaded.name -ne $Name) { throw "GitHub stored $Name as $($uploaded.name)" }
  if ($uploaded.digest -and $uploaded.digest -ne $digest) { throw "Digest mismatch for ${Name}: $($uploaded.digest) vs $digest" }
}

$releaseId = Get-ReleaseId $tag
if ($releaseId) {
  Write-Host "Release $tag exists (id $releaseId); updating assets"
} else {
  Write-Host "Creating draft release $tag"
  Invoke-Gh release create $tag --repo $Repo --draft --target main --title "DocuEdit $version" --notes-file $bodyPath | Out-Null
  $releaseId = Get-ReleaseId $tag
  if (-not $releaseId) { throw "Could not find release $tag after creating it" }
}
Send-Asset $releaseId $stagedSetup $assetName
Send-Asset $releaseId $manifestPath 'updates.json'
Invoke-Gh release edit $tag --repo $Repo --title "DocuEdit $version" --notes-file $bodyPath --draft=false --prerelease=false --latest | Out-Null

$assets = Invoke-Gh api "repos/$Repo/releases/tags/$tag" --jq '.assets[].browser_download_url'
if (@($assets) -notcontains $url) { throw "Uploaded installer URL does not match manifest url $url. Assets: $assets" }

$latest = Invoke-Gh api "repos/$Repo/releases/latest" --jq '.tag_name'
if ($latest -ne $tag) { throw "releases/latest is $latest, expected $tag" }

Write-Host "Updating $ShimTag shim manifest"
$shimId = Get-ReleaseId $ShimTag
if (-not $shimId) { throw "Shim release $ShimTag not found" }
Send-Asset $shimId $manifestPath 'updates.json'

Remove-Item -Force $stagedSetup
Write-Host "Published $tag"
Write-Host "  installer: $url"
Write-Host "  manifest:  https://github.com/$Repo/releases/latest/download/updates.json"
