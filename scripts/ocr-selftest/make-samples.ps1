param(
  [string]$OutDir = (Join-Path $env:TEMP 'docuedit-ocr-test'),
  [string[]]$Fonts = @('Malgun Gothic', 'Batang', 'Dotum')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$cs = @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class Fx
{
    static byte[] Read(Bitmap bmp, out int stride)
    {
        Rectangle r = new Rectangle(0, 0, bmp.Width, bmp.Height);
        BitmapData d = bmp.LockBits(r, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        stride = d.Stride;
        byte[] buf = new byte[Math.Abs(d.Stride) * bmp.Height];
        Marshal.Copy(d.Scan0, buf, 0, buf.Length);
        bmp.UnlockBits(d);
        return buf;
    }

    static void Write(Bitmap bmp, byte[] buf)
    {
        Rectangle r = new Rectangle(0, 0, bmp.Width, bmp.Height);
        BitmapData d = bmp.LockBits(r, ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb);
        Marshal.Copy(buf, 0, d.Scan0, buf.Length);
        bmp.UnlockBits(d);
    }

    public static Bitmap Blur(Bitmap src, double amount)
    {
        int w = src.Width, h = src.Height, stride;
        byte[] a = Read(src, out stride);
        byte[] orig = (byte[])a.Clone();
        byte[] b = new byte[a.Length];
        for (int y = 0; y < h; y++)
        {
            int row = y * stride;
            for (int x = 0; x < w; x++)
            {
                int x0 = Math.Max(0, x - 1), x1 = Math.Min(w - 1, x + 1);
                for (int c = 0; c < 3; c++)
                {
                    int s = a[row + x0 * 3 + c] + a[row + x * 3 + c] + a[row + x1 * 3 + c];
                    b[row + x * 3 + c] = (byte)(s / 3);
                }
            }
        }
        for (int y = 0; y < h; y++)
        {
            int y0 = Math.Max(0, y - 1), y1 = Math.Min(h - 1, y + 1);
            for (int x = 0; x < w; x++)
            {
                for (int c = 0; c < 3; c++)
                {
                    int s = b[y0 * stride + x * 3 + c] + b[y * stride + x * 3 + c] + b[y1 * stride + x * 3 + c];
                    int i = y * stride + x * 3 + c;
                    double v = orig[i] * (1.0 - amount) + (s / 3.0) * amount;
                    a[i] = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(v)));
                }
            }
        }
        Bitmap dst = new Bitmap(w, h, PixelFormat.Format24bppRgb);
        Write(dst, a);
        return dst;
    }

    static double Gauss(Random r)
    {
        double u1 = 1.0 - r.NextDouble();
        double u2 = r.NextDouble();
        return Math.Sqrt(-2.0 * Math.Log(u1)) * Math.Cos(2.0 * Math.PI * u2);
    }

    public static void NoiseAndLight(Bitmap bmp, double sigma, double chroma, double lightDrop, int seed)
    {
        int w = bmp.Width, h = bmp.Height, stride;
        byte[] a = Read(bmp, out stride);
        Random rnd = new Random(seed);
        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                double fx = (double)x / w, fy = (double)y / h;
                double light = 1.0 - lightDrop * (0.6 * fx + 0.4 * fy);
                double n = Gauss(rnd) * sigma;
                for (int c = 0; c < 3; c++)
                {
                    int i = y * stride + x * 3 + c;
                    double v = a[i] * light + n + Gauss(rnd) * chroma;
                    a[i] = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(v)));
                }
            }
        }
        Write(bmp, a);
    }

    public static Bitmap Rotate(Bitmap src, float deg, Color bg)
    {
        Bitmap dst = new Bitmap(src.Width, src.Height, PixelFormat.Format24bppRgb);
        using (Graphics g = Graphics.FromImage(dst))
        {
            g.Clear(bg);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.TranslateTransform(src.Width / 2f, src.Height / 2f);
            g.RotateTransform(deg);
            g.TranslateTransform(-src.Width / 2f, -src.Height / 2f);
            g.DrawImage(src, 0, 0, src.Width, src.Height);
        }
        return dst;
    }

    public static Bitmap Resize(Bitmap src, int w, int h)
    {
        Bitmap dst = new Bitmap(w, h, PixelFormat.Format24bppRgb);
        using (Graphics g = Graphics.FromImage(dst))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBilinear;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(src, 0, 0, w, h);
        }
        return dst;
    }

    public static void SaveJpeg(Bitmap bmp, string path, long quality)
    {
        ImageCodecInfo codec = null;
        foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders())
        {
            if (c.MimeType == "image/jpeg") codec = c;
        }
        EncoderParameters ep = new EncoderParameters(1);
        ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
        bmp.Save(path, codec, ep);
    }
}
'@

