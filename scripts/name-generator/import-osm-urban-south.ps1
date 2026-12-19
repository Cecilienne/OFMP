param(
  [switch]$AuditOnly,
  [string]$ProjectRoot = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'outputs/name')
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$projectRoot = $ProjectRoot
$sourceRoot = Join-Path $projectRoot 'data/source/osm-urban-south'
$outputData = Join-Path $projectRoot 'data/cn-urban-osm-south.js'
$qaOutput = Join-Path $projectRoot 'data/source/osm-urban-south/qa-samples.json'
$sourceFiles = @(
  @{ File = 'guangzhou.json'; Region = 'Guangzhou-Foshan' },
  @{ File = 'pearl-river-east.json'; Region = 'Pearl-River-Delta-East' },
  @{ File = 'yangtze-delta.json'; Region = 'Yangtze-Delta' }
)
$twoCharacterEndings = @(
  '新村', '新城', '新区', '古城', '老城', '古镇', '广场', '公园', '新街', '老街',
  '大街', '小街', '中街', '东街', '西街', '南街', '北街', '新苑', '花园', '大院', '车站'
)
$oneCharacterEndings = @(
  '泾', '路', '街', '巷', '弄', '里', '坊', '门', '桥', '滩', '河', '浜', '湾', '塘',
  '园', '苑', '村', '站', '埠', '浦'
)
$hanOnly = '^[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+$'

Add-Type -AssemblyName Microsoft.VisualBasic

function Convert-ToSimplified([string]$Text) {
  return [Microsoft.VisualBasic.Strings]::StrConv($Text, [Microsoft.VisualBasic.VbStrConv]::SimplifiedChinese, 0x0804)
}

function Get-CleanSourceName([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return $null }
  $clean = $Value.Normalize([Text.NormalizationForm]::FormKC).Trim()
  $clean = [regex]::Replace($clean, '\([^()]*\)|（[^（）]*）|\[[^\[\]]*\]|［[^［］]*］|【[^【】]*】', '')
  $clean = Convert-ToSimplified $clean
  $clean = $clean.Normalize([Text.NormalizationForm]::FormC).Trim()
  if ($clean.Contains(';') -or $clean.Contains('；') -or $clean.Contains('|')) { return $null }
  if ($clean -match '[0-9０-９]') { return $null }
  if ($clean -match '[一二三四五六七八九十]+(?:横|纵|马|小)?(?:路|街|巷)') { return $null }
  if ($clean -match '(?:第|甲|乙|丙|丁)[一二三四五六七八九十]') { return $null }
  if ($clean -notmatch $hanOnly) { return $null }
  if ($clean.Length -lt 2 -or $clean.Length -gt 24) { return $null }
  return $clean
}

function Get-UrbanCore([string]$Name, [string]$SourceKind) {
  $core = $Name
  if ($SourceKind -eq 'place') {
    $placeSuffixes = @(
      '社区居民委员会', '村民委员会', '居民委员会', '街道办事处', '街道办',
      '居委会', '村委会', '社区', '居民区', '街道'
    )
    foreach ($suffix in $placeSuffixes) {
      if ($core.EndsWith($suffix, [StringComparison]::Ordinal) -and $core.Length -gt $suffix.Length) {
        $core = $core.Substring(0, $core.Length - $suffix.Length)
        break
      }
    }
  }
  return $core
}

function Get-UrbanParts([string]$Core) {
  $chars = [System.Collections.Generic.List[string]]::new()
  foreach ($ch in $Core.ToCharArray()) { $chars.Add([string]$ch) }
  if ($chars.Count -lt 2) { return $null }
  foreach ($ending in ($twoCharacterEndings | Sort-Object Length -Descending)) {
    if ($Core.EndsWith($ending, [StringComparison]::Ordinal) -and $chars.Count -gt $ending.Length) {
      $leftLength = [Math]::Min(2, $chars.Count - $ending.Length)
      return @($Core.Substring(0, $leftLength), $ending)
    }
  }
  if ($chars.Count -eq 2) { return @($chars[0], $chars[1]) }
  if ($chars.Count -eq 3) { return @(($chars[0] + $chars[1]), $chars[$chars.Count - 1]) }
  if ($oneCharacterEndings -ccontains $chars[$chars.Count - 1]) {
    return @(($chars[0] + $chars[1]), $chars[$chars.Count - 1])
  }
  return @(($chars[0] + $chars[1]), ($chars[$chars.Count - 2] + $chars[$chars.Count - 1]))
}

$byName = @{}
$seenElementIds = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$sourceMetadata = [System.Collections.Generic.List[object]]::new()
$rejected = @{ unsupported = 0; invalidName = 0; tooShortParts = 0 }

