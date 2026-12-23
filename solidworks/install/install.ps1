# Puts COAL's add-in on this computer. Run once in PowerShell as administrator, with SolidWorks closed:
#   .\install.ps1 -Address https://<COAL's address>
# Taking it away again: .\uninstall.ps1
param([Parameter(Mandatory = $true)][string]$Address)
$ErrorActionPreference = 'Stop'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Open PowerShell with "Run as administrator" and try again.' }
if (Get-Process SLDWORKS -ErrorAction SilentlyContinue) { throw 'Close SolidWorks first.' }

$uri = [Uri]$Address
if (-not $uri.IsAbsoluteUri -or ($uri.Scheme -ne 'https' -and -not $uri.IsLoopback)) { throw 'The address must start with https://' }

$from = Join-Path $PSScriptRoot 'files'
$to = Join-Path $env:ProgramFiles 'COAL\SolidWorks'
if (-not (Test-Path (Join-Path $from 'Coal.AddIn.dll'))) { throw "The add-in's files are not beside this script." }

New-Item -ItemType Directory -Force $to | Out-Null
Copy-Item (Join-Path $from '*') $to -Recurse -Force
# Files that came through a browser are marked as unsafe, and Windows would not load them.
Get-ChildItem $to -Recurse -File | Unblock-File
@{ address = ([Uri]::new($uri, '/panel')).AbsoluteUri } | ConvertTo-Json | Set-Content (Join-Path $to 'coal.json') -Encoding UTF8

$regasm = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\RegAsm.exe'
& $regasm (Join-Path $to 'Coal.AddIn.dll') /codebase
if ($LASTEXITCODE -ne 0) { throw 'Windows did not register the add-in. What it said is above.' }

Write-Host ''
Write-Host "Done. Start SolidWorks: COAL is a tab in the strip on the right. If it isn't there, tick COAL in Tools > Add-Ins."
