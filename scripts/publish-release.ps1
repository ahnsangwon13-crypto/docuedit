<#
  Publish a DocuEdit release to GitHub (ahnsangwon13-crypto/docuedit) so installed apps auto-update.

  Full release (installer + ~1.2 MB fast bundle):
    $env:NODE_TLS_REJECT_UNAUTHORIZED='0'; npm run build
    npx electron-builder --win nsis --publish never --config.directories.output="$env:TEMP\docuedit-release"
    powershell -ExecutionPolicy Bypass -File scripts\publish-release.ps1

  Fast code-only release (~1.2 MB bundle only, takes ~5 seconds — for 2.6.8+ installs):
    $env:NODE_TLS_REJECT_UNAUTHORIZED='0'; npm run build
    powershell -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -BundleOnly

  What it does:
    1. Reads version from package.json and notes/history from release-notes.json.
    2. Runs scripts/make-bundle.mjs to create docuedit-bundle-X.Y.Z.bin.gz and its SHA-256.
    3. Unless -BundleOnly, uploads the installer as "DocuEdit.Setup.X.Y.Z.exe".
    4. Uploads docuedit-bundle-X.Y.Z.bin.gz and updates.json { version, notes, history, url, bundle }.
       - 2.6.8+ installs download the ~1.2 MB bundle in the background and apply it without an installer wizard.
       - Older installs (or Electron major upgrades) fall back to `url` (the NSIS Setup exe).
    5. Re-uploads the same updates.json to the v2.1.0 shim release (baked into 2.1.0-2.6.2).
  Re-running for the same version is safe: assets with the same sha256 are skipped, changed ones are replaced.
  Only release assets are uploaded; no source code is pushed.
#>
param(
  [string]$SetupPath,
  [switch]$BundleOnly,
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

$notesFile = Join-Path $root 'release-notes.json'
$releaseNotes = Get-Content -Raw -Encoding UTF8 $notesFile | ConvertFrom-Json
$notes = @($releaseNotes.notes | Where-Object { $_ -and $_.Trim() })
if ($notes.Count -eq 0) { throw "release-notes.json has no notes" }
if ($notes.Count -gt 12) { throw "release-notes.json: at most 12 notes are shown" }
$history = @($releaseNotes.history)
if ($history.Count -gt 8) { throw "release-notes.json: at most 8 history entries are shown" }

$stage = Join-Path $env:TEMP "docuedit-publish-$version"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path $stage | Out-Null

# Build the lightweight code bundle (~1.2 MB).
$bundleAssetName = "docuedit-bundle-$version.bin.gz"
$stagedBundle = Join-Path $stage $bundleAssetName
$bundleJson = node (Join-Path $root 'scripts\make-bundle.mjs') --out $stagedBundle --version $version
if ($LASTEXITCODE -ne 0) { throw "make-bundle.mjs failed (exit $LASTEXITCODE)" }
$bundleInfo = $bundleJson | ConvertFrom-Json
$bundleUrl = "https://github.com/$Repo/releases/download/$tag/$bundleAssetName"
Write-Host "Built $bundleAssetName ($($bundleInfo.bytes) bytes, $($bundleInfo.fileCount) files, electron $($bundleInfo.electronMajor))"

$assetName = "DocuEdit.Setup.$version.exe"
$stagedSetup = $null
$exeSha256 = $null
if ($BundleOnly) {
  # Keep the previous release's Setup exe URL for older installs that don't understand `bundle`.
  $prevManifestPath = Join-Path $stage 'prev-updates.json'
  $code = curl.exe -k -sSL -o $prevManifestPath -w '%{http_code}' "https://github.com/$Repo/releases/latest/download/updates.json"
  if ($LASTEXITCODE -ne 0 -or $code -ne '200') { throw "Could not fetch previous updates.json for -BundleOnly (http $code)" }
  $prev = Get-Content -Raw -Encoding UTF8 $prevManifestPath | ConvertFrom-Json
  if (-not $prev.url) { throw "Previous updates.json has no installer url" }
  $url = [string]$prev.url
  if ($prev.PSObject.Properties['sha256'] -and $prev.sha256) { $exeSha256 = ([string]$prev.sha256).Trim().ToLower() }
  Write-Host "BundleOnly mode: keeping fallback installer url $url"
} else {
  if (-not $SetupPath) { $SetupPath = Join-Path $env:TEMP "docuedit-release\DocuEdit Setup $version.exe" }
  if (-not (Test-Path -LiteralPath $SetupPath)) { throw "Installer not found: $SetupPath" }
  $setup = Get-Item -LiteralPath $SetupPath
  if ($setup.Name -notmatch [regex]::Escape($version)) { throw "Installer name '$($setup.Name)' does not contain version $version" }
  if ($setup.Length -lt 5MB) { throw "Installer is too small ($($setup.Length) bytes)" }
  $url = "https://github.com/$Repo/releases/download/$tag/$assetName"
  $stagedSetup = Join-Path $stage $assetName
  Copy-Item -LiteralPath $setup.FullName -Destination $stagedSetup
  $exeSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $stagedSetup).Hash.ToLower()
}

