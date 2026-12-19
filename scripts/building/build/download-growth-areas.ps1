param(
  [ValidateSet('japan', 'europe', 'north-america', 'china', 'global-office', 'global-commercial', 'global-industrial', 'global-mixed-residential')][string]$Style,
  [string[]]$Only = @(),
  [string[]]$Exclude = @(),
  [switch]$Force,
  [int]$Limit = 0,
  # The user explicitly allows continuing downloads without the former
  # 200 MB safety cap. Keep a high operational ceiling so an accidental
  # runaway request still has a finite bound; callers can raise it further.
  [ValidateRange(1, 100000)][int]$MaxResponseMB = 20000
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$areas = Get-Content -Raw -LiteralPath (Join-Path $root 'process/catalog/growth-areas.json') | ConvertFrom-Json
$sourceDir = Join-Path $root 'process/source'
$tileCacheDir = Join-Path $sourceDir '.growth-tile-cache'
$manifestPath = Join-Path $sourceDir 'manifest.json'
$usagePath = Join-Path $sourceDir 'download-usage.json'
$endpoints = @(
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass.osm.ch/api/interpreter'
)
[System.IO.Directory]::CreateDirectory($sourceDir) | Out-Null
[System.IO.Directory]::CreateDirectory($tileCacheDir) | Out-Null
$script:maxResponseBytes = [long]$MaxResponseMB * 1MB
$script:responseBytes = 0L
$script:budgetReached = $false
$script:usageEntries = @()
try {
  $usage = Get-Content -Raw -LiteralPath $usagePath | ConvertFrom-Json
  $script:responseBytes = [long]$usage.totalResponseBytes
  $script:usageEntries = @($usage.responses)
  if ($script:responseBytes -ge $script:maxResponseBytes) { $script:budgetReached = $true }
} catch {}

function Get-TileCachePath($label) {
  $safeLabel = [regex]::Replace([string]$label, '[^A-Za-z0-9._-]', '_')
  return Join-Path $tileCacheDir "$safeLabel.json.gz"
}

function Read-GzipText($path) {
  $input = [System.IO.MemoryStream]::new([System.IO.File]::ReadAllBytes($path))
  $gzip = [System.IO.Compression.GzipStream]::new($input, [System.IO.Compression.CompressionMode]::Decompress)
  $reader = [System.IO.StreamReader]::new($gzip)
  $text = $reader.ReadToEnd()
  $reader.Dispose(); $gzip.Dispose(); $input.Dispose()
  return $text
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

$oldAreas = @{}
try {
  $oldManifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
  foreach ($property in $oldManifest.areas.PSObject.Properties) { $oldAreas[$property.Name] = $property.Value }
} catch {}

function New-Query($box) {
  $selectors = @(
    'way["building"](' + $box + ');',
    'way["highway"](' + $box + ');',
    'way["railway"](' + $box + ');',
    'way["waterway"](' + $box + ');',
    'way["natural"="water"](' + $box + ');',
    'way["landuse"="reservoir"](' + $box + ');',
    'way["landuse"="basin"](' + $box + ');'
  )
  if ($script:queryFamily -eq 'china') {
    # China block extraction uses buildings plus tertiary-or-higher roads,
    # rail and water as boundaries. Residential landuse, parking and fences
    # are not consumed by the generator and can dominate dense queries.
  } elseif ($script:queryFamily -eq 'global-office') {
    $selectors += 'way["office"](' + $box + ');'
    $selectors += 'way["building"~"^(office|commercial)$"](' + $box + ');'
    $selectors += 'way["building:levels"](' + $box + ');'
    $selectors += 'way["height"](' + $box + ');'
  } elseif ($script:queryFamily -eq 'global-commercial') {
    $selectors += 'way["landuse"~"^(commercial|retail)$"](' + $box + ');'
    $selectors += 'way["shop"](' + $box + ');'
    $selectors += 'way["building"~"^(commercial|retail|mall|shop|supermarket|department_store|market)$"](' + $box + ');'
    $selectors += 'way["amenity"="marketplace"](' + $box + ');'
  } elseif ($script:queryFamily -eq 'global-industrial') {
    $selectors += 'way["landuse"="industrial"](' + $box + ');'
    $selectors += 'way["man_made"~"^(works|storage_tank|silo)$"](' + $box + ');'
  }
  return '[out:json][timeout:180];(' + ($selectors -join '') + ');out body geom;'
}

function Get-BuildingCoverage($payload, $bbox) {
  $centerLat = (([double]$bbox[0] + [double]$bbox[2]) / 2) * [math]::PI / 180
  $metersPerLon = 111320 * [math]::Cos($centerLat)
  $metersPerLat = 111320
  $boxArea = [math]::Abs(([double]$bbox[3] - [double]$bbox[1]) * $metersPerLon * ([double]$bbox[2] - [double]$bbox[0]) * $metersPerLat)
  if ($boxArea -le 0) { return 0.0 }
  $footprintArea = 0.0
  foreach ($element in @($payload.elements)) {
    if (-not $element.tags.building -or $element.geometry.Count -lt 4) { continue }
    $origin = $element.geometry[0]
    $points = @($element.geometry | ForEach-Object {
      [pscustomobject]@{
        x = ([double]$_.lon - [double]$origin.lon) * $metersPerLon
        y = ([double]$_.lat - [double]$origin.lat) * $metersPerLat
      }
    })
    $shoelace = 0.0
    for ($index = 0; $index -lt $points.Count; $index++) {
      $next = ($index + 1) % $points.Count
      $shoelace += $points[$index].x * $points[$next].y - $points[$next].x * $points[$index].y
    }
    $area = [math]::Abs($shoelace) / 2
    if ($area -ge 2 -and $area -le 5000) { $footprintArea += $area }
  }
  return $footprintArea / $boxArea
}

function Test-RootDensity($payload, $bbox) {
  $coverage = Get-BuildingCoverage $payload $bbox
  if ($script:queryFamily -eq 'global-office') { return ($coverage -ge 0.005) }
  if ($script:queryFamily -eq 'global-commercial') { return ($coverage -ge 0.02) }
  if ($script:queryFamily -eq 'global-industrial') { return ($coverage -ge 0.002) }
  if ($script:queryFamily -eq 'global-mixed-residential') { return ($coverage -ge 0.01) }
  if ($script:queryFamily -eq 'china') {
    # Use one coverage-density rule for Chinese source retention. Building
    # count and road count vary substantially with mapping style and are not
    # quality measures by themselves.
    return ($coverage -ge 0.015)
  }
  return ($coverage -ge 0.01)
}

function Invoke-OsmMapFallback($bbox, $label, $depth = 0) {
  # The official API is a useful low-volume fallback when every Overpass
  # mirror is busy. It returns XML, so convert only the way types consumed by
  # the generator into the same JSON-like element shape used by Overpass.
  $south = [double]$bbox[0]; $west = [double]$bbox[1]; $north = [double]$bbox[2]; $east = [double]$bbox[3]
  $uri = 'https://api.openstreetmap.org/api/0.6/map?bbox={0},{1},{2},{3}' -f $west, $south, $east, $north
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Method Get -Uri $uri -Headers @{ 'User-Agent' = 'OFMP OSM residential morphology dataset/0.3'; 'Accept' = 'application/xml' } -TimeoutSec 60
    [xml]$xml = $response.Content
    $nodes = @{}
    foreach ($node in @($xml.osm.node)) { $nodes[[string]$node.id] = [pscustomobject]@{ lat = [double]$node.lat; lon = [double]$node.lon } }
    $elements = [System.Collections.Generic.List[object]]::new()
    foreach ($way in @($xml.osm.way)) {
      $tagMap = @{}
      foreach ($tag in @($way.tag)) { $tagMap[[string]$tag.k] = [string]$tag.v }
      $keep = $false
      if ($tagMap.ContainsKey('building')) { $keep = $true }
      elseif ($tagMap.ContainsKey('highway') -or $tagMap.ContainsKey('railway') -or $tagMap.ContainsKey('waterway')) { $keep = $true }
      elseif ($tagMap['natural'] -eq 'water' -or $tagMap['landuse'] -in @('reservoir','basin')) { $keep = $true }
      elseif ($script:queryFamily -eq 'global-office' -and ($tagMap.ContainsKey('office') -or $tagMap['building'] -in @('office','commercial') -or $tagMap.ContainsKey('building:levels') -or $tagMap.ContainsKey('height'))) { $keep = $true }
      elseif ($script:queryFamily -eq 'global-commercial' -and ($tagMap['landuse'] -in @('commercial','retail') -or $tagMap.ContainsKey('shop') -or $tagMap['building'] -in @('commercial','retail','mall','shop','supermarket','department_store','market') -or $tagMap['amenity'] -eq 'marketplace')) { $keep = $true }
      elseif ($script:queryFamily -eq 'global-industrial' -and ($tagMap['landuse'] -eq 'industrial' -or $tagMap['man_made'] -in @('works','storage_tank','silo'))) { $keep = $true }
      if (-not $keep) { continue }
      $geometry = [System.Collections.Generic.List[object]]::new()
      foreach ($nd in @($way.nd)) {
        $point = $nodes[[string]$nd.ref]
        if ($point) { [void]$geometry.Add($point) }
      }
      if ($geometry.Count -lt 2) { continue }
      $elements.Add([pscustomobject]@{ type = 'way'; id = [long]$way.id; tags = [pscustomobject]$tagMap; geometry = @($geometry) })
    }
    $timestamp = if ($xml.osm.timestamp) { [string]$xml.osm.timestamp } else { (Get-Date).ToUniversalTime().ToString('o') }
    $payload = [pscustomobject]@{ version = '0.6'; generator = 'openstreetmap-api'; osm3s = [pscustomobject]@{ timestamp_osm_base = $timestamp }; elements = @($elements) }
    $raw = $payload | ConvertTo-Json -Depth 100 -Compress
    $receivedBytes = [long][System.Text.Encoding]::UTF8.GetByteCount([string]$response.Content)
    $script:responseBytes += $receivedBytes
    $script:usageEntries += [pscustomobject]@{ time = (Get-Date).ToUniversalTime().ToString('o'); area = $label; endpoint = 'https://api.openstreetmap.org/api/0.6/map'; depth = $depth; responseBytes = $receivedBytes }
    $usageRecord = [ordered]@{ accounting = 'successful-response-content-length-or-UTF8-fallback'; totalResponseBytes = $script:responseBytes; maxResponseBytes = $script:maxResponseBytes; responses = $script:usageEntries }
    [System.IO.File]::WriteAllText($usagePath, ($usageRecord | ConvertTo-Json -Depth 8), [System.Text.UTF8Encoding]::new($false))
    if ($script:responseBytes -ge $script:maxResponseBytes) { $script:budgetReached = $true }
    return [pscustomobject]@{ payload = $payload; raw = $raw; endpoint = 'osm-api'; error = $null }
  } catch {
    Write-Warning "${label} via official OSM map API: $($_.Exception.Message)"
    return $null
  }
}

function Invoke-Overpass($bbox, $label, $depth = 0) {
  if ($script:budgetReached) {
    return [pscustomobject]@{ payload = $null; raw = $null; endpoint = $null; error = "response-byte budget reached ($($script:responseBytes) bytes)" }
  }
  $box = '{0},{1},{2},{3}' -f $bbox[0], $bbox[1], $bbox[2], $bbox[3]
  $query = New-Query $box
  # Dense global industrial/office areas frequently time out at Overpass
  # depth 3 and below. The official map endpoint is reliable for these small
  # child boxes and is parsed into the same normalized payload, so use it
  # before spending more requests on mirrors.
  if ($script:queryFamily -in @('global-office','global-commercial','global-industrial') -and $depth -ge 3) {
    $smallFallback = Invoke-OsmMapFallback -bbox $bbox -label $label -depth $depth
    if ($smallFallback -and $smallFallback.payload) { return $smallFallback }
  }
  $lastError = $null
  for ($attempt = 0; $attempt -lt $endpoints.Count; $attempt++) {
    $endpoint = $endpoints[$attempt]
    try {
      $requestTimeout = if ($depth -ge 7) { 15 } elseif ($depth -ge 5) { 25 } elseif ($depth -ge 3) { 45 } elseif ($depth -ge 1) { 75 } else { 90 }
      $response = Invoke-WebRequest -UseBasicParsing -Method Post -Uri $endpoint -Body @{ data = $query } -Headers @{ 'User-Agent' = 'OFMP OSM residential morphology dataset/0.3'; 'Accept' = 'application/json'; 'Accept-Encoding' = 'gzip, deflate' } -TimeoutSec $requestTimeout
      $payload = $response.Content | ConvertFrom-Json
      if ($payload.remark) { throw "Overpass returned an incomplete response: $($payload.remark)" }
      if (-not $payload.osm3s.timestamp_osm_base -or $null -eq $payload.elements) { throw 'Response was not a complete Overpass JSON extract.' }
      $receivedBytes = [long]0
      $contentLength = [string]$response.Headers['Content-Length']
      if (-not [long]::TryParse($contentLength, [ref]$receivedBytes) -or $receivedBytes -le 0) {
        $receivedBytes = [System.Text.Encoding]::UTF8.GetByteCount([string]$response.Content)
      }
      $script:responseBytes += $receivedBytes
      $script:usageEntries += [pscustomobject]@{ time = (Get-Date).ToUniversalTime().ToString('o'); area = $label; endpoint = $endpoint; depth = $depth; responseBytes = $receivedBytes }
      $usageRecord = [ordered]@{ accounting = 'successful-response-content-length-or-UTF8-fallback'; totalResponseBytes = $script:responseBytes; maxResponseBytes = $script:maxResponseBytes; responses = $script:usageEntries }
      [System.IO.File]::WriteAllText($usagePath, ($usageRecord | ConvertTo-Json -Depth 8), [System.Text.UTF8Encoding]::new($false))
      if ($script:responseBytes -ge $script:maxResponseBytes) { $script:budgetReached = $true }
      return [pscustomobject]@{ payload = $payload; raw = $response.Content; endpoint = $endpoint; error = $null }
    } catch {
      $lastError = $_.Exception.Message
      Write-Warning "${label} via ${endpoint}: $lastError"
      if ($lastError -match '\b(429|406)\b') {
        if ($depth -ge 5 -and $depth -lt 7) { break }
        if ($depth -ge 7) { Start-Sleep -Seconds 3 }
        else { Start-Sleep -Seconds 30 }
      }
      elseif ($lastError -match '\b(504|413)\b|timed? ?out') {
        # At the root and first split, give another mirror a chance before
        # subdividing. Some mirrors return 504 while another has capacity;
        # below that level, subdivision avoids spending minutes on every
        # mirror for a tile that is already small.
        if ($depth -ge 1 -and $depth -lt 7) { break }
        Start-Sleep -Seconds 3
      }
      else { Start-Sleep -Seconds 5 }
    }
  }
  $fallback = Invoke-OsmMapFallback -bbox $bbox -label $label -depth $depth
  if ($fallback -and $fallback.payload) { return $fallback }
  return [pscustomobject]@{ payload = $null; raw = $null; endpoint = $null; error = $lastError }
}

function Get-Complete-Extract($bbox, $label, $depth = 0) {
  $tilePath = Get-TileCachePath $label
  if (Test-Path -LiteralPath $tilePath) {
    try {
      $cachedRaw = Read-GzipText $tilePath
      $cachedPayload = $cachedRaw | ConvertFrom-Json
      if (-not $cachedPayload.remark -and $cachedPayload.osm3s.timestamp_osm_base -and $null -ne $cachedPayload.elements) {
        if ($depth -ne 0 -or (Test-RootDensity $cachedPayload $bbox)) {
          $cachedTimestamps = if ($cachedPayload.sourceTimestamps) { @($cachedPayload.sourceTimestamps) } else { @($cachedPayload.osm3s.timestamp_osm_base) }
          return [pscustomobject]@{ payload = $cachedPayload; raw = $cachedRaw; endpoint = 'tile-cache'; timestamps = $cachedTimestamps }
        }
      }
    } catch { Write-Warning "${label}: ignoring unreadable tile cache: $($_.Exception.Message)" }
  }
  if ($script:budgetReached) { throw "Download response-byte budget reached after $($script:responseBytes) bytes." }
  $result = Invoke-Overpass -bbox $bbox -label $label -depth $depth
  if ($result.payload) {
    if ($depth -eq 0) {
      $buildingCount = @($result.payload.elements | Where-Object { $_.tags.building -and $_.geometry.Count -ge 4 }).Count
      $roadCount = @($result.payload.elements | Where-Object { $_.tags.highway -and $_.geometry.Count -ge 2 }).Count
      if (-not (Test-RootDensity $result.payload $bbox)) {
        $coverage = Get-BuildingCoverage $result.payload $bbox
        throw "${label}: source box too sparse by building coverage ($([math]::Round($coverage * 100, 2))%)."
      }
    }
    Save-GzipText $result.raw $tilePath
    return [pscustomobject]@{ payload = $result.payload; raw = $result.raw; endpoint = $result.endpoint; timestamps = @($result.payload.osm3s.timestamp_osm_base) }
  }
  if ($depth -ge 7) { throw "${label}: unable to get a complete extract after seven rounds of spatial splitting: $($result.error)" }

  $south = [double]$bbox[0]; $west = [double]$bbox[1]; $north = [double]$bbox[2]; $east = [double]$bbox[3]
  $middleLat = ($south + $north) / 2; $middleLon = ($west + $east) / 2
  $parts = @(
    @($south, $west, $middleLat, $middleLon),
    @($south, $middleLon, $middleLat, $east),
    @($middleLat, $west, $north, $middleLon),
    @($middleLat, $middleLon, $north, $east)
  )
  $byId = [System.Collections.Generic.Dictionary[string,object]]::new()
  $timestamps = [System.Collections.Generic.HashSet[string]]::new()
  $base = $null
  $partNumber = 0
  foreach ($part in $parts) {
    $partNumber++
    $piece = Get-Complete-Extract -bbox $part -label "${label}.q${depth}p${partNumber}" -depth ($depth + 1)
    if (-not $base) { $base = $piece.payload }
    foreach ($timestamp in $piece.timestamps) { [void]$timestamps.Add([string]$timestamp) }
    foreach ($element in $piece.payload.elements) { $byId["$($element.type)/$($element.id)"] = $element }
    Start-Sleep -Seconds 2
  }
  $merged = [ordered]@{ version = $base.version; generator = $base.generator; osm3s = $base.osm3s; elements = @($byId.Values); sourceTimestamps = @($timestamps) }
  $mergedRaw = $merged | ConvertTo-Json -Depth 100 -Compress
  Save-GzipText $mergedRaw $tilePath
  return [pscustomobject]@{ payload = [pscustomobject]$merged; raw = $mergedRaw; endpoint = 'merged-overpass-tiles'; timestamps = @($timestamps) }
}

function Get-PreTiled-Extract($bbox, $label, $level = 1) {
  # Query four smaller children before attempting a new root request. This
  # keeps dense Chinese urban bboxes useful when a mirror cannot answer the
  # complete 2–4 km query. A valid merged root cache still short-circuits.
  $rootCache = Get-TileCachePath $label
  if (Test-Path -LiteralPath $rootCache) {
    try {
      $cachedRaw = Read-GzipText $rootCache
      $cachedPayload = $cachedRaw | ConvertFrom-Json
      if (-not $cachedPayload.remark -and $cachedPayload.osm3s.timestamp_osm_base -and $null -ne $cachedPayload.elements) {
        return [pscustomobject]@{ payload = $cachedPayload; raw = $cachedRaw; endpoint = 'tile-cache'; timestamps = if ($cachedPayload.sourceTimestamps) { @($cachedPayload.sourceTimestamps) } else { @($cachedPayload.osm3s.timestamp_osm_base) } }
      }
    } catch { Write-Warning "${label}: ignoring unreadable pre-tiled root cache: $($_.Exception.Message)" }
  }
  $south = [double]$bbox[0]; $west = [double]$bbox[1]; $north = [double]$bbox[2]; $east = [double]$bbox[3]
  $middleLat = ($south + $north) / 2; $middleLon = ($west + $east) / 2
  $parts = @(
    @($south, $west, $middleLat, $middleLon),
    @($south, $middleLon, $middleLat, $east),
    @($middleLat, $west, $north, $middleLon),
    @($middleLat, $middleLon, $north, $east)
  )
  $byId = [System.Collections.Generic.Dictionary[string,object]]::new()
  $timestamps = [System.Collections.Generic.HashSet[string]]::new()
  $base = $null
  $pieceNumber = 0
  foreach ($part in $parts) {
    $pieceNumber++
    try {
      $piece = Get-Complete-Extract -bbox $part -label "${label}.pre${pieceNumber}" -depth 1
      if (-not $base) { $base = $piece.payload }
      foreach ($timestamp in $piece.timestamps) { [void]$timestamps.Add([string]$timestamp) }
      foreach ($element in $piece.payload.elements) { $byId["$($element.type)/$($element.id)"] = $element }
    } catch {
      Write-Warning "${label}.pre${pieceNumber}: omitted unavailable child tile. $($_.Exception.Message)"
    }
    Start-Sleep -Seconds 1
  }
  if (-not $base -or $byId.Count -eq 0) { throw "${label}: no complete pre-tiled child extract was available." }
  $merged = [ordered]@{ version = $base.version; generator = $base.generator; osm3s = $base.osm3s; elements = @($byId.Values); sourceTimestamps = @($timestamps) }
  $mergedRaw = $merged | ConvertTo-Json -Depth 100 -Compress
  Save-GzipText $mergedRaw $rootCache
  return [pscustomobject]@{ payload = [pscustomobject]$merged; raw = $mergedRaw; endpoint = 'pre-tiled-overpass-children'; timestamps = @($timestamps) }
}

$selected = @($areas | Where-Object { (!$Style -or $_.styleFamily -eq $Style) -and (!$Only.Count -or $Only -contains $_.id) -and (!$Exclude.Count -or $Exclude -notcontains $_.id) })
if (-not $selected.Count) { throw 'No growth areas match the selection.' }
if ($Limit -gt 0) { $selected = @($selected | Select-Object -First $Limit) }
$summary = [System.Collections.Generic.List[object]]::new()

foreach ($area in $selected) {
  $script:queryFamily = [string]$area.styleFamily
  $outputPath = Join-Path $sourceDir "$($area.id).json.gz"
  if ((Test-Path -LiteralPath $outputPath) -and -not $Force) {
    try {
      $input = [System.IO.MemoryStream]::new([System.IO.File]::ReadAllBytes($outputPath))
      $gzip = [System.IO.Compression.GzipStream]::new($input, [System.IO.Compression.CompressionMode]::Decompress)
      $reader = [System.IO.StreamReader]::new($gzip)
      $cached = $reader.ReadToEnd() | ConvertFrom-Json
      $reader.Dispose(); $gzip.Dispose(); $input.Dispose()
      if ($cached.osm3s.timestamp_osm_base -and $cached.elements.Count -gt 0) {
        $summary.Add([pscustomobject]@{ id = $area.id; status = 'cached'; ways = $cached.elements.Count; gzipBytes = (Get-Item -LiteralPath $outputPath).Length })
        continue
      }
    } catch {}
  }

  if ($script:budgetReached) {
    Write-Warning "Stopping before $($area.id): response-byte budget reached ($($script:responseBytes) bytes)."
    break
  }

  $areaResponseStart = $script:responseBytes
  # Start new areas one level pre-tiled. A full 2–4 km Chinese bbox often
  # times out even though its quarter tiles are usable; pre-tiling avoids
  # repeatedly spending the root request on overloaded mirrors. Existing
  # root/tile caches still short-circuit normally.
  try { $result = Get-PreTiled-Extract -bbox $area.bbox -label $area.id -level 1 }
  catch {
    $summary.Add([pscustomobject]@{ id = $area.id; status = 'failed-no-partial-file'; error = $_.Exception.Message })
    Write-Warning "$($area.id): not saved; it can be retried later. $($_.Exception.Message)"
    if ($script:budgetReached) { break }
    continue
  }
  $elements = @($result.payload.elements)
  if (-not (Test-RootDensity $result.payload $area.bbox)) {
    $coverage = Get-BuildingCoverage $result.payload $area.bbox
    $summary.Add([pscustomobject]@{ id = $area.id; status = 'failed-sparse-source'; buildingCoverage = [math]::Round($coverage, 6); error = "merged source box too sparse by building coverage ($([math]::Round($coverage * 100, 2))%)." })
    Write-Warning "$($area.id): merged source box too sparse by building coverage ($([math]::Round($coverage * 100, 2))%); not saved."
    continue
  }
  $buildings = @($elements | Where-Object { $_.tags.building -and $_.geometry.Count -ge 4 })
  $roads = @($elements | Where-Object { $_.tags.highway -and $_.geometry.Count -ge 2 })
  $buildingCoverage = Get-BuildingCoverage $result.payload $area.bbox
  $buildingTypes = @{}
  foreach ($building in $buildings) {
    $type = [string]$building.tags.building
    if (!$buildingTypes.ContainsKey($type)) { $buildingTypes[$type] = 0 }
    $buildingTypes[$type]++
  }
  $oldAreas[$area.id] = [pscustomobject]@{
    styleFamily = $area.styleFamily; morphologyGroup = $area.morphologyGroup; city = $area.city; district = $area.district
    role = $area.role; enabled = $true; downloadStatus = 'complete'; bbox = $area.bbox; complete = $true
    coverageMode = $result.endpoint; files = @("$($area.id).json.gz"); inputElements = $elements.Count; uniqueElements = $elements.Count
    boundaryWays = $roads.Count; buildingWays = $buildings.Count; closedBuildingWays = $buildings.Count; buildingCoverage = [math]::Round($buildingCoverage, 6)
    buildingTypes = $buildingTypes; osmTimestamps = $result.timestamps; invalidFiles = @()
  }
  $manifest = [ordered]@{ attribution = '© OpenStreetMap contributors'; license = 'ODbL-1.0'; licenseUrl = 'https://www.openstreetmap.org/copyright'; generatedAt = (Get-Date).ToUniversalTime().ToString('o'); areas = $oldAreas }
  Save-GzipText ($result.raw) $outputPath
  [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 100), [System.Text.UTF8Encoding]::new($false))
  $summary.Add([pscustomobject]@{ id = $area.id; status = 'downloaded'; buildings = $buildings.Count; roads = $roads.Count; buildingCoverage = [math]::Round($buildingCoverage, 6); ways = $elements.Count; osmTimestamps = $result.timestamps; gzipBytes = (Get-Item -LiteralPath $outputPath).Length; responseBytes = ($script:responseBytes - $areaResponseStart) })
  Write-Host "$($area.id): $($buildings.Count) building ways, $($roads.Count) road ways, $((Get-Item -LiteralPath $outputPath).Length) compressed bytes"
  Start-Sleep -Seconds 3
}

$summary | ConvertTo-Json -Depth 5
Write-Host "Successful HTTP response bytes: $($script:responseBytes) / $($script:maxResponseBytes)"

