Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$resources = Join-Path $root "resources"
$assets = Join-Path $root "src\renderer\src\assets"
New-Item -ItemType Directory -Force -Path $resources, $assets | Out-Null

function New-RoundedRectPath([int]$x, [int]$y, [int]$w, [int]$h, [int]$r) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = [Math]::Max(2, $r * 2)
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function New-AppBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $pad = [int]($size * 0.05)
  $tile = New-RoundedRectPath $pad $pad ($size - 2 * $pad) ($size - 2 * $pad) ([int]($size * 0.22))
  $rect = New-Object System.Drawing.Rectangle $pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad)
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 15, 48, 112),
    [System.Drawing.Color]::FromArgb(255, 37, 99, 235),
    135
  )
  $g.FillPath($bg, $tile)

  $dw = [int]($size * 0.44)
  $dh = [int]($size * 0.54)
  $dx = [int](($size - $dw) / 2)
  $dy = [int]($size * 0.19)
  $fold = [int]($size * 0.12)

  $doc = New-Object System.Drawing.Drawing2D.GraphicsPath
  $doc.AddLine($dx, $dy, $dx + $dw - $fold, $dy)
  $doc.AddLine($dx + $dw - $fold, $dy, $dx + $dw, $dy + $fold)
  $doc.AddLine($dx + $dw, $dy + $fold, $dx + $dw, $dy + $dh)
  $doc.AddLine($dx + $dw, $dy + $dh, $dx, $dy + $dh)
  $doc.CloseFigure()
  $paper = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 250, 252, 255))
  $g.FillPath($paper, $doc)

  $foldPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $foldPath.AddLine(($dx + $dw - $fold), $dy, ($dx + $dw), ($dy + $fold))
  $foldPath.AddLine(($dx + $dw), ($dy + $fold), ($dx + $dw - $fold), ($dy + $fold))
  $foldPath.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 191, 205, 222))), $foldPath)

  $linePen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 148, 163, 184)), ([Math]::Max(1.5, $size / 48.0))
  $linePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $linePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $lx1 = $dx + [int]($dw * 0.16)
  $lx2 = $dx + [int]($dw * 0.82)
  $ly = $dy + [int]($dh * 0.34)
  $gap = [int]($size * 0.055)
  $g.DrawLine($linePen, $lx1, $ly, $lx2, $ly)
  $g.DrawLine($linePen, $lx1, ($ly + $gap), $lx2, ($ly + $gap))
  $g.DrawLine($linePen, $lx1, ($ly + 2 * $gap), ($lx2 - [int]($dw * 0.22)), ($ly + 2 * $gap))

  $sig = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 214, 163, 64)), ([Math]::Max(2.2, $size / 26.0))
  $sig.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $sig.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $sy = $dy + [int]($dh * 0.8)
  $g.DrawBezier(
    $sig,
    $lx1, $sy,
    ($lx1 + [int]($dw * 0.18)), ($sy - [int]($size * 0.07)),
    ($lx1 + [int]($dw * 0.42)), ($sy + [int]($size * 0.06)),
    ($lx1 + [int]($dw * 0.72)), ($sy - [int]($size * 0.015))
  )

  $g.Dispose()
  $bg.Dispose()
  $paper.Dispose()
  $linePen.Dispose()
  $sig.Dispose()
  return $bmp
}

$pngPath = Join-Path $resources "icon.png"
$bmp = New-AppBitmap 256
$bmp.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

$png = [System.IO.File]::ReadAllBytes($pngPath)
$header = New-Object byte[] 22
$header[2] = 1
$header[4] = 1
$header[10] = 1
$header[12] = 32
$header[14] = [byte]($png.Length -band 255)
$header[15] = [byte](($png.Length -shr 8) -band 255)
$header[16] = [byte](($png.Length -shr 16) -band 255)
$header[17] = [byte](($png.Length -shr 24) -band 255)
$header[18] = 22
$ico = New-Object byte[] ($header.Length + $png.Length)
[Array]::Copy($header, 0, $ico, 0, $header.Length)
[Array]::Copy($png, 0, $ico, $header.Length, $png.Length)
[System.IO.File]::WriteAllBytes((Join-Path $resources "icon.ico"), $ico)
Copy-Item $pngPath (Join-Path $assets "icon.png") -Force
Write-Output "OK $pngPath"
