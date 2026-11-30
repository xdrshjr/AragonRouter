& {
  $aragonExit = 1
  $aragonTmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N'))
  $aragonScript = Join-Path $aragonTmp install.mjs
  try {
    New-Item -ItemType Directory -Path $aragonTmp -ErrorAction Stop | Out-Null
    $aragonResponse = Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 `
      -MaximumRedirection 0 -ErrorAction Stop `
      -Uri 'http://127.0.0.1:62463/api-docs/install.mjs' -OutFile $aragonScript -PassThru
    if ($aragonResponse.StatusCode -ne 200) { throw 'Documentation HTTP status' }
    & node $aragonScript --base-url 'http://127.0.0.1:62463' `
      --target 'codex' --lang 'en'
    $aragonExit = $LASTEXITCODE
  } catch { Write-Error -ErrorAction Continue $_; $aragonExit = 1 }
  finally {
    if (Test-Path -LiteralPath $aragonScript) {
      Remove-Item -LiteralPath $aragonScript -ErrorAction Continue
    }
    if (Test-Path -LiteralPath $aragonTmp) {
      [IO.Directory]::Delete($aragonTmp)
    }
  }
  if ($aragonExit -ne 0) { throw "AragonRouter installer exited: $aragonExit" }
}