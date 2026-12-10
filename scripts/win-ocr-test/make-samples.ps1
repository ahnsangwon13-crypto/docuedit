param(
  [string]$OutDir = (Join-Path $env:TEMP 'docuedit-winocr')
)

# A4 pages of Korean form lines at scan resolutions (150/300 DPI, 10-14pt) plus the 37.3px Malgun sample
# from the bug report. layout.json lists the expected text of every line for scripts/win-ocr-test/run.ts.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$installed = @((New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.GetName(1033); $_.Name })

$formLines = @(
  '신청인 성명 홍길동',
  '주소 경기도 광명시 광명로14길 25',
  '101동 703호 김소희',
  '서울특별시 강남구 테헤란로 123 401동',
  '연락처 010-1234-5678',
  '신청 금액 500000원',
  '위 사람은 아래와 같이 신청합니다'
)
$reportLines = @('신청인 성명 홍길동', '주소 서울특별시 강남구 테헤란로 123', '연락처 010-1234-5678', '신청 금액 500000원')

function Save-Page($bmp, $file, [bool]$scan) {
  if (-not $scan) {
    $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
    return
  }
  # Scanner-like: soften by a down/up resample, then JPEG at moderate quality.
  $small = New-Object System.Drawing.Bitmap ([int]($bmp.Width * 0.7)), ([int]($bmp.Height * 0.7))
  $g = [System.Drawing.Graphics]::FromImage($small)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
  $g.DrawImage($bmp, 0, 0, $small.Width, $small.Height)
  $g.Dispose()
  $back = New-Object System.Drawing.Bitmap $bmp.Width, $bmp.Height
  $g = [System.Drawing.Graphics]::FromImage($back)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
  $g.DrawImage($small, 0, 0, $bmp.Width, $bmp.Height)
  $g.Dispose()
  $small.Dispose()
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $params = New-Object System.Drawing.Imaging.EncoderParameters 1
  $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]55)
  $back.Save($file, $codec, $params)
  $back.Dispose()
}

$layout = @()
$pages = @()
foreach ($dpi in @(150, 300)) {
  foreach ($family in @('Batang', 'Dotum', 'Malgun Gothic', 'Gulim')) {
    foreach ($scan in @($false, $true)) {
      if ($scan -and $dpi -eq 150 -and $family -ne 'Batang') { continue }
      $pages += @{ dpi = $dpi; family = $family; scan = $scan }
    }
  }
}

foreach ($page in $pages) {
  if ($installed -notcontains $page.family) { continue }
  $w = [int][math]::Round(8.27 * $page.dpi)
  $h = [int][math]::Round(11.69 * $page.dpi)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $bmp.SetResolution($page.dpi, $page.dpi)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear($(if ($page.scan) { [System.Drawing.Color]::FromArgb(246, 245, 241) } else { [System.Drawing.Color]::White }))
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $y = [double]$page.dpi
  $expected = @()
  foreach ($pt in @(10, 12, 14)) {
    $px = $pt * $page.dpi / 72
    $font = New-Object System.Drawing.Font($page.family, [single]$px, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    foreach ($text in $formLines) {
      $g.DrawString($text, $font, [System.Drawing.Brushes]::Black, [single]($page.dpi * 0.9), [single]$y)
      $expected += @{ text = $text; pt = $pt; px = [math]::Round($px, 1); y = [math]::Round($y) }
      $y += $px * 1.9
    }
    $font.Dispose()
    $y += $page.dpi * 0.2
  }
  $g.Dispose()
  $name = "a4-$($page.dpi)-$($page.family.Replace(' ', '').ToLower())$(if ($page.scan) { '-scan' })"
  $file = Join-Path $OutDir "$name.$(if ($page.scan) { 'jpg' } else { 'png' })"
  Save-Page $bmp $file $page.scan
  $bmp.Dispose()
  $layout += @{ name = $name; file = $file; lines = $expected }
}

foreach ($sample in @(@{ name = 'malgun-37'; px = 37.33 }, @{ name = 'malgun-30'; px = 30 }, @{ name = 'malgun-50'; px = 50 })) {
  $bmp = New-Object System.Drawing.Bitmap 1000, ([int](120 + $sample.px * 3.4 * $reportLines.Count))
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::White)
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $font = New-Object System.Drawing.Font('Malgun Gothic', [single]$sample.px, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $format = [System.Drawing.StringFormat]::GenericTypographic
  $y = 60
  $expected = @()
  foreach ($text in $reportLines) {
    $g.DrawString($text, $font, [System.Drawing.Brushes]::Black, [single]70, [single]$y, $format)
    $expected += @{ text = $text; pt = 0; px = $sample.px; y = $y }
    $y += [int]($sample.px * 3.4)
  }
  $font.Dispose()
  $g.Dispose()
  $file = Join-Path $OutDir "$($sample.name).png"
  $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $layout += @{ name = $sample.name; file = $file; lines = $expected }
}

$report = Join-Path $env:TEMP 'docuedit-sample.png'
if (Test-Path $report) {
  $i = 0
  $layout += @{ name = 'docuedit-sample'; file = $report; lines = @($reportLines | ForEach-Object { @{ text = $_; pt = 0; px = 37.33; y = 60 + 80 * $i }; $i++ }) }
}

$json = ConvertTo-Json -InputObject $layout -Depth 6
[System.IO.File]::WriteAllText((Join-Path $OutDir 'layout.json'), $json, (New-Object System.Text.UTF8Encoding $false))
Write-Output "pages: $($layout.Count) -> $OutDir"