foreach ($source in $sourceFiles) {
  $path = Join-Path $sourceRoot $source.File
  $osm = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
  $sourceMetadata.Add(@{
    file = "data/source/osm-urban-south/$($source.File)"
    region = $source.Region
    timestampOsmBase = $osm.osm3s.timestamp_osm_base
    elementCount = @($osm.elements).Count
  })
  foreach ($element in $osm.elements) {
    $elementKey = "$($element.type):$($element.id)"
    if (-not $seenElementIds.Add($elementKey)) { continue }
    $tags = $element.tags
    $sourceKind = $null
    $featureKind = $null
    if ($tags.place -in @('suburb', 'neighbourhood', 'quarter')) {
      $sourceKind = 'place'
      $featureKind = "place:$($tags.place)"
    } elseif ($element.type -in @('way', 'relation') -and $tags.highway -in @('residential', 'living_street', 'pedestrian', 'unclassified')) {
      $sourceKind = 'street'
      $featureKind = "highway:$($tags.highway)"
    } else {
      $rejected.unsupported += 1
      continue
    }

    $sourceName = $tags.'name:zh-Hans'
    if ([string]::IsNullOrWhiteSpace($sourceName)) { $sourceName = $tags.'name:zh' }
    if ([string]::IsNullOrWhiteSpace($sourceName)) { $sourceName = $tags.name }
    $cleanName = Get-CleanSourceName $sourceName
    if (-not $cleanName) { $rejected.invalidName += 1; continue }
    if ($sourceKind -eq 'place' -and $cleanName -match '[一二三四五六七八九十]+(?:村)?(?:社区|小区|组团|期|座|幢|栋)$') {
      $rejected.invalidName += 1
      continue
    }
    if ($sourceKind -eq 'street' -and $tags.highway -eq 'pedestrian' -and $cleanName -match '市场|商场|商业区|商业广场|公园') {
      $rejected.invalidName += 1
      continue
    }
    if ($sourceKind -eq 'street' -and $cleanName -match '^区.+(?:路|街|巷|弄)$') {
      $rejected.invalidName += 1
      continue
    }

    $core = Get-UrbanCore $cleanName $sourceKind
    $parts = Get-UrbanParts $core
    if ($null -eq $parts -or $parts.Count -ne 2) { $rejected.tooShortParts += 1; continue }
    if ($parts[0].Length -lt 1 -or $parts[0].Length -gt 2 -or $parts[1].Length -lt 1 -or $parts[1].Length -gt 2) {
      $rejected.tooShortParts += 1
      continue
    }

    $key = "$core|$($parts[0])|$($parts[1])"
    if (-not $byName.ContainsKey($key)) {
      $byName[$key] = [ordered]@{
        rawName = $cleanName
        coreName = $core
        frequency = 1
        featureCodes = @('OSM:' + $featureKind)
        nameStyle = 'han'
        urbanParts = @($parts[0], $parts[1])
        samplingWeight = 0.05
        sourceRegion = @($source.Region)
        sourceObject = "$($element.type)/$($element.id)"
      }
    } else {
      $existing = $byName[$key]
      if ($cleanName.Length -lt $existing.rawName.Length) { $existing.rawName = $cleanName }
      if ($existing.featureCodes -notcontains ('OSM:' + $featureKind)) { $existing.featureCodes += ('OSM:' + $featureKind) }
      if ($existing.sourceRegion -notcontains $source.Region) { $existing.sourceRegion += $source.Region }
    }
  }
}

$records = @($byName.Values | Sort-Object coreName, rawName)
$randomSample = @($records | ForEach-Object {
  $bytes = [Text.Encoding]::UTF8.GetBytes($_.coreName + '|' + ($_.urbanParts -join '|'))
  $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
  [pscustomobject]@{ hash = $hash; record = $_ }
} | Sort-Object hash | Select-Object -First 100 | ForEach-Object { $_.record })

$partStats = @{}
foreach ($record in $records) {
  foreach ($part in $record.urbanParts) {
    foreach ($char in $part.ToCharArray()) {
      $partStats[[string]$char] = 1 + [int]($partStats[[string]$char])
    }
  }
}

if (-not $AuditOnly) {
  $sourceMetaJson = ConvertTo-Json -InputObject $sourceMetadata.ToArray() -Depth 5 -Compress
  $runtimeRecords = @($records | ForEach-Object {
    [ordered]@{
      rawName = $_.rawName
      coreName = $_.coreName
      frequency = $_.frequency
      nameStyle = $_.nameStyle
      urbanParts = $_.urbanParts
      samplingWeight = $_.samplingWeight
    }
  })
  $recordsJson = ConvertTo-Json -InputObject $runtimeRecords -Depth 8 -Compress
  $scriptText = @"
(function (root) {
  const dataset = root.PlaceNameData?.CN?.urban;
  if (!dataset || !Array.isArray(dataset.records)) throw new Error('CN urban base data must load before the OSM supplement.');
  dataset.records.push(...$recordsJson);
  dataset.meta.supplementalSources = $sourceMetaJson;
  dataset.meta.supplementalSource = 'OpenStreetMap contributors via Overpass API';
  dataset.meta.supplementalLicense = 'Open Database License 1.0 (ODbL)';
  dataset.meta.supplementalSamplingWeight = 0.05;
  dataset.meta.supplementalRecordCount = $($records.Count);
}(window));
"@
  [IO.File]::WriteAllText($outputData, $scriptText, [Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText($qaOutput, (ConvertTo-Json -InputObject $randomSample -Depth 8), [Text.UTF8Encoding]::new($false))
}

$sumWeight = [Math]::Round($records.Count * 0.05, 2)
$hitTerms = @{}
foreach ($term in @('浦', '涌', '濠')) { $hitTerms[$term] = @($records | Where-Object { ($_.rawName + $_.coreName + ($_.urbanParts -join '')) -like "*$term*" }).Count }
Write-Output (ConvertTo-Json -InputObject ([ordered]@{
  sourceElements = $seenElementIds.Count
  uniqueSupplementNames = $records.Count
  effectiveAddedPlaceFrequency = $sumWeight
  rejected = $rejected
  termsInSupplementNames = $hitTerms
  fields = @('rawName','coreName','frequency','featureCodes','nameStyle','urbanParts','samplingWeight','sourceRegion','sourceObject')
  sample = @($randomSample | Select-Object -First 20 | ForEach-Object {
    [ordered]@{
      rawName = $_['rawName']; coreName = $_['coreName']; urbanParts = $_['urbanParts']
      featureCodes = $_['featureCodes']; sourceRegion = $_['sourceRegion']
    }
  })
}) -Depth 8)
