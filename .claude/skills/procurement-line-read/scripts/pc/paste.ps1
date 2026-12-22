param([string]$File, [string]$Out)
Add-Type -AssemblyName System.Windows.Forms
Set-Clipboard -Value ([IO.File]::ReadAllText($File, [Text.Encoding]::UTF8))
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait('^a'); Start-Sleep -Milliseconds 400
[System.Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 1200
& "$PSScriptRoot\shot.ps1" -Out $Out | Out-Null; 'pasted'
