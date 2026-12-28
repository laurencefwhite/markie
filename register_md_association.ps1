param([switch]$Unregister)
$ErrorActionPreference = 'Stop'
$app = $PSScriptRoot
$exe = Join-Path $app 'node_modules\electron\dist\Markie.exe'
$icon = Join-Path $app 'build\icon.ico'
$progId = 'MarkieMark.md'
$classes = 'HKCU:\Software\Classes'

if ($Unregister) {
    Remove-Item "$classes\$progId" -Recurse -ErrorAction SilentlyContinue
    if ((Get-ItemProperty "$classes\.md" -ErrorAction SilentlyContinue).'(default)' -eq $progId) {
        Remove-ItemProperty "$classes\.md" -Name '(default)'
    }
    Remove-ItemProperty "$classes\.md\OpenWithProgids" -Name $progId -ErrorAction SilentlyContinue
    Remove-ItemProperty "$classes\.docx\OpenWithProgids" -Name $progId -ErrorAction SilentlyContinue
} else {
    New-Item "$classes\$progId\DefaultIcon" -Force | Out-Null
    New-Item "$classes\$progId\shell\open\command" -Force | Out-Null
    Set-ItemProperty "$classes\$progId" -Name '(default)' -Value 'Markdown document'
    Set-ItemProperty "$classes\$progId" -Name 'FriendlyTypeName' -Value 'Markdown document'
    Set-ItemProperty "$classes\$progId\DefaultIcon" -Name '(default)' -Value "`"$icon`""
    Set-ItemProperty "$classes\$progId\shell\open" -Name 'FriendlyAppName' -Value 'Markie'
    Set-ItemProperty "$classes\$progId\shell\open\command" -Name '(default)' -Value "`"$exe`" `"$app`" `"%1`""
    New-Item "$classes\.md\OpenWithProgids" -Force | Out-Null
    Set-ItemProperty "$classes\.md" -Name '(default)' -Value $progId
    New-ItemProperty "$classes\.md\OpenWithProgids" -Name $progId -PropertyType String -Value '' -Force | Out-Null
    # .docx: listed under "Open with" only; Word stays the default. Opening imports to a new .md.
    New-Item "$classes\.docx\OpenWithProgids" -Force | Out-Null
    New-ItemProperty "$classes\.docx\OpenWithProgids" -Name $progId -PropertyType String -Value '' -Force | Out-Null
}

Add-Type -Namespace Win32 -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, int f, IntPtr a, IntPtr b);'
[Win32.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
