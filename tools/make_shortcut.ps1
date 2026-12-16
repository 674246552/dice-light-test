# 创建「Dice Light」快捷方式（桌面 + 灯光规范库文件夹）
# 双击快捷方式 = pythonw server.py --open：没有黑色窗口，服务在后台运行，关掉所有软件窗口后自动退出。
# Python 换了位置、或者快捷方式被删了，重新双击「创建桌面快捷方式.bat」即可。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pyw = $null
foreach ($v in '314', '313', '312', '311', '310') {
  $p = Join-Path $env:LOCALAPPDATA "Programs\Python\Python$v\pythonw.exe"
  if (-not $pyw -and (Test-Path $p)) { $pyw = $p }
}
if (-not $pyw) {
  $c = Get-Command pythonw.exe -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike '*WindowsApps*' } | Select-Object -First 1
  if ($c) { $pyw = $c.Source }
}
if (-not $pyw) { throw '找不到 pythonw.exe，请先安装 Python 3（python.org）' }
$ws = New-Object -ComObject WScript.Shell
$made = @()
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), $root)) {
  $path = Join-Path $dir 'Dice Light.lnk'
  $lnk = $ws.CreateShortcut($path)
  $lnk.TargetPath = $pyw
  $lnk.Arguments = '"' + (Join-Path $root 'server.py') + '" --open'
  $lnk.WorkingDirectory = $root
  $lnk.IconLocation = (Join-Path $root 'app\icons\dice.ico') + ',0'
  $lnk.Description = 'Dice Light · 骰子灯光规范库'
  $lnk.Save()
  $made += $path
}
$made | ForEach-Object { Write-Output "已创建：$_" }
