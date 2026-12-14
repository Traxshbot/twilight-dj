param(
    [string]$Name = "Twilight DJ"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$launcher = Join-Path $root "Twilight_DJ.vbs"
$icon = Join-Path $root "twilight_dj.ico"
$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop "$Name.lnk"

if (-not (Test-Path $launcher)) {
    throw "Launcher not found: $launcher"
}
if (-not (Test-Path $icon)) {
    throw "Icon not found: $icon"
}
if (-not (Test-Path $desktop)) {
    throw "Desktop folder not found: $desktop"
}

$wscript = Join-Path $env:WINDIR "System32\wscript.exe"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $wscript
$shortcut.Arguments = "`"$launcher`""
$shortcut.WorkingDirectory = $root
$shortcut.IconLocation = "$icon,0"
$shortcut.Description = "Twilight DJ native desktop application"
$shortcut.WindowStyle = 1
$shortcut.Save()

if (-not (Test-Path $shortcutPath)) {
    throw "Shortcut was not created."
}

Write-Host "Created: $shortcutPath" -ForegroundColor Green
Write-Host "Target:  $wscript `"$launcher`""
Write-Host "Icon:    $icon"
