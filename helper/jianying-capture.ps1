param(
  [string]$OutputDir = "",
  [int]$StartEp = 1,
  [int]$EndEp = 20,
  [int]$WaitBeforeMs = 1500,
  [int]$SettleMs = 700,
  [string]$Format = "jpg",
  [switch]$DryCheck
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$winApiSource = @"
using System;
using System.Runtime.InteropServices;
public static class JyWinApi {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);

  public const int SW_RESTORE = 9;
  public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
  public const uint MOUSEEVENTF_WHEEL    = 0x0800;
  public const uint MOUSEEVENTF_HWHEEL   = 0x1000;
}
"@
Add-Type -TypeDefinition $winApiSource -ErrorAction SilentlyContinue | Out-Null
[JyWinApi]::SetProcessDPIAware() | Out-Null

# Locate Jianying Pro main window
$jyProc = Get-Process -Name "JianyingPro" -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  Select-Object -First 1

if ($DryCheck) {
  $running = $null -ne $jyProc
  $title = if ($running) { [string]$jyProc.MainWindowTitle } else { "" }
  $ocrOk = $false
  try {
    [void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag }
    $ocrOk = ($langs -contains "zh-Hans-CN") -or ($langs.Count -gt 0)
  } catch {
    $ocrOk = $false
  }
  $obj = @{ running = $running; title = $title; ocrReady = $ocrOk }
  Write-Output ("JSON:" + ($obj | ConvertTo-Json -Compress))
  exit 0
}

if (-not $jyProc) {
  Write-Output "ERR:未检测到运行中的「剪映专业版」，请先打开剪映并进入该剧草稿编辑页"
  exit 1
}

if ([string]::IsNullOrWhiteSpace($OutputDir)) {
  Write-Output "ERR:未指定剪映截图输出目录"
  exit 1
}

if ($StartEp -lt 1) { $StartEp = 1 }
if ($EndEp -lt $StartEp) { $EndEp = $StartEp }

if (-not (Test-Path -LiteralPath $OutputDir)) {
  New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}

# Load WinRT OCR types & generic AsTask helper (explicitly preload ALL types for PowerShell 5.1)
[void][Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRtOp {
  param($Op, [Type]$ResultType)
  $t = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($Op))
  $t.Wait(-1) | Out-Null
  return $t.Result
}

$ocrEngine = $null
$zhLang = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages |
  Where-Object { $_.LanguageTag -like "zh*" } |
  Select-Object -First 1
if ($zhLang) {
  $ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($zhLang)
}
if (-not $ocrEngine) {
  try {
    $ocrLang = [Windows.Globalization.Language]::new("zh-Hans-CN")
    $ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($ocrLang)
  } catch {}
}
if (-not $ocrEngine) {
  $ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}
if (-not $ocrEngine) {
  Write-Output "ERR:Windows 内置中文 OCR 引擎不可用，请在 Windows 设置中安装「中文(简体)光学字符识别」"
  exit 1
}

$hwnd = $jyProc.MainWindowHandle
if ([JyWinApi]::IsIconic($hwnd)) {
  [JyWinApi]::ShowWindow($hwnd, [JyWinApi]::SW_RESTORE) | Out-Null
  Start-Sleep -Milliseconds 350
}
[JyWinApi]::SetForegroundWindow($hwnd) | Out-Null
if ($WaitBeforeMs -gt 0) {
  Start-Sleep -Milliseconds $WaitBeforeMs
}

function Get-ClampedWindowRect {
  $r = New-Object JyWinApi+RECT
  [JyWinApi]::GetWindowRect($hwnd, [ref]$r) | Out-Null
  $scr = [System.Windows.Forms.Screen]::FromHandle($hwnd).Bounds
  $l = [Math]::Max($r.Left, $scr.Left)
  $t = [Math]::Max($r.Top, $scr.Top)
  $ri = [Math]::Min($r.Right, $scr.Right)
  $b = [Math]::Min($r.Bottom, $scr.Bottom)
  return @{
    X = $l; Y = $t; W = [Math]::Max(1, $ri - $l); H = [Math]::Max(1, $b - $t);
    RawX = $r.Left; RawY = $r.Top; RawW = [Math]::Max(1, $r.Right - $r.Left); RawH = [Math]::Max(1, $r.Bottom - $r.Top);
    Scr = $scr
  }
}

