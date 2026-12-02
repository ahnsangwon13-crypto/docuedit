param(
  [Parameter(Mandatory = $true)]
  [string]$ExePath
)

$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path $ExePath).Path
$icon = $exe
$progId = 'DocuEdit.Document'
$appKey = 'HKCU:\Software\Classes\Applications\DocuEdit.exe'
$classes = 'HKCU:\Software\Classes'
$exts = @('.pdf', '.jpg', '.jpeg', '.png')

function Set-DefaultValue([string]$Path, [string]$Value) {
  if (-not (Test-Path $Path)) {
    New-Item -Path $Path -Force | Out-Null
  }
  Set-ItemProperty -Path $Path -Name '(default)' -Value $Value
}

Set-DefaultValue "$classes\$progId" 'DocuEdit 서류'
Set-DefaultValue "$classes\$progId\DefaultIcon" "$icon,0"
Set-DefaultValue "$classes\$progId\shell\open\command" "`"$exe`" `"%1`""

Set-DefaultValue "$appKey\shell\open\command" "`"$exe`" `"%1`""
foreach ($ext in $exts) {
  Set-DefaultValue "$appKey\SupportedTypes\$ext" ''
}

foreach ($ext in $exts) {
  $openWith = "$classes\$ext\OpenWithProgids"
  if (-not (Test-Path $openWith)) {
    New-Item -Path $openWith -Force | Out-Null
  }
  New-ItemProperty -Path $openWith -Name $progId -PropertyType String -Value '' -Force | Out-Null

  $menu = "$classes\SystemFileAssociations\$ext\shell\DocuEdit"
  Set-DefaultValue $menu 'DocuEdit으로 열기'
  Set-DefaultValue "$menu\command" "`"$exe`" `"%1`""
}

$cap = 'HKCU:\Software\DocuEdit\Capabilities'
if (-not (Test-Path $cap)) {
  New-Item -Path $cap -Force | Out-Null
}
Set-ItemProperty -Path $cap -Name ApplicationName -Value 'DocuEdit'
Set-ItemProperty -Path $cap -Name ApplicationDescription -Value '보조금 서류 편집기'
$assoc = "$cap\FileAssociations"
if (-not (Test-Path $assoc)) {
  New-Item -Path $assoc -Force | Out-Null
}
foreach ($ext in $exts) {
  Set-ItemProperty -Path $assoc -Name $ext -Value $progId
}
New-ItemProperty -Path 'HKCU:\Software\RegisteredApplications' -Name 'DocuEdit' -PropertyType String -Value 'Software\DocuEdit\Capabilities' -Force | Out-Null