$manifest = [ordered]@{
  version = $version
  notes   = $notes
  history = $history
  url     = $url
}
if ($exeSha256) {
  $manifest.sha256 = $exeSha256
}
$manifest.bundle = [ordered]@{
  url           = $bundleUrl
  sha256        = $bundleInfo.sha256
  electronMajor = [string]$bundleInfo.electronMajor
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
  $code = curl.exe -k -sS --retry 4 --retry-delay 2 --retry-all-errors -o $response -w '%{http_code}' -X POST `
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
  for ($try = 0; $try -lt 5 -and -not $releaseId; $try += 1) {
    Start-Sleep -Seconds 2
    $releaseId = Get-ReleaseId $tag
  }
  if (-not $releaseId) { throw "Could not find release $tag after creating it" }
}
if ($stagedSetup) {
  Send-Asset $releaseId $stagedSetup $assetName
}
Send-Asset $releaseId $stagedBundle $bundleAssetName
Send-Asset $releaseId $manifestPath 'updates.json'
Invoke-Gh release edit $tag --repo $Repo --title "DocuEdit $version" --notes-file $bodyPath --draft=false --prerelease=false --latest | Out-Null

$assets = Invoke-Gh api "repos/$Repo/releases/tags/$tag" --jq '.assets[].browser_download_url'
if (@($assets) -notcontains $bundleUrl) { throw "Uploaded bundle URL does not match manifest url $bundleUrl. Assets: $assets" }
if ($stagedSetup -and (@($assets) -notcontains $url)) { throw "Uploaded installer URL does not match manifest url $url. Assets: $assets" }

$latest = Invoke-Gh api "repos/$Repo/releases/latest" --jq '.tag_name'
if ($latest -ne $tag) { throw "releases/latest is $latest, expected $tag" }

Write-Host "Updating $ShimTag shim manifest"
$shimId = Get-ReleaseId $ShimTag
if (-not $shimId) { throw "Shim release $ShimTag not found" }
Send-Asset $shimId $manifestPath 'updates.json'

$docsReleasePath = Join-Path $root 'docs\release.json'
if (Test-Path (Split-Path $docsReleasePath -Parent)) {
  $siteSize = if ($stagedSetup -and (Test-Path -LiteralPath $stagedSetup)) { (Get-Item -LiteralPath $stagedSetup).Length } else { $null }
  $siteDate = if ($releaseNotes.history.Count -gt 0 -and $releaseNotes.history[0].date) { $releaseNotes.history[0].date } else { (Get-Date -Format 'yyyy-MM-dd') }
  $siteManifest = [ordered]@{
    version = $version
    date = $siteDate
    url = $url
    sizeBytes = $siteSize
    sha256 = $exeSha256
    notes = @($releaseNotes.notes)
    history = @($releaseNotes.history)
  }
  [System.IO.File]::WriteAllText($docsReleasePath, ($siteManifest | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
  Write-Host "Updated docs/release.json for v$version"
}

if ($stagedSetup) { Remove-Item -Force $stagedSetup }
Write-Host "Published $tag"
Write-Host "  bundle:    $bundleUrl"
Write-Host "  installer: $url"
Write-Host "  manifest:  https://github.com/$Repo/releases/latest/download/updates.json"
