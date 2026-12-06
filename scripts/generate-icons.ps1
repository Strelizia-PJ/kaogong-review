# Generate PWA icons and favicon: solid rounded background (#1677ff, same family
# as theme_color) + centered bold glyph (U+590D). Glyph content is shrunk into
# the center ~70% area so the 192/512 icons work as "any maskable".
#
# Usage: powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/generate-icons.ps1
# Generates image files under public/ only. No other system operations.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing

$projectRoot = Split-Path -Parent $PSScriptRoot
$iconsDir = Join-Path $projectRoot 'public/icons'
New-Item -ItemType Directory -Force -Path $iconsDir | Out-Null

$script:bgColor = [System.Drawing.Color]::FromArgb(0x16, 0x77, 0xFF) # theme_color #1677ff
$script:glyph = [string][char]0x590D # CJK char for the app name

# Create a square bitmap: rounded background (or full-bleed square when
# $rounded = $false, used for favicon / apple-touch-icon to avoid transparent
# corners turning black on iOS) + centered glyph within the maskable safe zone.
function New-AppIconBitmap([int]$size, [bool]$rounded) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

    $brush = New-Object System.Drawing.SolidBrush($script:bgColor)
    if ($rounded) {
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $r = [int]($size * 0.18)
        $path.AddArc(0, 0, 2 * $r, 2 * $r, 180, 90)
        $path.AddArc($size - 2 * $r, 0, 2 * $r, 2 * $r, 270, 90)
        $path.AddArc($size - 2 * $r, $size - 2 * $r, 2 * $r, 2 * $r, 0, 90)
        $path.AddArc(0, $size - 2 * $r, 2 * $r, 2 * $r, 90, 90)
        $path.CloseFigure()
        $g.FillPath($brush, $path)
        $path.Dispose()
    }
    else {
        $g.FillRectangle($brush, 0, 0, $size, $size)
    }
    $brush.Dispose()

    # Glyph font size ~62% of canvas -> glyph fits inside the center ~70% safe zone
    $font = New-Object System.Drawing.Font('Microsoft YaHei', [float]($size * 0.62), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = [System.Drawing.StringAlignment]::Center
    $format.LineAlignment = [System.Drawing.StringAlignment]::Center
    $g.DrawString($script:glyph, $font, [System.Drawing.Brushes]::White, [float]($size / 2), [float]($size / 2), $format)
    $format.Dispose()
    $font.Dispose()
    $g.Dispose()
    return $bmp
}

function Save-PngBitmap([System.Drawing.Bitmap]$bmp, [string]$path) {
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
}

# Multi-size ICO = ICONDIR + ICONDIRENTRY array + embedded PNG blobs (Vista+)
function Save-IcoFromPngBytes([hashtable]$pngBytesBySize, [string]$icoPath) {
    $count = $pngBytesBySize.Count
    $ms = New-Object System.IO.MemoryStream
    $w = New-Object System.IO.BinaryWriter($ms)
    $w.Write([uint16]0)     # reserved
    $w.Write([uint16]1)     # type: icon
    $w.Write([uint16]$count)
    $offset = 6 + 16 * $count
    foreach ($size in $pngBytesBySize.Keys) {
        $bytes = $pngBytesBySize[$size]
        $w.Write([byte]$size)   # width (<= 256)
        $w.Write([byte]$size)   # height
        $w.Write([byte]0)       # palette size
        $w.Write([byte]0)       # reserved
        $w.Write([uint16]1)     # color planes
        $w.Write([uint16]32)    # bits per pixel
        $w.Write([uint32]$bytes.Length)
        $w.Write([uint32]$offset)
        $offset += $bytes.Length
    }
    foreach ($bytes in $pngBytesBySize.Values) { $w.Write($bytes) }
    $w.Flush()
    [System.IO.File]::WriteAllBytes($icoPath, $ms.ToArray())
    $w.Dispose()
    $ms.Dispose()
}

# 1) PWA icons 192 / 512 (rounded background, glyph inside safe zone)
$bmp512 = New-AppIconBitmap 512 $true
Save-PngBitmap $bmp512 (Join-Path $iconsDir 'icon-512.png')
$bmp192 = New-AppIconBitmap 192 $true
Save-PngBitmap $bmp192 (Join-Path $iconsDir 'icon-192.png')

# 2) apple-touch-icon 180x180 (full-bleed square: iOS applies its own mask)
$bmp180 = New-AppIconBitmap 180 $false
Save-PngBitmap $bmp180 (Join-Path $iconsDir 'apple-touch-icon.png')

# 3) favicon.ico (16 / 32 / 48)
$favBytes = @{}
foreach ($s in 16, 32, 48) {
    $b = New-AppIconBitmap $s $false
    $tmp = [System.IO.Path]::GetTempFileName()
    Save-PngBitmap $b $tmp
    $favBytes[$s] = [System.IO.File]::ReadAllBytes($tmp)
    Remove-Item $tmp
    $b.Dispose()
}
Save-IcoFromPngBytes $favBytes (Join-Path $projectRoot 'public/favicon.ico')

$bmp512.Dispose()
$bmp192.Dispose()
$bmp180.Dispose()

Write-Host 'Generated: public/icons/icon-192.png, icon-512.png, apple-touch-icon.png, public/favicon.ico'
