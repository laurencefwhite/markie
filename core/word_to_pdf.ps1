param([string]$In, [string]$Out)
$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
try {
    $doc = $word.Documents.Open($In, $false, $true, $false)
    $doc.ExportAsFixedFormat($Out, 17)
    $doc.Close(0)
} finally {
    if ($word.Documents.Count -eq 0) { $word.Quit() }
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}