if (-not ('Fx' -as [type])) {
  Add-Type -TypeDefinition $cs -ReferencedAssemblies System.Drawing
}

New-Item -ItemType Directory -Force $OutDir | Out-Null
$layoutPath = Join-Path $PSScriptRoot 'layout.json'
$layout = [IO.File]::ReadAllText($layoutPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
$utf8 = New-Object Text.UTF8Encoding($false)

function Render-Page([double]$dpi, [string]$fontName) {
  $s = $dpi / 72.0
  $w = [int][math]::Round($layout.pageW * $s)
  $h = [int][math]::Round($layout.pageH * $s)
  $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::White)
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $sf = [System.Drawing.StringFormat]::GenericTypographic
  $sf.FormatFlags = $sf.FormatFlags -bor [System.Drawing.StringFormatFlags]::MeasureTrailingSpaces

  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
  $penW = [single][math]::Max(1, [math]::Round(0.5 * $s))
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, $penW)
  foreach ($cx in $layout.table.cols) {
    $g.DrawLine($pen, [single]($cx * $s), [single]($layout.table.rows[0] * $s), [single]($cx * $s), [single]($layout.table.rows[-1] * $s))
  }
  foreach ($ry in $layout.table.rows) {
    $g.DrawLine($pen, [single]($layout.table.cols[0] * $s), [single]($ry * $s), [single]($layout.table.cols[-1] * $s), [single]($ry * $s))
  }
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

  $gt = New-Object System.Collections.ArrayList
  foreach ($line in $layout.lines) {
    $style = [System.Drawing.FontStyle]::Regular
    if ($line.bold) { $style = [System.Drawing.FontStyle]::Bold }
    $font = New-Object System.Drawing.Font($fontName, [single]($line.pt * $s), $style, [System.Drawing.GraphicsUnit]::Pixel)
    $texts = @()
    $wordBoxes = New-Object System.Collections.ArrayList
    $left = [double]::MaxValue
    $right = 0.0
    $top = 0.0
    $bottom = 0.0
    foreach ($cell in $line.cells) {
      $size = $g.MeasureString($cell.text, $font, [System.Drawing.PointF]::Empty, $sf)
      if ($line.center) { $x = ($w - $size.Width) / 2.0 } else { $x = $cell.x * $s }
      $y = $line.y * $s
      $g.DrawString($cell.text, $font, [System.Drawing.Brushes]::Black, [single]$x, [single]$y, $sf)
      $texts += $cell.text
      $pos = 0
      foreach ($part in ($cell.text -split ' ')) {
        if ($part.Length -gt 0) {
          $pre = 0
          if ($pos -gt 0) { $pre = $g.MeasureString($cell.text.Substring(0, $pos), $font, [System.Drawing.PointF]::Empty, $sf).Width }
          $upto = $g.MeasureString($cell.text.Substring(0, $pos + $part.Length), $font, [System.Drawing.PointF]::Empty, $sf).Width
          [void]$wordBoxes.Add([ordered]@{ text = $part; x0 = $x + $pre; x1 = $x + $upto })
        }
        $pos += $part.Length + 1
      }
      if ($x -lt $left) { $left = $x }
      if (($x + $size.Width) -gt $right) { $right = $x + $size.Width }
      $top = $y
      $bottom = $y + $size.Height
    }
    [void]$gt.Add([ordered]@{
      id = $line.id; kind = $line.kind; text = ($texts -join ' ')
      left = $left; right = $right; top = $top; bottom = $bottom; em = ($line.pt * $s); words = $wordBoxes
    })
    $font.Dispose()
  }
  $g.Dispose()
  return @{ bmp = $bmp; gt = $gt; width = $w; height = $h }
}

