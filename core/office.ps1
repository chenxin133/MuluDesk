$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$source = $env:MULU_OFFICE_INPUT
$target = $env:MULU_OFFICE_OUTPUT
$extension = [System.IO.Path]::GetExtension($source)
$application = $null
$document = $null
$owned = $false
$oldLinks = $null
$oldSecurity = $null
$exitCode = 0
try {
  if ($extension -in '.doc', '.docx') {
    $application = New-Object -ComObject Word.Application
    if ($application.Documents.Count -gt 0 -or $application.Visible) { throw 'Word is already in use.' }
    $owned = $true
    $application.DisplayAlerts = 0
    $oldSecurity = $application.AutomationSecurity
    $application.AutomationSecurity = 3
    $oldLinks = $application.Options.UpdateLinksAtOpen
    $application.Options.UpdateLinksAtOpen = $false
    $document = $application.Documents.Open($source,$false,$true,$false,'','',$false,'','',0,0,$false,$false,0,$true)
    $document.ExportAsFixedFormat($target,17,$false,0)
  } elseif ($extension -in '.xls', '.xlsx') {
    $application = New-Object -ComObject Excel.Application
    if ($application.Workbooks.Count -gt 0 -or $application.Visible) { throw 'Excel is already in use.' }
    $owned = $true
    $application.DisplayAlerts = $false
    $application.EnableEvents = $false
    $application.AskToUpdateLinks = $false
    $oldSecurity = $application.AutomationSecurity
    $application.AutomationSecurity = 3
    $document = $application.Workbooks.Open($source,0,$true,[Type]::Missing,'','',$true,[Type]::Missing,[Type]::Missing,$false,$false,[Type]::Missing,$false)
    $document.ExportAsFixedFormat(0,$target,0,$false,$false)
  } elseif ($extension -in '.ppt', '.pptx') {
    $application = New-Object -ComObject PowerPoint.Application
    if ($application.Presentations.Count -gt 0 -or $application.Visible) { throw 'PowerPoint is already in use.' }
    $owned = $true
    $application.DisplayAlerts = 1
    $oldSecurity = $application.AutomationSecurity
    $application.AutomationSecurity = 3
    $document = $application.Presentations.Open($source,-1,0,0)
    $document.SaveAs($target,32)
  } else { throw 'Unsupported file type.' }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  $exitCode = 1
} finally {
  if ($null -ne $document) {
    try {
      if ($extension -in '.ppt', '.pptx') { $document.Close() } else { $document.Close($false) }
    } catch {}
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($document)
  }
  if ($null -ne $application) {
    if ($null -ne $oldLinks) { try { $application.Options.UpdateLinksAtOpen = $oldLinks } catch {} }
    if ($null -ne $oldSecurity) { try { $application.AutomationSecurity = $oldSecurity } catch {} }
    if ($owned) {
      try {
        $open = if ($extension -in '.doc','.docx') { $application.Documents.Count } elseif ($extension -in '.xls','.xlsx') { $application.Workbooks.Count } else { $application.Presentations.Count }
        if ($open -eq 0) { $application.Quit() }
      } catch {}
    }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($application)
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
exit $exitCode