function Click-Screen {
  param([int]$X, [int]$Y)
  [JyWinApi]::SetCursorPos($X, $Y) | Out-Null
  Start-Sleep -Milliseconds 60
  [JyWinApi]::mouse_event([JyWinApi]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 45
  [JyWinApi]::mouse_event([JyWinApi]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
}

function Save-JianyingShot {
  param([int]$EpNum, $WinRect)
  $pad = "{0:D2}" -f $EpNum
  $ext = if ($Format -eq "png") { "png" } else { "jpg" }
  $fileName = "第${pad}集.${ext}"
  $fullPath = Join-Path $OutputDir $fileName

  $bmp = New-Object System.Drawing.Bitmap($WinRect.W, $WinRect.H)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($WinRect.X, $WinRect.Y, 0, 0, (New-Object System.Drawing.Size($WinRect.W, $WinRect.H)))
    if ($ext -eq "png") {
      $bmp.Save($fullPath, [System.Drawing.Imaging.ImageFormat]::Png)
    } else {
      $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
      $eparams = New-Object System.Drawing.Imaging.EncoderParameters(1)
      $eparams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 92L)
      $bmp.Save($fullPath, $codec, $eparams)
    }
  } finally {
    $g.Dispose()
    $bmp.Dispose()
  }
  Write-Output "PROGRESS:${EpNum}:${fileName}"
}

function Invoke-OcrRegion {
  param([int]$X, [int]$Y, [int]$W, [int]$H, [double]$Scale = 2.0)
  if ($W -lt 20 -or $H -lt 20) { return @() }
  $rawBmp = New-Object System.Drawing.Bitmap($W, $H)
  $gRaw = [System.Drawing.Graphics]::FromImage($rawBmp)
  $scaledW = [int]([Math]::Round($W * $Scale))
  $scaledH = [int]([Math]::Round($H * $Scale))
  $scaledBmp = New-Object System.Drawing.Bitmap($scaledW, $scaledH)
  $gScaled = [System.Drawing.Graphics]::FromImage($scaledBmp)
  $ms = New-Object System.IO.MemoryStream
  try {
    $gRaw.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size($W, $H)))
    $gScaled.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $gScaled.DrawImage($rawBmp, 0, 0, $scaledW, $scaledH)
    $scaledBmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngBytes = $ms.ToArray()
  } finally {
    $gScaled.Dispose()
    $gRaw.Dispose()
    $scaledBmp.Dispose()
    $rawBmp.Dispose()
    $ms.Dispose()
  }

  $winStream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $writer = New-Object Windows.Storage.Streams.DataWriter($winStream)
  $writer.WriteBytes($pngBytes)
  [void](Await-WinRtOp ($writer.StoreAsync()) ([uint32]))
  $writer.DetachStream() | Out-Null
  $writer.Dispose()
  $winStream.Seek(0)

  $decoder = Await-WinRtOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($winStream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $softBmp = Await-WinRtOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $ocrRes = Await-WinRtOp ($ocrEngine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])
  $winStream.Dispose()

  $hits = @()
  foreach ($line in $ocrRes.Lines) {
    $words = @($line.Words)
    if ($words.Count -eq 0) { continue }
    $sb = New-Object System.Text.StringBuilder
    $charOwner = New-Object System.Collections.Generic.List[int]
    for ($wi = 0; $wi -lt $words.Count; $wi++) {
      $wt = [string]$words[$wi].Text
      for ($ci = 0; $ci -lt $wt.Length; $ci++) {
        [void]$sb.Append($wt[$ci])
        $charOwner.Add($wi)
      }
    }
    $joined = $sb.ToString()
    $matches = [regex]::Matches($joined, "第\s*(\d{1,3})\s*集")
    foreach ($m in $matches) {
      $epNum = [int]$m.Groups[1].Value
      $startIdx = $m.Index
      $endIdx = [Math]::Min($joined.Length - 1, $m.Index + $m.Length - 1)
      $wStart = $charOwner[$startIdx]
      $wEnd = $charOwner[$endIdx]
      $minL = [double]::MaxValue; $minT = [double]::MaxValue; $maxR = 0.0; $maxB = 0.0
      for ($k = $wStart; $k -le $wEnd; $k++) {
        $br = $words[$k].BoundingRect
        if ($br.X -lt $minL) { $minL = $br.X }
        if ($br.Y -lt $minT) { $minT = $br.Y }
        if (($br.X + $br.Width) -gt $maxR) { $maxR = $br.X + $br.Width }
        if (($br.Y + $br.Height) -gt $maxB) { $maxB = $br.Y + $br.Height }
      }
      $cx = $X + [int]([Math]::Round((($minL + $maxR) / 2.0) / $Scale))
      $cy = $Y + [int]([Math]::Round((($minT + $maxB) / 2.0) / $Scale))
      $lx = $X + [int]([Math]::Round($minL / $Scale))
      $hits += [PSCustomObject]@{ Ep = $epNum; CX = $cx; CY = $cy; LX = $lx; Text = $m.Value }
    }
  }
  return $hits
}

