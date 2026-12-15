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
  public static byte[] Transform(
      byte[] src, int srcW, int srcH,
      int cx, int cy, int cw, int ch,
      int outW, int outH, int pad, double gamma, int clean) {
    int pw = outW + 2 * pad, ph = outH + 2 * pad;
    byte[] dst = new byte[pw * ph * 4];
    for (int i = 0; i < dst.Length; i++) dst[i] = 255;
    byte[] lut = new byte[256];
    for (int v = 0; v < 256; v++) lut[v] = gamma > 0 ? (byte)System.Math.Round(255.0 * System.Math.Pow(v / 255.0, gamma)) : (byte)v;
    int colorFloor = (clean * 55) / 100;
    bool same = cw == outW && ch == outH;
    // Precompute X source indices & fixed-point weights once per image (not per pixel).
    int[] x0a = new int[outW];
    int[] x1a = new int[outW];
    int[] wxa = new int[outW];
    double sx = (double)cw / outW;
    double sy = (double)ch / outH;
    int maxX = srcW - 1, maxY = srcH - 1;
    for (int x = 0; x < outW; x++) {
      double fx = cx + (x + 0.5) * sx - 0.5;
      int ix = (int)fx;
      if (fx < 0) ix = 0;
      int w = (int)((fx - ix) * 256.0 + 0.5);
      if (w < 0) w = 0; else if (w > 256) w = 256;
      int ix1 = ix + 1;
      if (ix > maxX) ix = maxX;
      if (ix1 > maxX) ix1 = maxX;
      x0a[x] = ix * 4;
      x1a[x] = ix1 * 4;
      wxa[x] = w;
    }
    int stride = srcW * 4;
    for (int y = 0; y < outH; y++) {
      int d = ((y + pad) * pw + pad) * 4;
      if (same) {
        int s = (cy + y) * stride + cx * 4;
        for (int x = 0; x < outW; x++, s += 4, d += 4) {
          int b = src[s], g = src[s + 1], r = src[s + 2];
          if (clean > 0) {
            int lum = (r * 77 + g * 150 + b * 29) >> 8;
            int mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
            int mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
            byte v = (lum >= clean || (mx - mn > 22 && lum > colorFloor)) ? (byte)255 : lut[lum];
            dst[d] = v; dst[d + 1] = v; dst[d + 2] = v; dst[d + 3] = 255;
          } else {
            dst[d] = lut[b]; dst[d + 1] = lut[g]; dst[d + 2] = lut[r]; dst[d + 3] = 255;
          }
        }
        continue;
      }
      double fy = cy + (y + 0.5) * sy - 0.5;
      int iy = (int)fy;
      if (fy < 0) iy = 0;
      int wy = (int)((fy - iy) * 256.0 + 0.5);
      if (wy < 0) wy = 0; else if (wy > 256) wy = 256;
      int iwy = 256 - wy;
      int iy1 = iy + 1;
      if (iy > maxY) iy = maxY;
      if (iy1 > maxY) iy1 = maxY;
      int row0 = iy * stride;
      int row1 = iy1 * stride;
      for (int x = 0; x < outW; x++, d += 4) {
        int ox0 = x0a[x], ox1 = x1a[x], wx = wxa[x], iwx = 256 - wx;
        int i00 = row0 + ox0, i10 = row0 + ox1;
        int i01 = row1 + ox0, i11 = row1 + ox1;
        int b = (((src[i00] * iwx + src[i10] * wx) * iwy + (src[i01] * iwx + src[i11] * wx) * wy) + 32768) >> 16;
        int g = (((src[i00 + 1] * iwx + src[i10 + 1] * wx) * iwy + (src[i01 + 1] * iwx + src[i11 + 1] * wx) * wy) + 32768) >> 16;
        int r = (((src[i00 + 2] * iwx + src[i10 + 2] * wx) * iwy + (src[i01 + 2] * iwx + src[i11 + 2] * wx) * wy) + 32768) >> 16;
        if (clean > 0) {
          int lum = (r * 77 + g * 150 + b * 29) >> 8;
          int mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
          int mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
          byte v = (lum >= clean || (mx - mn > 22 && lum > colorFloor)) ? (byte)255 : lut[lum];
          dst[d] = v; dst[d + 1] = v; dst[d + 2] = v; dst[d + 3] = 255;
        } else {
          dst[d] = lut[b]; dst[d + 1] = lut[g]; dst[d + 2] = lut[r]; dst[d + 3] = 255;
        }
      }
    }
    return dst;
  }
  public static byte[] CleanTransform(
      byte[] src, int srcW, int srcH,
      int cx, int cy, int cw, int ch,
      int outW, int outH, int pad, double gamma, int clean) {
    int pw = outW + 2 * pad, ph = outH + 2 * pad;
    byte[] dst = new byte[pw * ph * 4];
    for (int i = 0; i < dst.Length; i++) dst[i] = 255;
    byte[] lut = new byte[256];
    for (int v = 0; v < 256; v++) lut[v] = gamma > 0 ? (byte)System.Math.Round(255.0 * System.Math.Pow(v / 255.0, gamma)) : (byte)v;
    int cleanLow = clean > 20 ? clean - 20 : 0;
    int cleanHigh = clean < 235 ? clean + 20 : 255;
    int span = cleanHigh > cleanLow ? cleanHigh - cleanLow : 1;
    int colorFloor = (clean * 55) / 100;
    // Step 1: Soft-clean at source resolution before resampling so 1px hairline strokes are never averaged away.
    byte[] gray = new byte[cw * ch];
    int stride = srcW * 4;
    for (int y = 0; y < ch; y++) {
      int s = (cy + y) * stride + cx * 4;
      int gi = y * cw;
      for (int x = 0; x < cw; x++, s += 4, gi++) {
        int b = src[s], g = src[s + 1], r = src[s + 2];
        int lum = (r * 77 + g * 150 + b * 29) >> 8;
        int mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        int mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        int v;
        if (lum >= cleanHigh || (mx - mn > 22 && lum > colorFloor)) v = 255;
        else if (lum <= cleanLow) v = lum;
        else v = lum + ((lum - cleanLow) * (255 - lum)) / span;
        gray[gi] = (byte)v;
      }
    }
    if (cw == outW && ch == outH) {
      for (int y = 0; y < outH; y++) {
        int d = ((y + pad) * pw + pad) * 4;
        int gi = y * cw;
        for (int x = 0; x < outW; x++, gi++, d += 4) {
          byte v = lut[gray[gi]];
          dst[d] = v; dst[d + 1] = v; dst[d + 2] = v; dst[d + 3] = 255;
        }
      }
      return dst;
    }
    if (outW < cw && outH < ch) {
      // Separable exact area-box downscale (matches WIC Fant) on the cleaned grayscale plane.
      double sx = (double)cw / outW;
      double sy = (double)ch / outH;
      int[] x0a = new int[outW];
      int[] x1a = new int[outW];
      int[] wLa = new int[outW];
      int[] wRa = new int[outW];
      int[] wSa = new int[outW];
      for (int x = 0; x < outW; x++) {
        double fx0 = x * sx, fx1 = (x + 1) * sx;
        int ix0 = (int)fx0;
        int ix1 = (int)System.Math.Ceiling(fx1) - 1;
        if (ix0 >= cw) ix0 = cw - 1;
        if (ix1 < ix0) ix1 = ix0;
        if (ix1 >= cw) ix1 = cw - 1;
        int wL = (int)System.Math.Round((ix0 + 1 - fx0) * 256.0);
        int wR = (int)System.Math.Round((fx1 - ix1) * 256.0);
        int mid = ix1 > ix0 + 1 ? (ix1 - ix0 - 1) * 256 : 0;
        int wS = ix0 == ix1 ? 256 : (wL + mid + wR);
        if (wS <= 0) wS = 1;
        x0a[x] = ix0; x1a[x] = ix1; wLa[x] = wL; wRa[x] = wR; wSa[x] = wS;
      }
      byte[] tmp = new byte[outW * ch];
      for (int y = 0; y < ch; y++) {
        int row = y * cw;
        int to = y * outW;
        for (int x = 0; x < outW; x++) {
          int ix0 = x0a[x], ix1 = x1a[x];
          if (ix0 == ix1) {
            tmp[to + x] = gray[row + ix0];
          } else {
            int sum = gray[row + ix0] * wLa[x] + gray[row + ix1] * wRa[x];
            for (int k = ix0 + 1; k < ix1; k++) sum += gray[row + k] << 8;
            int val = (sum + (wSa[x] >> 1)) / wSa[x];
            tmp[to + x] = (byte)(val < 0 ? 0 : (val > 255 ? 255 : val));
          }
        }
      }
      for (int y = 0; y < outH; y++) {
        double fy0 = y * sy, fy1 = (y + 1) * sy;
        int iy0 = (int)fy0;
        int iy1 = (int)System.Math.Ceiling(fy1) - 1;
        if (iy0 >= ch) iy0 = ch - 1;
        if (iy1 < iy0) iy1 = iy0;
        if (iy1 >= ch) iy1 = ch - 1;
        int wT = (int)System.Math.Round((iy0 + 1 - fy0) * 256.0);
        int wB = (int)System.Math.Round((fy1 - iy1) * 256.0);
        int mid = iy1 > iy0 + 1 ? (iy1 - iy0 - 1) * 256 : 0;
        int wS = iy0 == iy1 ? 256 : (wT + mid + wB);
        if (wS <= 0) wS = 1;
        int d = ((y + pad) * pw + pad) * 4;
        int r0 = iy0 * outW, r1 = iy1 * outW;
        for (int x = 0; x < outW; x++, d += 4) {
          int val;
          if (iy0 == iy1) {
            val = tmp[r0 + x];
          } else {
            int sum = tmp[r0 + x] * wT + tmp[r1 + x] * wB;
            for (int k = iy0 + 1; k < iy1; k++) sum += tmp[k * outW + x] << 8;
            val = (sum + (wS >> 1)) / wS;
            if (val < 0) val = 0; else if (val > 255) val = 255;
          }
          byte v = lut[val];
          dst[d] = v; dst[d + 1] = v; dst[d + 2] = v; dst[d + 3] = 255;
        }
      }
      return dst;
    }
    // Bilinear resample for upscaling or mixed scale on cleaned grayscale plane.
    int[] bx0 = new int[outW];
    int[] bx1 = new int[outW];
    int[] bwx = new int[outW];
    double bsx = (double)cw / outW;
    double bsy = (double)ch / outH;
    int maxX = cw - 1, maxY = ch - 1;
    for (int x = 0; x < outW; x++) {
      double fx = (x + 0.5) * bsx - 0.5;
      int ix = (int)fx;
      if (fx < 0) ix = 0;
      int w = (int)((fx - ix) * 256.0 + 0.5);
      if (w < 0) w = 0; else if (w > 256) w = 256;
      int ix1 = ix + 1;
      if (ix > maxX) ix = maxX;
      if (ix1 > maxX) ix1 = maxX;
      bx0[x] = ix; bx1[x] = ix1; bwx[x] = w;
    }
    for (int y = 0; y < outH; y++) {
      double fy = (y + 0.5) * bsy - 0.5;
      int iy = (int)fy;
      if (fy < 0) iy = 0;
      int wy = (int)((fy - iy) * 256.0 + 0.5);
      if (wy < 0) wy = 0; else if (wy > 256) wy = 256;
      int iwy = 256 - wy;
      int iy1 = iy + 1;
      if (iy > maxY) iy = maxY;
      if (iy1 > maxY) iy1 = maxY;
      int row0 = iy * cw, row1 = iy1 * cw;
      int d = ((y + pad) * pw + pad) * 4;
      for (int x = 0; x < outW; x++, d += 4) {
        int wx = bwx[x], iwx = 256 - wx;
        int val = (((gray[row0 + bx0[x]] * iwx + gray[row0 + bx1[x]] * wx) * iwy + (gray[row1 + bx0[x]] * iwx + gray[row1 + bx1[x]] * wx) * wy) + 32768) >> 16;
        if (val < 0) val = 0; else if (val > 255) val = 255;
        byte v = lut[val];
        dst[d] = v; dst[d + 1] = v; dst[d + 2] = v; dst[d + 3] = 255;
      }
    }
    return dst;
  }
  public static double[] Stats(byte[] src, int w, int h) {
    int total = w * h;
    if (total <= 0) return new double[] { 0.0, 0.0 };
    int step = total > 2000000 ? 2 : 1;
    int bg = 0, ink = 0, n = 0;
    for (int y = 0; y < h; y += step) {
      int row = y * w * 4;
      for (int x = 0; x < w; x += step) {
        int i = row + x * 4;
        int b = src[i], g = src[i + 1], r = src[i + 2];
        int lum = (r * 77 + g * 150 + b * 29) >> 8;
        int mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        int mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        int spread = mx - mn;
        if ((lum >= 145 && lum <= 235) || (spread > 22 && lum < 245)) bg++;
        else if (lum < 100 && spread <= 40) ink++;
        n++;
      }
    }
    return new double[] { (double)bg / n, (double)ink / n };
  }
  public static string EscapeJson(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    var sb = new System.Text.StringBuilder(s.Length + 4);
    for (int i = 0; i < s.Length; i++) {
      char c = s[i];
      if (c == '\\') sb.Append("\\\\");
      else if (c == '"') sb.Append("\\\"");
      else if (c == '\n') sb.Append("\\n");
      else if (c == '\r') sb.Append("\\r");
      else if (c == '\t') sb.Append("\\t");
      else if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
      else sb.Append(c);
    }
    return sb.ToString();
  }
}
'@
  $pixelsReady = $true
} catch {}
[Console]::Out.WriteLine('{"ok":true,"ready":true,"proto":2}')
[Console]::Out.Flush()
# A request is either a bare file path or JSON {path, scale, crop:{x,y,width,height}} with crop in source
# pixels. Word boxes always come back in source pixels.
$inv = [System.Globalization.CultureInfo]::InvariantCulture
function Write-OcrJson($result, [int]$srcW, [int]$srcH, [double]$bgShare, [double]$inkShare, [int]$appliedClean, [double]$baseX, [double]$baseY, [double]$invX, [double]$invY) {
  $sb = New-Object System.Text.StringBuilder 4096
  $null = $sb.Append('{"ok":true,"width":').Append($srcW).Append(',"height":').Append($srcH)
  $null = $sb.Append(',"bgShare":').Append([math]::Round($bgShare, 4).ToString($inv))
  $null = $sb.Append(',"inkShare":').Append([math]::Round($inkShare, 4).ToString($inv))
  $null = $sb.Append(',"cleaned":').Append($appliedClean)
  $null = $sb.Append(',"lines":[')
  $li = 0
  foreach ($line in $result.Lines) {
    if ($li -gt 0) { $null = $sb.Append(',') }
    $null = $sb.Append('{"text":"').Append([DocuEditOcrPixels]::EscapeJson([string]$line.Text)).Append('","words":[')
    $wi = 0
    foreach ($word in $line.Words) {
      if ($wi -gt 0) { $null = $sb.Append(',') }
      $b = $word.BoundingRect
      $wx = $baseX + [double]$b.X * $invX
      $wy = $baseY + [double]$b.Y * $invY
      $ww = [double]$b.Width * $invX
      $wh = [double]$b.Height * $invY
      $null = $sb.Append('{"text":"').Append([DocuEditOcrPixels]::EscapeJson([string]$word.Text))
      $null = $sb.Append('","x":').Append([math]::Round($wx, 2).ToString($inv))
      $null = $sb.Append(',"y":').Append([math]::Round($wy, 2).ToString($inv))
      $null = $sb.Append(',"width":').Append([math]::Round($ww, 2).ToString($inv))
      $null = $sb.Append(',"height":').Append([math]::Round($wh, 2).ToString($inv))
      $null = $sb.Append(',"line":').Append($li).Append('}')
      $wi++
    }
    $null = $sb.Append(']}')
    $li++
  }
  $null = $sb.Append(']}')
  [Console]::Out.WriteLine($sb.ToString())
  [Console]::Out.Flush()
}

