$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$OutputEncoding = [Console]::OutputEncoding
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await([object]$WinRtTask, [type]$ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
$engine = $null
foreach ($tag in @('ko', 'ko-KR')) {
  try {
    $lang = [Windows.Globalization.Language]::new($tag)
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    if ($engine) { break }
  } catch {}
}
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) {
  [Console]::Out.WriteLine('{"ok":false,"error":"no-engine"}')
  [Console]::Out.Flush()
  exit 1
}
$maxDim = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
$pixelsReady = $false
try {
  Add-Type -TypeDefinition @'
public static class DocuEditOcrPixels {
  public static byte[] Prepare(byte[] src, int w, int h, int pad, double gamma) {
    int pw = w + 2 * pad, ph = h + 2 * pad;
    byte[] dst = new byte[pw * ph * 4];
    for (int i = 0; i < dst.Length; i++) dst[i] = 255;
    byte[] lut = new byte[256];
    for (int v = 0; v < 256; v++) lut[v] = gamma > 0 ? (byte)System.Math.Round(255.0 * System.Math.Pow(v / 255.0, gamma)) : (byte)v;
    for (int y = 0; y < h; y++) {
      int s = y * w * 4, d = ((y + pad) * pw + pad) * 4;
      for (int x = 0; x < w; x++, s += 4, d += 4) {
        dst[d] = lut[src[s]]; dst[d + 1] = lut[src[s + 1]]; dst[d + 2] = lut[src[s + 2]]; dst[d + 3] = 255;
      }
    }
    return dst;
  }
}
'@
  $pixelsReady = $true
} catch {}
[Console]::Out.WriteLine('{"ok":true,"ready":true,"proto":2}')
[Console]::Out.Flush()
# A request is either a bare file path or JSON {path, scale, crop:{x,y,width,height}} with crop in source
# pixels. Word boxes always come back in source pixels.
while ($true) {
  $request = [Console]::In.ReadLine()
  if ($null -eq $request) { break }
  $request = $request.Trim()
  if ($request -eq '') { continue }
  if ($request -eq 'EXIT') { break }
  $stream = $null
  $bitmap = $null
  try {
    $scale = 1.0
    $scaleY = $null
    $crop = $null
    $job = $null
    if ($request.StartsWith('{')) {
      $job = $request | ConvertFrom-Json
      $path = [string]$job.path
      if ($job.scale) { $scale = [double]$job.scale }
      if ($job.scaleY) { $scaleY = [double]$job.scaleY }
      if ($job.crop) { $crop = $job.crop }
    } else {
      $path = $request
    }
    if ($null -eq $scaleY) { $scaleY = $scale }
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $srcW = [int]$decoder.PixelWidth
    $srcH = [int]$decoder.PixelHeight
    $scaledW = [math]::Max(1, [int][math]::Round($srcW * $scale))
    $scaledH = [math]::Max(1, [int][math]::Round($srcH * $scaleY))
    $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
    $transform.ScaledWidth = [uint32]$scaledW
    $transform.ScaledHeight = [uint32]$scaledH
    $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
    $offX = 0
    $offY = 0
    $outW = $scaledW
    $outH = $scaledH
    if ($crop) {
      $offX = [math]::Max(0, [math]::Min($scaledW - 1, [int][math]::Floor([double]$crop.x * $scale)))
      $offY = [math]::Max(0, [math]::Min($scaledH - 1, [int][math]::Floor([double]$crop.y * $scaleY)))
      $outW = [math]::Max(1, [math]::Min($scaledW - $offX, [int][math]::Ceiling([double]$crop.width * $scale)))
      $outH = [math]::Max(1, [math]::Min($scaledH - $offY, [int][math]::Ceiling([double]$crop.height * $scaleY)))
      $bounds = New-Object Windows.Graphics.Imaging.BitmapBounds
      $bounds.X = [uint32]$offX
      $bounds.Y = [uint32]$offY
      $bounds.Width = [uint32]$outW
      $bounds.Height = [uint32]$outH
      $transform.Bounds = $bounds
    }
    if ($outW -gt $maxDim -or $outH -gt $maxDim) { throw 'image-too-large' }
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync(
      [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
      [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
      $transform,
      [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
      [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
    )) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $pad = 0
    $gamma = 0.0
    if ($job -and $job.pad) { $pad = [math]::Max(0, [int]$job.pad) }
    if ($job -and $job.gamma) { $gamma = [double]$job.gamma }
    if ($pixelsReady -and ($pad -gt 0 -or $gamma -gt 0)) {
      # Windows OCR returns nothing for short strips, so crops get a white border. Gamma darkens the
      # anti-aliased edge pixels that hold short strokes such as the side bar of the Hangul vowel eo.
      # Keep this file ASCII: Windows PowerShell reads a BOM-less script in the ANSI code page.
      $padW = $outW + 2 * $pad
      $padH = $outH + 2 * $pad
      $buffer = New-Object Windows.Storage.Streams.Buffer ([uint32]($outW * $outH * 4))
      $bitmap.CopyToBuffer($buffer)
      $srcBytes = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::ToArray($buffer)
      $dstBytes = [DocuEditOcrPixels]::Prepare($srcBytes, $outW, $outH, $pad, $gamma)
      $bitmap.Dispose()
      $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
        [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($dstBytes),
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, $padW, $padH,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)
      $offX -= $pad
      $offY -= $pad
    }
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = New-Object System.Collections.Generic.List[object]
    $li = 0
    foreach ($line in $result.Lines) {
      $words = New-Object System.Collections.Generic.List[object]
      foreach ($word in $line.Words) {
        $b = $word.BoundingRect
        $words.Add([ordered]@{
          text = [string]$word.Text
          x = ([double]$b.X + $offX) / $scale
          y = ([double]$b.Y + $offY) / $scaleY
          width = [double]$b.Width / $scale
          height = [double]$b.Height / $scaleY
          line = $li
        })
      }
      $lines.Add([ordered]@{ text = [string]$line.Text; words = $words })
      $li++
    }
    $json = @{ ok = $true; width = $srcW; height = $srcH; lines = $lines } | ConvertTo-Json -Compress -Depth 6
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
  } catch {
    $msg = ($_.Exception.Message -replace '\\', '/' -replace '"', "'")
    [Console]::Out.WriteLine(('{"ok":false,"error":"' + $msg + '"}'))
    [Console]::Out.Flush()
  } finally {
    if ($bitmap) { $bitmap.Dispose() }
    if ($stream) { $stream.Dispose() }
  }
}