$captured = New-Object System.Collections.Generic.HashSet[int]
$targetEps = New-Object System.Collections.Generic.List[int]
for ($e = $StartEp; $e -le $EndEp; $e++) { $targetEps.Add($e) }

$win = Get-ClampedWindowRect
$bandX = [int]($win.X + $win.W * 0.28)
$bandY = [int]($win.Y + $win.H * 0.48)
$bandW = [int]($win.W * 0.715)
$bandH = [int]($win.H * 0.13)

$tabY = [int]($win.Y + $win.H * 0.545)
$leftmostTabX = [int]($win.X + $win.W * 0.31)

function Capture-VisibleTabs {
  param($Hits)
  $didAny = $false
  $ordered = $Hits | Sort-Object Ep
  foreach ($h in $ordered) {
    if ($h.Ep -lt $StartEp -or $h.Ep -gt $EndEp) { continue }
    if ($captured.Contains($h.Ep)) { continue }
    Click-Screen -X $h.CX -Y $h.CY
    # Move cursor away to avoid hover tooltip covering neighbor tabs
    [JyWinApi]::SetCursorPos($win.X + 40, $win.Y + 40) | Out-Null
    Start-Sleep -Milliseconds $SettleMs
    $curWin = Get-ClampedWindowRect
    Save-JianyingShot -EpNum $h.Ep -WinRect $curWin
    [void]$captured.Add($h.Ep)
    $didAny = $true
  }
  return $didAny
}

# Pass 1: Current visible timeline tabs
$hits = @(Invoke-OcrRegion -X $bandX -Y $bandY -W $bandW -H $bandH -Scale 2.0)
if ($hits.Count -gt 0) {
  $sortedY = ($hits | ForEach-Object { $_.CY } | Sort-Object)
  $tabY = $sortedY[[int]($sortedY.Count / 2)]
  $leftmostTabX = ($hits | ForEach-Object { $_.LX } | Measure-Object -Minimum).Minimum
}
[void](Capture-VisibleTabs -Hits $hits)

