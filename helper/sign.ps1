# Copied from Farero's scripts/installers/windows/sign.ps1. The Inno Setup compiler
# runs this to sign Setup and its uninstaller. It signs the way
# Azure/artifact-signing-action signed the helper: the workflow's Azure CLI sign-in
# is the only credential, and the action has already installed the ArtifactSigning
# module in this job.
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'
Import-Module ArtifactSigning
$signing = @{
  Endpoint = $env:AZURE_SIGNING_ENDPOINT
  CodeSigningAccountName = $env:AZURE_SIGNING_ACCOUNT
  CertificateProfileName = $env:AZURE_SIGNING_PROFILE
  Files = $File
  FileDigest = 'SHA256'
  TimestampRfc3161 = 'http://timestamp.acs.microsoft.com'
  TimestampDigest = 'SHA256'
  ExcludeEnvironmentCredential = $true
  ExcludeWorkloadIdentityCredential = $true
  ExcludeManagedIdentityCredential = $true
  ExcludeSharedTokenCacheCredential = $true
  ExcludeVisualStudioCredential = $true
  ExcludeVisualStudioCodeCredential = $true
  ExcludeAzurePowerShellCredential = $true
  ExcludeAzureDeveloperCliCredential = $true
  ExcludeInteractiveBrowserCredential = $true
}
Invoke-ArtifactSigning @signing
