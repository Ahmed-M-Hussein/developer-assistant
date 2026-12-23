# Self-signs a Windows executable with a certificate that lives only for this build.
# ponytail: the publisher identity changes every build and is not trusted by Windows; use a CA-issued certificate to clear SmartScreen.
param([Parameter(Mandatory)][string]$Path)
$ErrorActionPreference = 'Stop'
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Developer Assistant (self-signed)' `
  -CertStoreLocation Cert:\CurrentUser\My -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(10)
try {
  Set-AuthenticodeSignature -FilePath $Path -Certificate $cert -HashAlgorithm SHA256 | Out-Null
  $signature = Get-AuthenticodeSignature -FilePath $Path
  # An untrusted root reports UnknownError, so check the signer and reject a missing or damaged signature.
  if ($signature.SignerCertificate.Thumbprint -ne $cert.Thumbprint -or $signature.Status -in 'NotSigned', 'HashMismatch') {
    throw "Signing failed: $($signature.Status) $($signature.StatusMessage)"
  }
  Write-Output "Signed $Path as $($cert.Subject) ($($cert.Thumbprint))"
} finally {
  Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -DeleteKey
}
