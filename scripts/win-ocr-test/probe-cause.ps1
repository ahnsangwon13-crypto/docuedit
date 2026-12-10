# Reads one image with Windows OCR under different engines, pixel formats, scales and white borders,
# printing every line with its box, to find out what the engine reacts to.
#   powershell -NoProfile -STA -File scripts/win-ocr-test/probe-cause.ps1 -Path $env:TEMP\docuedit-sample.png
param([Parameter(Mandatory = $true)][string]$Path, [string]$Scales = '0.5,0.75,1,1.5,2', [string]$Pads = '0,48')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, [type]$t) { $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op)); $null = $task.Wait(-1); $task.Result }

$engines = [ordered]@{}
foreach ($tag in 'ko', 'ko-KR') {
  $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($tag))
  if ($e) { $engines[$tag] = $e }
}
$p = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($p) { $engines['profile'] = $p }
foreach ($k in $engines.Keys) { "engine {0} -> {1}" -f $k, $engines[$k].RecognizerLanguage.LanguageTag }

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])

function Read-Variant($engine, [double]$scale, [int]$pad, $format, $alpha) {
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $t = New-Object Windows.Graphics.Imaging.BitmapTransform
    $w = [int][math]::Round($dec.PixelWidth * $scale); $h = [int][math]::Round($dec.PixelHeight * $scale)
    $t.ScaledWidth = [uint32]$w; $t.ScaledHeight = [uint32]$h
    $t.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
    $decodeAs = if ($format -eq [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8) { [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8 } else { $format }
    $bmp = Await ($dec.GetSoftwareBitmapAsync($decodeAs, $alpha, $t,
        [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
        [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    if ($decodeAs -ne $format) {
      $conv = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bmp, $format)
      $bmp.Dispose()
      $bmp = $conv
    }
    if ($pad -gt 0) {
      $bpp = if ($format -eq [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8) { 1 } else { 4 }
      $buf = New-Object Windows.Storage.Streams.Buffer ([uint32]($w * $h * $bpp))
      $bmp.CopyToBuffer($buf)
      $src = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::ToArray($buf)
      $pw = $w + 2 * $pad; $ph = $h + 2 * $pad
      $dst = New-Object byte[] ($pw * $ph * $bpp)
      for ($i = 0; $i -lt $dst.Length; $i++) { $dst[$i] = 255 }
      for ($y = 0; $y -lt $h; $y++) { [Array]::Copy($src, $y * $w * $bpp, $dst, (($y + $pad) * $pw + $pad) * $bpp, $w * $bpp) }
      $bmp.Dispose()
      $bmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
        [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($dst), $format, $pw, $ph, $alpha)
    }
    $r = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $bmp.Dispose()
    $out = @()
    foreach ($line in $r.Lines) {
      $xs = $line.Words | ForEach-Object { $_.BoundingRect }
      $top = ($xs | Measure-Object -Property Y -Minimum).Minimum
      $bot = ($xs | ForEach-Object { $_.Y + $_.Height } | Measure-Object -Maximum).Maximum
      $out += ('[y {0,4:0}-{1,4:0}] {2}' -f (($top - $pad) / $scale), (($bot - $pad) / $scale), $line.Text)
    }
    return $out
  } finally { $stream.Dispose() }
}

$bgra = [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8
$gray = [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8
$pre = [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
$ign = [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore

'--- engines (scale 1, pad 0, Bgra8)'
foreach ($k in $engines.Keys) { "{0}:" -f $k; Read-Variant $engines[$k] 1 0 $bgra $pre | ForEach-Object { "   $_" } }
$ko = $engines[@($engines.Keys)[0]]
'--- pixel formats (scale 1, pad 0)'
'Bgra8/Ignore:'; Read-Variant $ko 1 0 $bgra $ign | ForEach-Object { "   $_" }
'Gray8:'; Read-Variant $ko 1 0 $gray $ign | ForEach-Object { "   $_" }
'--- scale x pad (Bgra8)'
foreach ($s in $Scales.Split(',')) {
  foreach ($pd in $Pads.Split(',')) {
    "scale {0} pad {1}:" -f $s, $pd
    Read-Variant $ko ([double]$s) ([int]$pd) $bgra $pre | ForEach-Object { "   $_" }
  }
}
