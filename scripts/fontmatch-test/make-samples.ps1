param(
  [string]$OutDir = (Join-Path $env:TEMP 'docuedit-fontmatch')
)

# Draws one PNG per font with known word boxes (layout.json) for scripts/fontmatch-test/run.mjs.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$installed = @((New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.GetName(1033); $_.Name })

$malgunLines = @(
  @{ text = '신청인 성명 홍길동'; px = 30 },
  @{ text = '주소 서울특별시 강남구 테헤란로 123'; px = 30 },
  @{ text = '연락처 010-1234-5678'; px = 30 },
  @{ text = '신청 금액 500000원'; px = 30 }
)
$otherLines = @(
  @{ text = '신청인 성명 홍길동'; px = 30 },
  @{ text = '사업자 등록 번호 확인 및 보조금 지급'; px = 30 }
)

$samples = @(
  @{ name = 'malgun'; family = 'Malgun Gothic'; bold = $false; lines = $malgunLines },
  @{ name = 'malgun-37'; family = 'Malgun Gothic'; bold = $false; lines = @($malgunLines | ForEach-Object { @{ text = $_.text; px = 37.33 } }) },
  @{ name = 'malgun-bold'; family = 'Malgun Gothic'; bold = $true; lines = $otherLines },
  @{ name = 'batang'; family = 'Batang'; bold = $false; lines = $otherLines },
  @{ name = 'dotum'; family = 'Dotum'; bold = $false; lines = $otherLines },
  @{ name = 'gulim'; family = 'Gulim'; bold = $false; lines = $otherLines },
  @{ name = 'gungsuh'; family = 'Gungsuh'; bold = $false; lines = $otherLines },
  @{ name = 'nanumbarun'; family = 'NanumBarunGothicOTF'; bold = $false; lines = $otherLines },
  @{ name = 'multi'; family = 'Malgun Gothic'; bold = $false; hint = [System.Drawing.Text.TextRenderingHint]::AntiAlias; lines = @(
      @{ family = 'Batang'; text = '신청인 주소 서울특별시 강남구 테헤란로'; px = 26 },
      @{ family = 'Dotum'; text = '사업자 등록 번호 확인 및 보조금 지급'; px = 26 },
      @{ family = 'Gungsuh'; text = '위 사람은 아래와 같이 신청합니다'; px = 26 },
      @{ family = 'Malgun Gothic'; bold = $true; text = '보조금 지급 신청서 제출 확인'; px = 26 },
      @{ family = 'Gulim'; text = '통장 사본 첨부 서류 목록 안내'; px = 26 },
      @{ family = 'Batang'; text = '계약 금액 일금 오백만원정'; px = 26 }
    ) },
  @{ name = 'malgun-small'; family = 'Malgun Gothic'; bold = $false; lines = @(@{ text = '신청인 성명 홍길동'; px = 20 }, @{ text = '주소 서울특별시 강남구 123'; px = 20 }) }
)

$layout = @()
foreach ($sample in $samples) {
  if ($installed -notcontains $sample.family) { continue }
  $pageHeight = 120
  foreach ($line in $sample.lines) { $pageHeight += [int]($line.px * 3.4) }
  $bmp = New-Object System.Drawing.Bitmap 1000, ([math]::Max(500, $pageHeight))
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::White)
  $g.TextRenderingHint = if ($sample.hint) { $sample.hint } else { [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit }
  $format = [System.Drawing.StringFormat]::GenericTypographic
  $y = 60
  $lines = @()
  foreach ($line in $sample.lines) {
    $family = if ($line.family) { $line.family } else { $sample.family }
    $bold = if ($null -ne $line.bold) { $line.bold } else { $sample.bold }
    if ($installed -notcontains $family) { continue }
    $style = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
    $font = New-Object System.Drawing.Font($family, [single]$line.px, $style, [System.Drawing.GraphicsUnit]::Pixel)
    $space = $line.px * 0.3
    $x = 70.0
    $words = @()
    foreach ($word in $line.text.Split(' ')) {
      $size = $g.MeasureString($word, $font, 2000, $format)
      $g.DrawString($word, $font, [System.Drawing.Brushes]::Black, [single]$x, [single]$y, $format)
      $words += @{ text = $word; x = [math]::Round($x, 1); y = $y; width = [math]::Round($size.Width, 1); height = $line.px }
      $x += $size.Width + $space
    }
    $lines += @{ px = $line.px; family = $family; bold = $bold; words = $words }
    $font.Dispose()
    $y += [int]($line.px * 3.4)
  }
  $file = Join-Path $OutDir "$($sample.name).png"
  $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
  $layout += @{ name = $sample.name; file = $file; family = $sample.family; bold = $sample.bold; lines = $lines }
}

$json = ConvertTo-Json -InputObject $layout -Depth 8
[System.IO.File]::WriteAllText((Join-Path $OutDir 'layout.json'), $json, (New-Object System.Text.UTF8Encoding $false))
Write-Output "samples: $($layout.Count) -> $OutDir"