function Transform-Gt($gt, [int]$w, [int]$h, [double]$deg, [double]$sx, [double]$sy) {
  $rad = $deg * [math]::PI / 180.0
  $cos = [math]::Cos($rad); $sin = [math]::Sin($rad)
  $cx0 = $w / 2.0; $cy0 = $h / 2.0
  $out = New-Object System.Collections.ArrayList
  foreach ($l in $gt) {
    $pts = @(
      @($l.left, (($l.top + $l.bottom) / 2.0)),
      @((($l.left + $l.right) / 2.0), (($l.top + $l.bottom) / 2.0)),
      @($l.right, (($l.top + $l.bottom) / 2.0))
    )
    $tp = @()
    foreach ($p in $pts) {
      $dx = $p[0] - $cx0; $dy = $p[1] - $cy0
      $nx = $cx0 + $dx * $cos - $dy * $sin
      $ny = $cy0 + $dx * $sin + $dy * $cos
      $tp += ,@(([math]::Round($nx * $sx, 1)), ([math]::Round($ny * $sy, 1)))
    }
    $midY = ($l.top + $l.bottom) / 2.0
    $tw = New-Object System.Collections.ArrayList
    foreach ($wb in $l.words) {
      $ax = $wb.x0 - $cx0
      $ay = $midY - $cy0
      $bx = $wb.x1 - $cx0
      $nx0 = $cx0 + $ax * $cos - $ay * $sin
      $nx1 = $cx0 + $bx * $cos - $ay * $sin
      [void]$tw.Add([ordered]@{ text = $wb.text; x0 = [math]::Round($nx0 * $sx, 1); x1 = [math]::Round($nx1 * $sx, 1) })
    }
    [void]$out.Add([ordered]@{
      id = $l.id; kind = $l.kind; text = $l.text
      leftMid = $tp[0]; center = $tp[1]; rightMid = $tp[2]
      height = [math]::Round(($l.bottom - $l.top) * $sy, 1)
      em = [math]::Round($l.em * $sx, 1)
      words = $tw
    })
  }
  return $out
}

function Save-Gt([string]$name, [string]$imageFile, [int]$w, [int]$h, $lines) {
  $obj = [ordered]@{ image = $imageFile; width = $w; height = $h; lines = $lines }
  $json = $obj | ConvertTo-Json -Depth 6
  [IO.File]::WriteAllText((Join-Path $OutDir "$name.gt.json"), $json, $utf8)
}

$paper = [System.Drawing.Color]::FromArgb(246, 246, 243)
$index = New-Object System.Collections.ArrayList

