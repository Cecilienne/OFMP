$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$areas = Get-Content -Raw -LiteralPath (Join-Path $root 'process/catalog/areas.json') | ConvertFrom-Json
$sourceDir = Join-Path $root 'process/source'
$requested = @(
  'europe-london-putney', 'europe-amsterdam-watergraafsmeer', 'europe-copenhagen-valby', 'europe-hamburg-eimsbuettel',
  'europe-berlin-kreuzberg', 'europe-vienna-ottakring', 'europe-hamburg-eppendorf', 'europe-hamburg-winterhude', 'europe-copenhagen-frederiksberg', 'europe-hamburg-altona', 'europe-copenhagen-norrebro',
  'northamerica-portland-richmond', 'northamerica-toronto-east-york', 'northamerica-seattle-ballard', 'northamerica-minneapolis-northeast',
  'northamerica-philadelphia-fishtown', 'northamerica-boston-jamaica-plain', 'northamerica-chicago-logan-square', 'northamerica-chicago-avondale',
  'china-beijing-dongcheng', 'china-shanghai-xuhui', 'china-chengdu-qingyang', 'china-guangzhou-yuexiu',
  'china-nanjing-qinhuai', 'china-xian-beilin', 'china-shanghai-jing-an', 'china-nanjing-gulou', 'china-beijing-xicheng', 'china-guangzhou-liwan'
)
$endpoints = @(
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
)
[System.IO.Directory]::CreateDirectory($sourceDir) | Out-Null
$summary = [System.Collections.Generic.List[object]]::new()

function New-Query($box) {
  return '[out:json][timeout:120];(way["building"](' + $box + ');way["highway"](' + $box + ');way["railway"](' + $box + ');way["waterway"](' + $box + ');way["natural"="water"](' + $box + ');way["landuse"="reservoir"](' + $box + ');way["landuse"="basin"](' + $box + '););out body geom;'
}

function Get-Extract($bbox, $label) {
  $box = '{0},{1},{2},{3}' -f $bbox[0], $bbox[1], $bbox[2], $bbox[3]
  $query = New-Query $box
  $lastError = $null
  foreach ($endpoint in $endpoints) {
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Method Post -Uri $endpoint -Body @{ data = $query } -Headers @{ 'User-Agent' = 'OFMP residential footprint research prototype/0.2'; 'Accept' = 'application/json' } -TimeoutSec 160
      $payload = $response.Content | ConvertFrom-Json
      if (-not $payload.osm3s.timestamp_osm_base -or $null -eq $payload.elements) { throw 'Response was not a complete Overpass JSON extract.' }
      return [pscustomobject]@{ payload = $payload; raw = $response.Content; endpoint = $endpoint }
    } catch {
      $lastError = $_.Exception.Message
      Write-Warning "${label} via ${endpoint}: $lastError"
      if ($lastError -match '\b(429|406)\b') { Start-Sleep -Seconds 30 } else { Start-Sleep -Seconds 3 }
    }
  }
  return [pscustomobject]@{ error = $lastError }
}

function Save-GzipText($text, $path) {
  $bytes = [System.Text.UTF8Encoding]::new($false).GetBytes($text)
  $memory = [System.IO.MemoryStream]::new()
  $gzip = [System.IO.Compression.GzipStream]::new($memory, [System.IO.Compression.CompressionLevel]::Optimal, $true)
  $gzip.Write($bytes, 0, $bytes.Length)
  $gzip.Dispose()
  [System.IO.File]::WriteAllBytes($path, $memory.ToArray())
  $memory.Dispose()
}