# Pass 2: Sweep tab bar horizontally (scroll left first, then sweep right)
if ($captured.Count -lt $targetEps.Count) {
  $sweepX = [int]($win.X + $win.W * 0.65)
  [JyWinApi]::SetCursorPos($sweepX, $tabY) | Out-Null
  Start-Sleep -Milliseconds 120
  for ($r = 0; $r -lt 6; $r++) {
    [JyWinApi]::mouse_event([JyWinApi]::MOUSEEVENTF_WHEEL, 0, 0, 360, [UIntPtr]::Zero)
    [JyWinApi]::mouse_event([JyWinApi]::MOUSEEVENTF_HWHEEL, 0, 0, -360, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 100
  }
  Start-Sleep -Milliseconds 250

  for ($step = 0; $step -lt 16 -and $captured.Count -lt $targetEps.Count; $step++) {
    $hits = @(Invoke-OcrRegion -X $bandX -Y $bandY -W $bandW -H $bandH -Scale 2.0)
    $gotNew = Capture-VisibleTabs -Hits $hits
    if ($captured.Count -ge $targetEps.Count) { break }
    [JyWinApi]::SetCursorPos($sweepX, $tabY) | Out-Null
    Start-Sleep -Milliseconds 80
    [JyWinApi]::mouse_event([JyWinApi]::MOUSEEVENTF_WHEEL, 0, 0, -240, [UIntPtr]::Zero)
    [JyWinApi]::mouse_event([JyWinApi]::MOUSEEVENTF_HWHEEL, 0, 0, 240, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 260
    if (-not $gotNew -and $step -ge 10) { break }
  }
}

# Pass 3: Timeline dropdown fallback (▼ icon next to tab strip)
if ($captured.Count -lt $targetEps.Count) {
  $dropBtnX = [int]([Math]::Max($win.X + $win.W * 0.295, $leftmostTabX - 30))
  $dropBtnY = $tabY
  for ($attempt = 0; $attempt -lt 8 -and $captured.Count -lt $targetEps.Count; $attempt++) {
    Click-Screen -X $dropBtnX -Y $dropBtnY
    Start-Sleep -Milliseconds 350
    $scr = $win.Scr
    $dx = [Math]::Max($scr.Left, $dropBtnX - 20)
    $dy = [Math]::Max($scr.Top, $dropBtnY - 420)
    $dw = [Math]::Min(320, $scr.Right - $dx)
    $dh = [Math]::Min(780, $scr.Bottom - $dy)
    $dhits = @(Invoke-OcrRegion -X $dx -Y $dy -W $dw -H $dh -Scale 2.0)
    $picked = $null
    foreach ($h in ($dhits | Sort-Object Ep)) {
      if ($h.Ep -ge $StartEp -and $h.Ep -le $EndEp -and -not $captured.Contains($h.Ep)) {
        $picked = $h
        break
      }
    }
    if (-not $picked) {
      # Scroll dropdown list down slightly and retry next iteration
      [JyWinApi]::SetCursorPos($dx + 120, $dy + [int]($dh / 2)) | Out-Null
      [JyWinApi]::mouse_event([JyWinApi]::MOUSEEVENTF_WHEEL, 0, 0, -240, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 250
      $dhits2 = @(Invoke-OcrRegion -X $dx -Y $dy -W $dw -H $dh -Scale 2.0)
      foreach ($h in ($dhits2 | Sort-Object Ep)) {
        if ($h.Ep -ge $StartEp -and $h.Ep -le $EndEp -and -not $captured.Contains($h.Ep)) {
          $picked = $h
          break
        }
      }
      if (-not $picked) { break }
    }
    Click-Screen -X $picked.CX -Y $picked.CY
    [JyWinApi]::SetCursorPos($win.X + 40, $win.Y + 40) | Out-Null
    Start-Sleep -Milliseconds $SettleMs
    $curWin = Get-ClampedWindowRect
    Save-JianyingShot -EpNum $picked.Ep -WinRect $curWin
    [void]$captured.Add($picked.Ep)
  }
}

$capArr = @($captured | Sort-Object)
$missArr = @($targetEps | Where-Object { -not $captured.Contains($_) })
$summary = @{
  captured = $capArr
  missing = $missArr
  outputDir = $OutputDir
}
Write-Output ("SUMMARY:" + ($summary | ConvertTo-Json -Compress))
exit 0
