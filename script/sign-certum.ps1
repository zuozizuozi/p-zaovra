param(
  [Parameter(Mandatory)][string] $Path,
  [Parameter(Mandatory)][string] $Publisher
)
$ErrorActionPreference = "Stop"
if ($env:GITHUB_ACTIONS -eq "true" -or $env:ZAOVRA_ALLOW_UNSIGNED_BETA -eq "true") {
  throw "Certum requires a local signed Windows build"
}
$file = (Resolve-Path -LiteralPath $Path).Path
$certs = @(Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object {
  $_.HasPrivateKey -and $_.NotBefore -le (Get-Date) -and $_.NotAfter -gt (Get-Date) -and
  $_.Issuer -like "CN=Certum Code Signing *" -and $_.GetNameInfo("SimpleName", $false) -ceq $Publisher
})
if ($certs.Count -ne 1) { throw "Expected one valid Certum certificate for $Publisher. Connect SimplySign Desktop." }
$cert = $certs[0]
$tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" |
  Sort-Object { [version] $_.Directory.Parent.Name } -Descending | Select-Object -First 1
if (!$tool) { throw "Windows SDK SignTool is required" }
& $tool.FullName sign /sha1 $cert.Thumbprint /fd SHA256 /tr http://time.certum.pl /td SHA256 $file
if ($LASTEXITCODE -ne 0) { throw "Certum signing failed for $file" }
$sig = Get-AuthenticodeSignature -LiteralPath $file
if ($sig.Status -ne "Valid" -or $sig.SignerCertificate.Thumbprint -ne $cert.Thumbprint -or !$sig.TimeStamperCertificate) {
  throw "Invalid Certum signature, signer or timestamp for $file ($($sig.Status))"
}