foreach ($id in $requested) {
  $area = $areas | Where-Object id -eq $id | Select-Object -First 1
  if (-not $area) { throw "Unknown area id: $id" }
  $outputPath = Join-Path $sourceDir "$id.json.gz"
  $south = [double]$area.bbox[0]; $west = [double]$area.bbox[1]; $north = [double]$area.bbox[2]; $east = [double]$area.bbox[3]
  $rows = [math]::Ceiling(($north - $south) / 0.004 - 1e-8)
  $columns = [math]::Ceiling(($east - $west) / 0.005 - 1e-8)
  $expectedTiles = $rows * $columns
  $tileNames = @(Get-ChildItem -LiteralPath $sourceDir -Filter "$id.part-*.json.gz" | Select-Object -ExpandProperty Name)
  if ($tileNames.Count -eq $expectedTiles) {
    $summary.Add([pscustomobject]@{ id = $id; status = 'cached-tiles'; parts = "$expectedTiles/$expectedTiles" })
    continue
  }
  if (Test-Path -LiteralPath $outputPath) {
    try {
      $inputStream = [System.IO.MemoryStream]::new([System.IO.File]::ReadAllBytes($outputPath))
      $gzipStream = [System.IO.Compression.GzipStream]::new($inputStream, [System.IO.Compression.CompressionMode]::Decompress)
      $reader = [System.IO.StreamReader]::new($gzipStream)
      $existing = $reader.ReadToEnd() | ConvertFrom-Json
      $reader.Dispose(); $gzipStream.Dispose(); $inputStream.Dispose()
      if ($existing.osm3s.timestamp_osm_base -and $existing.elements.Count -gt 0) {
        $summary.Add([pscustomobject]@{ id = $id; status = 'cached'; ways = $existing.elements.Count })
        continue
      }
    } catch { }
  }

  $areaResult = $null
  if ($tileNames.Count -eq 0) {
    $areaResult = Get-Extract $area.bbox $id
    if ($areaResult.payload) {
      $inside = @($areaResult.payload.elements | Where-Object { $_.geometry -and ($_.geometry | Where-Object { $_.lat -ge $south -and $_.lat -le $north -and $_.lon -ge $west -and $_.lon -le $east } | Select-Object -First 1) })
      $buildings = @($inside | Where-Object { $_.tags.building -and $_.geometry.Count -ge 4 })
      $roads = @($inside | Where-Object { $_.tags.highway -and $_.geometry.Count -ge 2 })
      if ($buildings.Count -ge 50 -and $roads.Count -ge 20) {
        Save-GzipText $areaResult.raw $outputPath
        $summary.Add([pscustomobject]@{ id = $id; status = 'downloaded'; coverage = 'direct'; buildings = $buildings.Count; roads = $roads.Count; ways = $areaResult.payload.elements.Count; timestamp = $areaResult.payload.osm3s.timestamp_osm_base; gzipBytes = (Get-Item -LiteralPath $outputPath).Length })
        Start-Sleep -Seconds 3
        continue
      }
      Write-Warning "${id}: direct response had only $($buildings.Count) buildings and $($roads.Count) roads; splitting into transfer tiles."
    } else {
      Write-Warning "${id}: direct request failed; splitting into transfer tiles."
    }
  }

  $tileIndex = 0
  $failedTile = $null
  $areaWays = 0
  for ($s = $south; $s -lt $north - 1e-9; $s += 0.004) {
    for ($w = $west; $w -lt $east - 1e-9; $w += 0.005) {
      $tileIndex++
      $name = "$id.part-$('{0:D2}' -f $tileIndex).json.gz"
      $tilePath = Join-Path $sourceDir $name
      if (Test-Path -LiteralPath $tilePath) { continue }
      $tileBox = @($s, $w, [math]::Min($north, $s + 0.004), [math]::Min($east, $w + 0.005))
      $tileResult = Get-Extract $tileBox $name
      if (-not $tileResult.payload) { $failedTile = "${name}: $($tileResult.error)"; break }
      Save-GzipText $tileResult.raw $tilePath
      $areaWays += $tileResult.payload.elements.Count
      $summary.Add([pscustomobject]@{ id = $id; status = 'downloaded-tile'; file = $name; ways = $tileResult.payload.elements.Count; timestamp = $tileResult.payload.osm3s.timestamp_osm_base; gzipBytes = (Get-Item -LiteralPath $tilePath).Length })
      Start-Sleep -Seconds 3
    }
    if ($failedTile) { break }
  }
  if ($failedTile) {
    $summary.Add([pscustomobject]@{ id = $id; status = 'incomplete'; completedParts = @(Get-ChildItem -LiteralPath $sourceDir -Filter "$id.part-*.json.gz").Count; expectedParts = $expectedTiles; error = $failedTile })
    continue
  }
  $summary.Add([pscustomobject]@{ id = $id; status = 'tiled-complete'; parts = "$expectedTiles/$expectedTiles"; combinedInputWays = $areaWays })
}
$summary | ConvertTo-Json -Depth 4

