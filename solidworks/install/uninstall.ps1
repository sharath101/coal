# Takes COAL's add-in off this computer. Run in PowerShell as administrator, with SolidWorks closed.
# A designer's own files (Documents\COAL) are left where they are.
$ErrorActionPreference = 'Stop'
if (Get-Process SLDWORKS -ErrorAction SilentlyContinue) { throw 'Close SolidWorks first.' }
$to = Join-Path $env:ProgramFiles 'COAL\SolidWorks'
$dll = Join-Path $to 'Coal.AddIn.dll'
if (Test-Path $dll) {
    & (Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\RegAsm.exe') $dll /unregister
    Remove-Item $to -Recurse -Force
}
Write-Host 'COAL is taken off this computer.'
