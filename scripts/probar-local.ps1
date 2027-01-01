# Abre el sitio en http://localhost:8080/IFAI-/ usando los valores de .env.local.
# No necesita instalar nada. Detener con Ctrl+C.
param([int]$Puerto = 8080)

$raiz = Split-Path $PSScriptRoot -Parent
$env_local = Join-Path $raiz '.env.local'
if (-not (Test-Path $env_local)) { throw 'Falta .env.local. Copia .env.example con ese nombre y completa los valores.' }

$v = @{}
foreach ($linea in Get-Content $env_local) {
  if ($linea -match '^\s*([A-Z_]+)\s*=\s*(.+?)\s*$') { $v[$Matches[1]] = $Matches[2] }
}
if ($v.SUPABASE_PUBLISHABLE_KEY -notmatch '^sb_publishable_') { throw 'SUPABASE_PUBLISHABLE_KEY debe ser la clave publica sb_publishable_...' }
$config = 'window.IFAI_CONFIG={url:"' + $v.SUPABASE_URL + '",key:"' + $v.SUPABASE_PUBLISHABLE_KEY + '"};'
[IO.File]::WriteAllText((Join-Path $raiz 'assets\js\config.js'), $config)

$tipos = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.css'='text/css; charset=utf-8'; '.sql'='text/plain; charset=utf-8'; '.ts'='text/plain; charset=utf-8' }
$servidor = New-Object Net.HttpListener
$servidor.Prefixes.Add("http://localhost:$Puerto/")
$servidor.Start()
Write-Host "IFAI en http://localhost:$Puerto/IFAI-/"
try {
  while ($servidor.IsListening) {
    $c = $servidor.GetContext()
    $enviado = $false
    try {
      $ruta = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath)
      $base = $null
      if ($ruta.StartsWith('/IFAI-/')) { $base = $raiz; $rel = $ruta.Substring(7) }
      if ($null -eq $base) { $c.Response.Redirect('/IFAI-/'); continue }
      $archivo = [IO.Path]::GetFullPath((Join-Path $base $rel))
      if ((Test-Path $archivo -PathType Container) -and -not $ruta.EndsWith('/')) { $c.Response.Redirect("$ruta/"); continue }
      if (Test-Path $archivo -PathType Container) { $archivo = Join-Path $archivo 'index.html' }
      if (-not $archivo.StartsWith([IO.Path]::GetFullPath($base)) -or -not (Test-Path $archivo -PathType Leaf) -or (Split-Path $archivo -Leaf) -like '.env*') {
        $c.Response.StatusCode = 404; continue
      }
      $ext = [IO.Path]::GetExtension($archivo)
      if ($tipos[$ext]) { $c.Response.ContentType = $tipos[$ext] }
      $c.Response.Headers.Add('Cache-Control', 'no-store')
      $bytes = [IO.File]::ReadAllBytes($archivo)
      $c.Response.ContentLength64 = $bytes.Length
      # Envio sin bloqueo: una descarga a medias no debe congelar a las demas.
      if ($c.Request.HttpMethod -ne 'HEAD') { $enviado = $true; $c.Response.Close($bytes, $false) }
    } catch { Write-Host $_ } finally { if (-not $enviado) { $c.Response.Close() } }
  }
} finally { $servidor.Stop() }