foreach ($font in $Fonts) {
  $base = ($font -replace '\s', '').ToLower()
  if ($base -eq 'malgungothic') { $base = 'malgun' }

  $clean = Render-Page 150 $font
  $cleanFile = "$base-clean.png"
  $clean.bmp.Save((Join-Path $OutDir $cleanFile), [System.Drawing.Imaging.ImageFormat]::Png)
  Save-Gt "$base-clean" $cleanFile $clean.width $clean.height (Transform-Gt $clean.gt $clean.width $clean.height 0 1 1)
  [void]$index.Add("$base-clean")
  $clean.bmp.Dispose()

  $hi = Render-Page 200 $font
  $rot = [Fx]::Rotate($hi.bmp, [single]0.6, $paper)
  $blur = [Fx]::Blur($rot, 0.7)
  [Fx]::NoiseAndLight($blur, 7.0, 2.0, 0.10, 11)
  $scanFile = "$base-scan.jpg"
  [Fx]::SaveJpeg($blur, (Join-Path $OutDir $scanFile), 70)
  Save-Gt "$base-scan" $scanFile $hi.width $hi.height (Transform-Gt $hi.gt $hi.width $hi.height 0.6 1 1)
  [void]$index.Add("$base-scan")

  $scanLoaded = [System.Drawing.Bitmap]::FromFile((Join-Path $OutDir $scanFile))
  $pw = 1190
  $ph = [int][math]::Round($scanLoaded.Height * $pw / $scanLoaded.Width)
  $small144 = [Fx]::Resize($scanLoaded, $pw, $ph)
  $pdfFile = "$base-pdf144.png"
  $small144.Save((Join-Path $OutDir $pdfFile), [System.Drawing.Imaging.ImageFormat]::Png)
  Save-Gt "$base-pdf144" $pdfFile $pw $ph (Transform-Gt $hi.gt $hi.width $hi.height 0.6 ($pw / $hi.width) ($ph / $hi.height))
  [void]$index.Add("$base-pdf144")
  $scanLoaded.Dispose(); $small144.Dispose(); $blur.Dispose(); $rot.Dispose(); $hi.bmp.Dispose()

  $lo = Render-Page 96 $font
  $lrot = [Fx]::Rotate($lo.bmp, [single]-0.35, $paper)
  $lblur = [Fx]::Blur($lrot, 0.45)
  [Fx]::NoiseAndLight($lblur, 5.0, 1.5, 0.06, 23)
  $smallFile = "$base-small.jpg"
  [Fx]::SaveJpeg($lblur, (Join-Path $OutDir $smallFile), 55)
  Save-Gt "$base-small" $smallFile $lo.width $lo.height (Transform-Gt $lo.gt $lo.width $lo.height -0.35 1 1)
  [void]$index.Add("$base-small")
  $lblur.Dispose(); $lrot.Dispose(); $lo.bmp.Dispose()

  $px = [single]($layout.crop.pt * 96.0 / 72.0)
  $cfont = New-Object System.Drawing.Font($font, $px, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $tmp = New-Object System.Drawing.Bitmap(8, 8)
  $tg = [System.Drawing.Graphics]::FromImage($tmp)
  $tsf = [System.Drawing.StringFormat]::GenericTypographic
  $tsf.FormatFlags = $tsf.FormatFlags -bor [System.Drawing.StringFormatFlags]::MeasureTrailingSpaces
  $maxW = 0.0
  foreach ($t in $layout.crop.lines) {
    $m = $tg.MeasureString($t, $cfont, [System.Drawing.PointF]::Empty, $tsf)
    if ($m.Width -gt $maxW) { $maxW = $m.Width }
  }
  $tg.Dispose(); $tmp.Dispose()
  $margin = 20
  $lineH = [int][math]::Ceiling($px * 1.9)
  $cw = [int][math]::Ceiling($maxW) + $margin * 2
  $ch = $lineH * $layout.crop.lines.Count + $margin * 2
  $cbmp = New-Object System.Drawing.Bitmap($cw, $ch, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $cg = [System.Drawing.Graphics]::FromImage($cbmp)
  $cg.Clear([System.Drawing.Color]::White)
  $cg.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $cgt = New-Object System.Collections.ArrayList
  $i = 0
  foreach ($t in $layout.crop.lines) {
    $y = $margin + $i * $lineH
    $m = $cg.MeasureString($t, $cfont, [System.Drawing.PointF]::Empty, $tsf)
    $cg.DrawString($t, $cfont, [System.Drawing.Brushes]::Black, [single]$margin, [single]$y, $tsf)
    $midY = [math]::Round($y + $m.Height / 2.0, 1)
    $cwords = New-Object System.Collections.ArrayList
    $pos = 0
    foreach ($part in ($t -split ' ')) {
      if ($part.Length -gt 0) {
        $pre = 0
        if ($pos -gt 0) { $pre = $cg.MeasureString($t.Substring(0, $pos), $cfont, [System.Drawing.PointF]::Empty, $tsf).Width }
        $upto = $cg.MeasureString($t.Substring(0, $pos + $part.Length), $cfont, [System.Drawing.PointF]::Empty, $tsf).Width
        [void]$cwords.Add([ordered]@{ text = $part; x0 = [math]::Round($margin + $pre, 1); x1 = [math]::Round($margin + $upto, 1) })
      }
      $pos += $part.Length + 1
    }
    [void]$cgt.Add([ordered]@{
      id = "crop$i"; kind = 'address'; text = $t
      leftMid = @([double]$margin, $midY)
      center = @([math]::Round($margin + $m.Width / 2.0, 1), $midY)
      rightMid = @([math]::Round($margin + $m.Width, 1), $midY)
      height = [math]::Round($m.Height, 1)
      em = [double]$px
      words = $cwords
    })
    $i += 1
  }
  $cg.Dispose(); $cfont.Dispose()
  $cropFile = "$base-crop96.png"
  $cbmp.Save((Join-Path $OutDir $cropFile), [System.Drawing.Imaging.ImageFormat]::Png)
  Save-Gt "$base-crop96" $cropFile $cw $ch $cgt
  [void]$index.Add("$base-crop96")
  $cbmp.Dispose()
}

[IO.File]::WriteAllText((Join-Path $OutDir 'index.json'), ($index | ConvertTo-Json), $utf8)
Get-ChildItem $OutDir -File | Where-Object { $_.Extension -ne '.json' } | Select-Object Name, @{ n = 'KB'; e = { [math]::Round($_.Length / 1KB) } } | Format-Table -AutoSize

