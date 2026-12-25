param(
  [string]$OutputDir = "",
  [string]$WatchDir = "",
  [string]$CoverDir = "",
  [int]$StartEp = 1,
  [int]$EndEp = 20,
  [bool]$SetCover = $true,
  [bool]$MuteSubtitles = $true,
  [bool]$DoExport = $true,
  [bool]$SkipExisting = $true,
  [bool]$StripIcons = $true,
  [bool]$UseCtrlM = $false,
  [string]$CalibPath = "",
  [int]$SettleMs = 750,
  [switch]$Calibrate
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$csharpCode = @'
using System;
using System.Runtime.InteropServices;

public static class JyExportWinApi {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

  public const int SW_RESTORE = 9;
  public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
  public const uint MOUSEEVENTF_WHEEL    = 0x0800;
  public const uint MOUSEEVENTF_HWHEEL   = 0x1000;
  public const uint KEYEVENTF_KEYUP      = 0x0002;

  public static int[] GetMousePos() {
    POINT p;
    GetCursorPos(out p);
    return new int[] { p.X, p.Y };
  }

  public static bool IsKeyDown(int vKey) {
    return (GetAsyncKeyState(vKey) & 0x8000) != 0;
  }

  public static void ClickAt(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(60);
    mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(50);
    mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
  }

  public static void SendKey(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(45);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  public static void SendCombo(byte[] modifiers, byte vk) {
    if (modifiers != null) {
      for (int i = 0; i < modifiers.Length; i++) {
        keybd_event(modifiers[i], 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(25);
      }
    }
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(45);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    if (modifiers != null) {
      for (int i = modifiers.Length - 1; i >= 0; i--) {
        System.Threading.Thread.Sleep(20);
        keybd_event(modifiers[i], 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
      }
    }
  }

  public static void BringToFront(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return;
    if (IsIconic(hWnd)) {
      ShowWindow(hWnd, SW_RESTORE);
      System.Threading.Thread.Sleep(250);
    }
    IntPtr fg = GetForegroundWindow();
    if (fg == hWnd) return;
    uint dummy;
    uint fgThread = GetWindowThreadProcessId(fg, out dummy);
    uint curThread = GetCurrentThreadId();
    if (fgThread != 0 && fgThread != curThread) {
      AttachThreadInput(curThread, fgThread, true);
      SetForegroundWindow(hWnd);
      AttachThreadInput(curThread, fgThread, false);
    } else {
      SetForegroundWindow(hWnd);
    }
  }
}
'@

if (-not ("JyExportWinApi" -as [type])) {
  Add-Type -TypeDefinition $csharpCode -Language CSharp
}
[JyExportWinApi]::SetProcessDPIAware() | Out-Null

function Get-JianyingProc {
  return Get-Process -Name "JianyingPro" -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 } |
    Select-Object -First 1
}

function Get-ClampedWindowRect {
  param([IntPtr]$Hwnd)
  $r = New-Object JyExportWinApi+RECT
  [JyExportWinApi]::GetWindowRect($Hwnd, [ref]$r) | Out-Null
  $scr = [System.Windows.Forms.Screen]::FromHandle($Hwnd).Bounds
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

function Save-Utf8NoBom {
  param([string]$FilePath, [string]$Text)
  $dir = Split-Path -Parent $FilePath
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($FilePath, $Text, $enc)
}

function Load-Calib {
  param([string]$Path)
  if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $null }
  try {
    return Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    return $null
  }
}

function Resolve-CalibPoint {
  param($Pt, $WinRect)
  if (-not $Pt) { return $null }
  if ($WinRect.RawW -ge 300 -and $WinRect.RawH -ge 200 -and $Pt.winW -ge 300 -and $Pt.winH -ge 200) {
    if ([Math]::Abs($WinRect.RawW - $Pt.winW) -le 24 -and [Math]::Abs($WinRect.RawH - $Pt.winH) -le 24) {
      return @([int]($WinRect.RawX + $Pt.offX), [int]($WinRect.RawY + $Pt.offY))
    }
    return @([int]($WinRect.RawX + [Math]::Round($Pt.relX * $WinRect.RawW)), [int]($WinRect.RawY + [Math]::Round($Pt.relY * $WinRect.RawH)))
  }
  return @([int]$Pt.absX, [int]$Pt.absY)
}

# ---------------- Calibration Wizard (-Calibrate) ----------------
if ($Calibrate) {
  $jyProc = Get-JianyingProc
  if (-not $jyProc) {
    Write-Output "ERR:未检测到运行中的「剪映专业版」，请先打开剪映并进入草稿编辑页后再校准"
    exit 1
  }
  if ([string]::IsNullOrWhiteSpace($CalibPath)) {
    $CalibPath = Join-Path $env:LOCALAPPDATA "DramaDeliveryHelper\jy-export-calib.json"
  }
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $tipForm = New-Object System.Windows.Forms.Form
  $tipForm.Text = "剪映导出 4 点校准（按 F8 记录，按 Esc 取消）"
  $tipForm.Size = New-Object System.Drawing.Size(540, 125)
  $tipForm.TopMost = $true
  $tipForm.StartPosition = "Manual"
  $tipForm.Location = New-Object System.Drawing.Point(30, 30)
  $tipForm.FormBorderStyle = "FixedToolWindow"
  $tipForm.BackColor = [System.Drawing.Color]::FromArgb(254, 243, 199)

  $lblTip = New-Object System.Windows.Forms.Label
  $lblTip.Location = New-Object System.Drawing.Point(14, 14)
  $lblTip.Size = New-Object System.Drawing.Size(505, 76)
  $lblTip.Font = New-Object System.Drawing.Font("Microsoft YaHei UI", 10, [System.Drawing.FontStyle]::Bold)
  $tipForm.Controls.Add($lblTip)
  $tipForm.Show()

  $steps = @(
    @{ Key = "subEye"; Text = "第 1/4 步：把鼠标移到时间线 T1 字幕轨的【👁 隐藏轨道】眼睛图标上，按键盘 F8 记录" },
    @{ Key = "exportTitleBox"; Text = "第 2/4 步：在剪映按 Ctrl+E 打开导出框，把鼠标移到【名称】输入框内，按 F8 记录" },
    @{ Key = "exportConfirmBtn"; Text = "第 3/4 步：保持导出框打开，把鼠标移到右下角【导出】按钮上，按 F8 记录" },
    @{ Key = "exportDoneCloseBtn"; Text = "第 4/4 步：把鼠标移到导出完成弹窗的【关闭】按钮上（或先估计右上角关闭处），按 F8 完成" }
  )

  $calibData = @{}
  $hwnd = $jyProc.MainWindowHandle
  foreach ($st in $steps) {
    $lblTip.Text = $st.Text + "`n(按 Esc 取消)"
    $captured = $false
    while (-not $captured) {
      [System.Windows.Forms.Application]::DoEvents()
      if ([JyExportWinApi]::IsKeyDown(0x1B)) {
        $tipForm.Close()
        Write-Output "CANCELLED:用户取消校准"
        exit 0
      }
      if ([JyExportWinApi]::IsKeyDown(0x77)) { # F8
        $pos = [JyExportWinApi]::GetMousePos()
        $wr = Get-ClampedWindowRect -Hwnd $hwnd
        $offX = $pos[0] - $wr.RawX
        $offY = $pos[1] - $wr.RawY
        $calibData[$st.Key] = @{
          absX = $pos[0]; absY = $pos[1]
          offX = $offX; offY = $offY
          winW = $wr.RawW; winH = $wr.RawH
          relX = if ($wr.RawW -gt 0) { [Math]::Round($offX / [double]$wr.RawW, 5) } else { 0 }
          relY = if ($wr.RawH -gt 0) { [Math]::Round($offY / [double]$wr.RawH, 5) } else { 0 }
        }
        while ([JyExportWinApi]::IsKeyDown(0x77)) {
          [System.Windows.Forms.Application]::DoEvents()
          Start-Sleep -Milliseconds 30
        }
        $captured = $true
      }
      Start-Sleep -Milliseconds 40
    }
  }
  $tipForm.Close()
  Save-Utf8NoBom -FilePath $CalibPath -Text ($calibData | ConvertTo-Json -Depth 5)
  Write-Output ("CALIB_OK:" + $CalibPath)
  exit 0
}

# ---------------- Main Batch Export Mode ----------------
$jyProc = Get-JianyingProc
if (-not $jyProc) {
  Write-Output "ERR:未检测到运行中的「剪映专业版」，请先打开剪映并进入该剧草稿编辑页"
  exit 1
}

if ($DoExport -and [string]::IsNullOrWhiteSpace($OutputDir)) {
  Write-Output "ERR:未指定成片输出目录"
  exit 1
}
if ([string]::IsNullOrWhiteSpace($WatchDir)) {
  $WatchDir = $OutputDir
}
if ($OutputDir -and -not (Test-Path -LiteralPath $OutputDir)) {
  New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}
if ($WatchDir -and -not (Test-Path -LiteralPath $WatchDir)) {
  New-Item -ItemType Directory -Path $WatchDir -Force | Out-Null
}
if ($StartEp -lt 1) { $StartEp = 1 }
if ($EndEp -lt $StartEp) { $EndEp = $StartEp }

$calib = Load-Calib -Path $CalibPath

# WinRT OCR setup (explicitly preload ALL WinRT types used below for PowerShell 5.1)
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

function Test-F9Stop {
  if ([JyExportWinApi]::IsKeyDown(0x78)) { # F9
    Write-Output "CANCELLED:用户按 F9 停止"
    exit 0
  }
}

function Wait-Step {
  param([int]$Ms)
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $Ms) {
    Test-F9Stop
    Start-Sleep -Milliseconds 50
  }
}

function Invoke-OcrMatches {
  param([int]$X, [int]$Y, [int]$W, [int]$H, [string]$Pattern, [double]$Scale = 2.0)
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
    $matches = [regex]::Matches($joined, $Pattern)
    foreach ($m in $matches) {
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
      $rx = $X + [int]([Math]::Round($maxR / $Scale))
      $hits += [PSCustomObject]@{ Text = $m.Value; Group1 = $m.Groups[1].Value; CX = $cx; CY = $cy; LX = $lx; RX = $rx }
    }
  }
  return $hits
}

function Extract-EpNum {
  param([string]$Label)
  if ([string]::IsNullOrWhiteSpace($Label)) { return $null }
  $s = [System.IO.Path]::GetFileNameWithoutExtension($Label)
  $s = $s -replace '(?:^|[\s_\-\[\(【])(?:20\d{2}|\d{2})[.\-/](?:0?[1-9]|1[0-2])[.\-/](?:0?[1-9]|[12]\d|3[01])(?=$|[\s_\-\]\)】])', ' '
  $s = $s -replace '(?:^|[\s_\-\[\(【])20\d{6}(?=$|[\s_\-\]\)】])', ' '
  $s = $s.Trim()
  if ($s -match '第\s*(\d{1,3})\s*[集话回幕]') { return [int]$matches[1] }
  if ($s -match '(?<!\d)0*(\d{1,3})\s*[集话回幕]') { return [int]$matches[1] }
  if ($s -match '(?<![A-Za-z])(?:ep|episode|episodio|cap[ií]tulo|cap)\s*[._\-#]?\s*0*(\d{1,3})(?!\d)') { return [int]$matches[1] }
  if ($s -match '(?<![A-Za-z0-9])e\s*[._\-#]?\s*0*(\d{1,3})(?![0-9A-Za-z])') { return [int]$matches[1] }
  if ($s -match '^0*(\d{1,3})(?:$|[\s_\-.\u4e00-\u9fff])') {
    $n = [int]$matches[1]
    if ($n -ge 1 -and $n -le 300) { return $n }
  }
  if ($s -match '(?:^|[\s_\-\u4e00-\u9fff])0*(\d{1,3})$') {
    $n = [int]$matches[1]
    if ($n -ge 1 -and $n -le 300) { return $n }
  }
  return $null
}

function Get-CoverMap {
  param([string]$Dir)
  $map = @{}
  if ([string]::IsNullOrWhiteSpace($Dir) -or -not (Test-Path -LiteralPath $Dir)) { return $map }
  $exts = @(".jpg", ".jpeg", ".png", ".webp", ".bmp")
  $files = Get-ChildItem -LiteralPath $Dir -File -Recurse -Depth 2 -ErrorAction SilentlyContinue |
    Where-Object { $exts -contains $_.Extension.ToLowerInvariant() -and -not $_.Name.StartsWith("._") }
  foreach ($f in $files) {
    $ep = Extract-EpNum -Label $f.Name
    if ($null -eq $ep) {
      $parentName = Split-Path -Leaf $f.DirectoryName
      if ($parentName -ne (Split-Path -Leaf $Dir)) {
        $ep = Extract-EpNum -Label $parentName
      }
    }
    if ($null -ne $ep -and -not $map.ContainsKey($ep)) {
      $map[$ep] = $f.FullName
    }
  }
  return $map
}

function Test-TrackWarmPixels {
  param([int]$StartX, [int]$EndX, [int]$CenterY)
  $w = [Math]::Max(1, $EndX - $StartX)
  $h = 13
  $y = [Math]::Max(0, $CenterY - 6)
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($StartX, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
    $warmCount = 0
    for ($px = 0; $px -lt $w; $px += 3) {
      for ($py = 0; $py -lt $h; $py += 3) {
        $c = $bmp.GetPixel($px, $py)
        # Active Jianying subtitle clip bar is warm orange-brown (R significantly > B)
        if ($c.R -gt 105 -and ($c.R - $c.B) -gt 25) {
          $warmCount++
          if ($warmCount -ge 4) { return $true }
        }
      }
    }
    return $false
  } finally {
    $g.Dispose()
    $bmp.Dispose()
  }
}

function Test-FileExclusiveReady {
  param([string]$FilePath)
  if (-not (Test-Path -LiteralPath $FilePath)) { return $false }
  try {
    $fi = Get-Item -LiteralPath $FilePath -ErrorAction Stop
    if ($fi.Length -lt 32768) { return $false }
    $fs = [System.IO.File]::Open($FilePath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    $fs.Close()
    return $true
  } catch {
    return $false
  }
}

function Select-TimelineEpisode {
  param([IntPtr]$Hwnd, [int]$TargetEp)
  $win = Get-ClampedWindowRect -Hwnd $Hwnd
  $bandX = [int]($win.X + $win.W * 0.28)
  $bandY = [int]($win.Y + $win.H * 0.48)
  $bandW = [int]($win.W * 0.715)
  $bandH = [int]($win.H * 0.13)
  $pattern = "第\s*(\d{1,3})\s*集"

  $tabY = [int]($win.Y + $win.H * 0.545)
  $leftmostTabX = [int]($win.X + $win.W * 0.31)

  # Pass 1: Current visible tabs
  $hits = @(Invoke-OcrMatches -X $bandX -Y $bandY -W $bandW -H $bandH -Pattern $pattern -Scale 2.0)
  if ($hits.Count -gt 0) {
    $ys = $hits | ForEach-Object { $_.CY } | Sort-Object
    $tabY = $ys[[int]($ys.Count / 2)]
    $leftmostTabX = ($hits | ForEach-Object { $_.LX } | Measure-Object -Minimum).Minimum
  }
  $match = $hits | Where-Object { [int]$_.Group1 -eq $TargetEp } | Select-Object -First 1
  if ($match) {
    [JyExportWinApi]::ClickAt($match.CX, $match.CY)
    [JyExportWinApi]::SetCursorPos($win.X + 40, $win.Y + 40) | Out-Null
    Wait-Step $SettleMs
    return $true
  }

  # Pass 2: Sweep tab bar horizontally (reset left, sweep right)
  $sweepX = [int]($win.X + $win.W * 0.65)
  [JyExportWinApi]::SetCursorPos($sweepX, $tabY) | Out-Null
  Start-Sleep -Milliseconds 100
  for ($r = 0; $r -lt 6; $r++) {
    [JyExportWinApi]::mouse_event([JyExportWinApi]::MOUSEEVENTF_WHEEL, 0, 0, 360, [UIntPtr]::Zero)
    [JyExportWinApi]::mouse_event([JyExportWinApi]::MOUSEEVENTF_HWHEEL, 0, 0, -360, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 80
  }
  Start-Sleep -Milliseconds 220

  for ($step = 0; $step -lt 14; $step++) {
    Test-F9Stop
    $hits = @(Invoke-OcrMatches -X $bandX -Y $bandY -W $bandW -H $bandH -Pattern $pattern -Scale 2.0)
    $match = $hits | Where-Object { [int]$_.Group1 -eq $TargetEp } | Select-Object -First 1
    if ($match) {
      [JyExportWinApi]::ClickAt($match.CX, $match.CY)
      [JyExportWinApi]::SetCursorPos($win.X + 40, $win.Y + 40) | Out-Null
      Wait-Step $SettleMs
      return $true
    }
    [JyExportWinApi]::SetCursorPos($sweepX, $tabY) | Out-Null
    [JyExportWinApi]::mouse_event([JyExportWinApi]::MOUSEEVENTF_WHEEL, 0, 0, -240, [UIntPtr]::Zero)
    [JyExportWinApi]::mouse_event([JyExportWinApi]::MOUSEEVENTF_HWHEEL, 0, 0, 240, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 220
  }

  # Pass 3: ▼ dropdown fallback
  $dropBtnX = [int]([Math]::Max($win.X + $win.W * 0.295, $leftmostTabX - 30))
  $scr = $win.Scr
  $dx = [Math]::Max($scr.Left, $dropBtnX - 20)
  $dy = [Math]::Max($scr.Top, $tabY - 420)
  $dw = [Math]::Min(320, $scr.Right - $dx)
  $dh = [Math]::Min(780, $scr.Bottom - $dy)

  [JyExportWinApi]::ClickAt($dropBtnX, $tabY)
  Wait-Step 350
  for ($attempt = 0; $attempt -lt 6; $attempt++) {
    Test-F9Stop
    $dhits = @(Invoke-OcrMatches -X $dx -Y $dy -W $dw -H $dh -Pattern $pattern -Scale 2.0)
    $match = $dhits | Where-Object { [int]$_.Group1 -eq $TargetEp } | Select-Object -First 1
    if ($match) {
      [JyExportWinApi]::ClickAt($match.CX, $match.CY)
      [JyExportWinApi]::SetCursorPos($win.X + 40, $win.Y + 40) | Out-Null
      Wait-Step $SettleMs
      return $true
    }
    [JyExportWinApi]::SetCursorPos($dx + 120, $dy + [int]($dh / 2)) | Out-Null
    [JyExportWinApi]::mouse_event([JyExportWinApi]::MOUSEEVENTF_WHEEL, 0, 0, -240, [UIntPtr]::Zero)
    Wait-Step 250
  }
  [JyExportWinApi]::SendKey(0x1B) # close dropdown
  return $false
}

function Apply-CoverImage {
  param([IntPtr]$Hwnd, [int]$EpNum, [string]$CoverFile)
  $win = Get-ClampedWindowRect -Hwnd $Hwnd
  # Locate "封面" button on the left side of the timeline
  $cx = [int]($win.X + $win.W * 0.29)
  $cy = [int]($win.Y + $win.H * 0.58)
  $cw = [int]($win.W * 0.17)
  $ch = [int]($win.H * 0.34)
  $coverBtns = @(Invoke-OcrMatches -X $cx -Y $cy -W $cw -H $ch -Pattern "(?:封|圭寸)面" -Scale 2.0)
  if ($coverBtns.Count -eq 0) {
    Write-Output "STEP:${EpNum}:cover_warn:未识别到时间线左侧「封面」按钮"
    return
  }
  $btn = $coverBtns | Select-Object -First 1
  # Click slightly above text label (inside the edit icon box)
  [JyExportWinApi]::ClickAt($btn.CX, [Math]::Max($win.Y + 10, $btn.CY - 12))
  Wait-Step 950

  # Inside cover modal: click "本地" tab if visible
  $mx = [int]($win.X + $win.W * 0.12)
  $my = [int]($win.Y + $win.H * 0.08)
  $mw = [int]($win.W * 0.76)
  $mh = [int]($win.H * 0.84)
  $localTabs = @(Invoke-OcrMatches -X $mx -Y $my -W $mw -H $mh -Pattern "本地" -Scale 2.0)
  if ($localTabs.Count -gt 0) {
    $lt = $localTabs | Select-Object -First 1
    [JyExportWinApi]::ClickAt($lt.CX, $lt.CY)
    Wait-Step 550
  }

  # Click upload/select image button
  $uploadBtns = @(Invoke-OcrMatches -X $mx -Y $my -W $mw -H $mh -Pattern "本地图片|选择|上传|导入" -Scale 2.0)
  if ($uploadBtns.Count -gt 0) {
    $ub = $uploadBtns | Select-Object -First 1
    [JyExportWinApi]::ClickAt($ub.CX, $ub.CY)
  } else {
    # Fallback: center of cover modal area
    [JyExportWinApi]::ClickAt([int]($win.X + $win.W * 0.5), [int]($win.Y + $win.H * 0.48))
  }

  # Wait up to 4.5s for native Windows Open File dialog (#32770)
  $dlgHwnd = [IntPtr]::Zero
  for ($w = 0; $w -lt 45; $w++) {
    Test-F9Stop
    $dlgHwnd = [JyExportWinApi]::FindWindow("#32770", $null)
    if ($dlgHwnd -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($dlgHwnd -eq [IntPtr]::Zero) {
    [JyExportWinApi]::SendKey(0x1B)
    Write-Output "STEP:${EpNum}:cover_warn:未弹出系统选图窗口，已跳过封面"
    return
  }

  Wait-Step 250
  [System.Windows.Forms.Clipboard]::SetText($CoverFile)
  [JyExportWinApi]::SendCombo([byte[]]@(0x11), 0x56) # Ctrl+V full path into filename box
  Wait-Step 280
  [JyExportWinApi]::SendKey(0x0D) # Enter

  # Wait for file dialog to close
  for ($w = 0; $w -lt 40; $w++) {
    if ([JyExportWinApi]::FindWindow("#32770", $null) -eq [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 100
  }
  Wait-Step 950

  # Confirm/Complete button inside cover modal (pick bottom-most then right-most)
  $doneBtns = @(Invoke-OcrMatches -X $mx -Y $my -W $mw -H $mh -Pattern "完成|保存|确认" -Scale 2.0)
  if ($doneBtns.Count -gt 0) {
    $db = $doneBtns | Sort-Object @{Expression={$_.CY};Descending=$true}, @{Expression={$_.CX};Descending=$true} | Select-Object -First 1
    [JyExportWinApi]::ClickAt($db.CX, $db.CY)
    Wait-Step 800
    Write-Output ("STEP:${EpNum}:cover_ok:" + [System.IO.Path]::GetFileName($CoverFile))
  } else {
    [JyExportWinApi]::SendKey(0x1B)
    Write-Output "STEP:${EpNum}:cover_warn:已选图但未识别到「完成/保存」按钮"
  }
}

function Hide-SubtitleTracks {
  param([IntPtr]$Hwnd, [int]$EpNum, $CalibObj)
  $win = Get-ClampedWindowRect -Hwnd $Hwnd
  $hx = [int]($win.X + $win.W * 0.285)
  $hy = [int]($win.Y + $win.H * 0.57)
  $hw = [int]($win.W * 0.085)
  $hh = [int]($win.H * 0.31)
  $tHits = @(Invoke-OcrMatches -X $hx -Y $hy -W $hw -H $hh -Pattern "[Tt](?:\d|I|l)?" -Scale 2.0)

  $targets = @()
  if ($CalibObj -and $CalibObj.subEye) {
    $pt = Resolve-CalibPoint -Pt $CalibObj.subEye -WinRect $win
    if ($pt) { $targets += [PSCustomObject]@{ X = $pt[0]; Y = $pt[1] } }
  }
  if ($targets.Count -eq 0 -and $tHits.Count -gt 0) {
    foreach ($th in $tHits) {
      $eyeX = [Math]::Min($win.X + [int]($win.W * 0.330), $th.CX + [int]($win.W * 0.025))
      $targets += [PSCustomObject]@{ X = $eyeX; Y = $th.CY }
    }
  }
  if ($targets.Count -eq 0) {
    Write-Output "STEP:${EpNum}:sub_warn:未识别到字幕轨(T1)隐藏图标（建议做一次按钮校准）"
    return
  }

  $clipStartX = [int]($win.X + $win.W * 0.39)
  $clipEndX = [int]($win.X + $win.W * 0.65)
  $mutedAny = $false
  foreach ($tg in $targets) {
    $isWarm = Test-TrackWarmPixels -StartX $clipStartX -EndX $clipEndX -CenterY $tg.Y
    if (-not $isWarm) { continue }
    [JyExportWinApi]::ClickAt($tg.X, $tg.Y)
    Wait-Step 350
    if (Test-TrackWarmPixels -StartX $clipStartX -EndX $clipEndX -CenterY $tg.Y) {
      [JyExportWinApi]::ClickAt($tg.X + 8, $tg.Y)
      Wait-Step 350
    }
    if (Test-TrackWarmPixels -StartX $clipStartX -EndX $clipEndX -CenterY $tg.Y) {
      [JyExportWinApi]::ClickAt($tg.X - 8, $tg.Y)
      Wait-Step 350
    }
    $mutedAny = $true
  }
  if ($mutedAny) {
    Write-Output "STEP:${EpNum}:sub_muted:已隐藏字幕轨"
  } else {
    Write-Output "STEP:${EpNum}:sub_muted:字幕轨已处于隐藏状态"
  }
}

function Export-CurrentEpisode {
  param([IntPtr]$Hwnd, [int]$EpNum, [string]$Stem, $CalibObj)
  $win = Get-ClampedWindowRect -Hwnd $Hwnd
  $targetPath = Join-Path $OutputDir ($Stem + ".mp4")

  $snap = @{}
  foreach ($scanDir in @($WatchDir, $OutputDir) | Select-Object -Unique) {
    Get-ChildItem -LiteralPath $scanDir -Filter "*.mp4" -ErrorAction SilentlyContinue | ForEach-Object {
      $snap[$_.FullName] = @{ Len = $_.Length; Time = $_.LastWriteTimeUtc }
    }
  }

  [JyExportWinApi]::BringToFront($Hwnd)
  Wait-Step 250
  if ($UseCtrlM) {
    [JyExportWinApi]::SendCombo([byte[]]@(0x11), 0x4D) # Ctrl+M
  } else {
    [JyExportWinApi]::SendCombo([byte[]]@(0x11), 0x45) # Ctrl+E
  }
  Wait-Step 1900

  $mx = [int]($win.X + $win.W * 0.15)
  $my = [int]($win.Y + $win.H * 0.08)
  $mw = [int]($win.W * 0.70)
  $mh = [int]($win.H * 0.84)

  # Title input box
  $titlePt = if ($CalibObj -and $CalibObj.exportTitleBox) { Resolve-CalibPoint -Pt $CalibObj.exportTitleBox -WinRect $win } else { $null }
  if (-not $titlePt) {
    $lbls = @(Invoke-OcrMatches -X $mx -Y $my -W $mw -H $mh -Pattern "名称|标题" -Scale 2.0)
    if ($lbls.Count -gt 0) {
      $lb = $lbls | Select-Object -First 1
      $titlePt = @([int]($lb.RX + 110), $lb.CY)
    }
  }
  if (-not $titlePt) {
    Write-Output "ERR:未找到导出框「名称」输入框，请先点击「🎯 按钮校准」完成定位"
    exit 1
  }
  [JyExportWinApi]::ClickAt($titlePt[0], $titlePt[1])
  Wait-Step 220
  [JyExportWinApi]::SendCombo([byte[]]@(0x11), 0x41) # Ctrl+A
  Wait-Step 100
  [JyExportWinApi]::SendKey(0x08) # Backspace
  Wait-Step 100
  [System.Windows.Forms.Clipboard]::SetText($Stem)
  [JyExportWinApi]::SendCombo([byte[]]@(0x11), 0x56) # Ctrl+V
  Wait-Step 400

  # Confirm export button
  $confPt = if ($CalibObj -and $CalibObj.exportConfirmBtn) { Resolve-CalibPoint -Pt $CalibObj.exportConfirmBtn -WinRect $win } else { $null }
  if (-not $confPt) {
    $ebtns = @(Invoke-OcrMatches -X $mx -Y $my -W $mw -H $mh -Pattern "^导出$" -Scale 2.0)
    if ($ebtns.Count -gt 0) {
      $eb = $ebtns | Sort-Object @{Expression={$_.CY};Descending=$true}, @{Expression={$_.CX};Descending=$true} | Select-Object -First 1
      $confPt = @($eb.CX, $eb.CY)
    }
  }
  if (-not $confPt) {
    Write-Output "ERR:未找到导出弹窗右下角「导出」按钮，请先点击「🎯 按钮校准」完成定位"
    exit 1
  }
  [JyExportWinApi]::ClickAt($confPt[0], $confPt[1])
  Write-Output "STEP:${EpNum}:export_started:已触发导出"

  # Watch for new finished MP4 (up to 15 min per episode)
  $detectedFile = $null
  $stableHits = 0
  $lastSize = -1
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt 900000) {
    Wait-Step 1000
    if (-not $detectedFile) {
      foreach ($scanDir in @($WatchDir, $OutputDir) | Select-Object -Unique) {
        $cands = Get-ChildItem -LiteralPath $scanDir -Filter "*.mp4" -ErrorAction SilentlyContinue | Sort-Object LastWriteTimeUtc -Descending
        foreach ($f in $cands) {
          $prev = $snap[$f.FullName]
          if (-not $prev -or $f.LastWriteTimeUtc -gt $prev.Time) {
            $detectedFile = $f.FullName
            break
          }
        }
        if ($detectedFile) { break }
      }
    }
    if ($detectedFile -and (Test-Path -LiteralPath $detectedFile)) {
      $fi = Get-Item -LiteralPath $detectedFile -ErrorAction SilentlyContinue
      if ($fi -and $fi.Length -eq $lastSize -and (Test-FileExclusiveReady -FilePath $detectedFile)) {
        $stableHits++
        if ($stableHits -ge 2) { break }
      } else {
        $stableHits = 0
        $lastSize = if ($fi) { $fi.Length } else { -1 }
      }
    }
  }

  if (-not $detectedFile -or -not (Test-Path -LiteralPath $detectedFile)) {
    Write-Output "ERR:第 ${EpNum} 集导出超时（15 分钟内未检测到新生成的 MP4）"
    exit 1
  }

  $finalPath = $targetPath
  $srcNorm = [System.IO.Path]::GetFullPath($detectedFile)
  $dstNorm = [System.IO.Path]::GetFullPath($finalPath)
  if ($srcNorm.ToLowerInvariant() -ne $dstNorm.ToLowerInvariant()) {
    if (Test-Path -LiteralPath $finalPath) {
      $n = 2
      while (Test-Path -LiteralPath (Join-Path $OutputDir "${Stem}_v${n}.mp4")) { $n++ }
      $finalPath = Join-Path $OutputDir "${Stem}_v${n}.mp4"
    }
    Move-Item -LiteralPath $detectedFile -Destination $finalPath -Force
  }
  $sizeMb = [Math]::Round((Get-Item -LiteralPath $finalPath).Length / 1MB, 1)

  # Close completion popup
  [JyExportWinApi]::BringToFront($Hwnd)
  Wait-Step 600
  $closePt = if ($CalibObj -and $CalibObj.exportDoneCloseBtn) { Resolve-CalibPoint -Pt $CalibObj.exportDoneCloseBtn -WinRect $win } else { $null }
  if (-not $closePt) {
    $cb = @(Invoke-OcrMatches -X $mx -Y $my -W $mw -H $mh -Pattern "关闭|取消" -Scale 2.0) |
      Sort-Object @{Expression={$_.CY};Descending=$true}, @{Expression={$_.CX};Descending=$true} |
      Select-Object -First 1
    if ($cb) { $closePt = @($cb.CX, $cb.CY) }
  }
  if ($closePt) {
    [JyExportWinApi]::ClickAt($closePt[0], $closePt[1])
    Wait-Step 350
  }
  [JyExportWinApi]::SendKey(0x1B)
  Wait-Step 650

  Write-Output ("PROGRESS:${EpNum}:" + [System.IO.Path]::GetFileName($finalPath) + ":${sizeMb}")
}

$hwnd = $jyProc.MainWindowHandle
[JyExportWinApi]::BringToFront($hwnd)
Wait-Step 900

$coverMap = if ($SetCover -and $CoverDir) { Get-CoverMap -Dir $CoverDir } else { @{} }
$exported = @()
$skipped = @()
$missing = @()

for ($ep = $StartEp; $ep -le $EndEp; $ep++) {
  Test-F9Stop
  $stem = "第${ep}集"
  $expectedOut = if ($OutputDir) { Join-Path $OutputDir ($stem + ".mp4") } else { "" }
  if ($DoExport -and $SkipExisting -and $expectedOut -and (Test-Path -LiteralPath $expectedOut) -and (Get-Item -LiteralPath $expectedOut).Length -gt 32768) {
    $skipped += $ep
    Write-Output "SKIP:${ep}:${stem}.mp4 已存在"
    continue
  }

  $ok = Select-TimelineEpisode -Hwnd $hwnd -TargetEp $ep
  if (-not $ok) {
    $missing += $ep
    Write-Output "MISS:${ep}:未找到剪映时间线「${stem}」"
    continue
  }
  Write-Output "STEP:${ep}:switched:已切换到「${stem}」"

  if ($SetCover) {
    if ($coverMap.ContainsKey($ep)) {
      Apply-CoverImage -Hwnd $hwnd -EpNum $ep -CoverFile $coverMap[$ep]
    } else {
      Write-Output "STEP:${ep}:cover_warn:封面文件夹未找到第 ${ep} 集对应图片"
    }
  }

  if ($MuteSubtitles) {
    Hide-SubtitleTracks -Hwnd $hwnd -EpNum $ep -CalibObj $calib
  }

  if ($DoExport) {
    Export-CurrentEpisode -Hwnd $hwnd -EpNum $ep -Stem $stem -CalibObj $calib
    $exported += $ep
  } else {
    $exported += $ep
    Write-Output "PROGRESS:${ep}:${stem}（仅处理未导出）:0"
  }
}

$summary = @{
  exported = $exported
  skipped = $skipped
  missing = $missing
  outputDir = $OutputDir
}
Write-Output ("SUMMARY:" + ($summary | ConvertTo-Json -Compress))
exit 0
