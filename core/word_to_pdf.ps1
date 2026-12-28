param([string]$In, [string]$Out)
$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
try {
    # Word runs unseen, so a prompt it raised could never be answered and the export would hang.
    $word.DisplayAlerts = 0
    $doc = $word.Documents.Open($In, $false, $true, $false)
    $doc.ExportAsFixedFormat($Out, 17)
    $doc.Close(0)
} finally {
    if ($word.Documents.Count -eq 0) { $word.Quit() }
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}