# Cache file bytes + decoder in RAM; decode full BGRA pixels lazily only when crop retries are needed.
$cachedKey = ''
$cachedMs = $null
$cachedRas = $null
$cachedDecoder = $null
$cachedPixels = $null
$cachedW = 0
$cachedH = 0
while ($true) {
  $request = [Console]::In.ReadLine()
  if ($null -eq $request) { break }
  $request = $request.Trim()
  if ($request -eq '') { continue }
  if ($request -eq 'EXIT') { break }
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
    $pad = 0
    $gamma = 0.0
    $clean = 0
    $autoClean = $false
    $appliedClean = 0
    $bgShare = 0.0
    $inkShare = 0.0
    if ($job -and $job.pad) { $pad = [math]::Max(0, [int]$job.pad) }
    if ($job -and $job.gamma) { $gamma = [double]$job.gamma }
    if ($job -and $null -ne $job.clean) {
      $reqClean = [int]$job.clean
      if ($reqClean -lt 0) { $autoClean = $true }
      else { $clean = [math]::Max(0, [math]::Min(240, $reqClean)) }
    }

    $fi = New-Object System.IO.FileInfo $path
    $key = "$path|$($fi.Length)|$($fi.LastWriteTimeUtc.Ticks)"
    if ($key -ne $cachedKey -or $null -eq $cachedDecoder) {
      if ($cachedRas) { $cachedRas.Dispose(); $cachedRas = $null }
      if ($cachedMs) { $cachedMs.Dispose(); $cachedMs = $null }
      $cachedDecoder = $null
      $cachedPixels = $null
      $cachedKey = ''
      $fileBytes = [System.IO.File]::ReadAllBytes($path)
      $cachedMs = New-Object System.IO.MemoryStream (,$fileBytes)
      $cachedRas = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($cachedMs)
      $cachedDecoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($cachedRas)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $cachedW = [int]$cachedDecoder.PixelWidth
      $cachedH = [int]$cachedDecoder.PixelHeight
      $cachedKey = $key
    }
    $srcW = $cachedW
    $srcH = $cachedH

    if ($crop -and $pixelsReady) {
      if ($null -eq $cachedPixels) {
        $rawBmp = $null
        try {
          $rawBmp = Await ($cachedDecoder.GetSoftwareBitmapAsync(
            [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
            [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
            (New-Object Windows.Graphics.Imaging.BitmapTransform),
            [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
            [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
          )) ([Windows.Graphics.Imaging.SoftwareBitmap])
          $rawBuf = New-Object Windows.Storage.Streams.Buffer ([uint32]($srcW * $srcH * 4))
          $rawBmp.CopyToBuffer($rawBuf)
          $cachedPixels = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::ToArray($rawBuf)
        } finally {
          if ($rawBmp) { $rawBmp.Dispose() }
        }
      }
      $cx = [math]::Max(0, [math]::Min($srcW - 1, [int][math]::Floor([double]$crop.x)))
      $cy = [math]::Max(0, [math]::Min($srcH - 1, [int][math]::Floor([double]$crop.y)))
      $cw = [math]::Max(1, [math]::Min($srcW - $cx, [int][math]::Ceiling([double]$crop.width)))
      $ch = [math]::Max(1, [math]::Min($srcH - $cy, [int][math]::Ceiling([double]$crop.height)))
      $outW = [math]::Max(1, [int][math]::Round($cw * $scale))
      $outH = [math]::Max(1, [int][math]::Round($ch * $scaleY))
      $padW = $outW + 2 * $pad
      $padH = $outH + 2 * $pad
      if ($padW -gt $maxDim -or $padH -gt $maxDim) { throw 'image-too-large' }
      # Keep this file ASCII: Windows PowerShell reads a BOM-less script in the ANSI code page.
      if ($clean -gt 0) {
        $dstBytes = [DocuEditOcrPixels]::CleanTransform($cachedPixels, $srcW, $srcH, $cx, $cy, $cw, $ch, $outW, $outH, $pad, $gamma, $clean)
      } else {
        $dstBytes = [DocuEditOcrPixels]::Transform($cachedPixels, $srcW, $srcH, $cx, $cy, $cw, $ch, $outW, $outH, $pad, $gamma, 0)
      }
      $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
        [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($dstBytes),
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, $padW, $padH,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)
      $invX = [double]$cw / [double]$outW
      $invY = [double]$ch / [double]$outH
      $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      Write-OcrJson $result $srcW $srcH 0 0 $clean ($cx - $pad * $invX) ($cy - $pad * $invY) $invX $invY
      continue
    }

    # Full-page pass (or fallback without C#): native Fant downscale via cached BitmapDecoder.
    $scaledW = [math]::Max(1, [int][math]::Round($srcW * $scale))
    $scaledH = [math]::Max(1, [int][math]::Round($srcH * $scaleY))
    if ($scaledW -gt $maxDim -or $scaledH -gt $maxDim) { throw 'image-too-large' }
    $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
    $transform.ScaledWidth = [uint32]$scaledW
    $transform.ScaledHeight = [uint32]$scaledH
    $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
    $bitmap = Await ($cachedDecoder.GetSoftwareBitmapAsync(
      [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
      [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
      $transform,
      [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
      [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
    )) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $offX = 0
    $offY = 0
    if ($pixelsReady -and ($pad -gt 0 -or $gamma -gt 0 -or $clean -gt 0 -or $autoClean)) {
      $padW = $scaledW + 2 * $pad
      $padH = $scaledH + 2 * $pad
      $buffer = New-Object Windows.Storage.Streams.Buffer ([uint32]($scaledW * $scaledH * 4))
      $bitmap.CopyToBuffer($buffer)
      $srcBytes = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::ToArray($buffer)
      if (-not $crop -and ($clean -eq 0 -or $autoClean)) {
        $st = [DocuEditOcrPixels]::Stats($srcBytes, $scaledW, $scaledH)
        $bgShare = [double]$st[0]
        $inkShare = [double]$st[1]
        if ($autoClean -and [math]::Max($srcW, $srcH) -ge 1800 -and $bgShare -ge 0.08 -and $inkShare -ge 0.002) {
          $clean = 175
        }
      }
      $appliedClean = $clean
      if ($clean -gt 0) {
        if ($null -eq $cachedPixels) {
          $rawBmp = $null
          try {
            $rawBmp = Await ($cachedDecoder.GetSoftwareBitmapAsync(
              [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
              [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
              (New-Object Windows.Graphics.Imaging.BitmapTransform),
              [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
              [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
            )) ([Windows.Graphics.Imaging.SoftwareBitmap])
            $rawBuf = New-Object Windows.Storage.Streams.Buffer ([uint32]($srcW * $srcH * 4))
            $rawBmp.CopyToBuffer($rawBuf)
            $cachedPixels = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::ToArray($rawBuf)
          } finally {
            if ($rawBmp) { $rawBmp.Dispose() }
          }
        }
        $dstBytes = [DocuEditOcrPixels]::CleanTransform($cachedPixels, $srcW, $srcH, 0, 0, $srcW, $srcH, $scaledW, $scaledH, $pad, $gamma, $clean)
      } else {
        $dstBytes = [DocuEditOcrPixels]::Transform($srcBytes, $scaledW, $scaledH, 0, 0, $scaledW, $scaledH, $scaledW, $scaledH, $pad, $gamma, 0)
      }
      $bitmap.Dispose()
      $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
        [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($dstBytes),
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, $padW, $padH,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)
      $offX -= $pad
      $offY -= $pad
    }
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    Write-OcrJson $result $srcW $srcH $bgShare $inkShare $appliedClean ($offX / $scale) ($offY / $scaleY) (1.0 / $scale) (1.0 / $scaleY)
  } catch {
    $msg = ($_.Exception.Message -replace '\\', '/' -replace '"', "'")
    [Console]::Out.WriteLine(('{"ok":false,"error":"' + $msg + '"}'))
    [Console]::Out.Flush()
  } finally {
    if ($bitmap) { $bitmap.Dispose() }
  }
}
if ($cachedRas) { $cachedRas.Dispose() }
if ($cachedMs) { $cachedMs.Dispose() }
