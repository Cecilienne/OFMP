param(
  [string]$SourceProject = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'outputs/name'),
  [string]$NodeExecutable = 'node',
  [string]$DestinationProject = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'src/name_generator')
)
$ErrorActionPreference = 'Stop'
$culture = [Globalization.CultureInfo]::InvariantCulture
$destination = $DestinationProject
$sourceData = Join-Path $SourceProject 'data'

function Read-AssignedJson([string]$Path, [string]$Marker) {
  $text = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
  $start = $text.IndexOf($Marker, [StringComparison]::Ordinal)
  if ($start -lt 0) { throw "Marker not found in $Path`: $Marker" }
  $start += $Marker.Length
  $end = $text.LastIndexOf(';')
  if ($end -le $start) { throw "JSON assignment is malformed: $Path" }
  $jsonText = $text.Substring($start, $end - $start)
  return ConvertFrom-Json -InputObject $jsonText -NoEnumerate
}

function Add-Count($Map, [string]$Key, [double]$Weight) {
  if ($Map.ContainsKey($Key)) { $Map[$Key] += $Weight } else { $Map[$Key] = $Weight }
}

function Get-CodePoints([string]$Text) {
  $points = [System.Collections.Generic.List[string]]::new()
  for ($index = 0; $index -lt $Text.Length;) {
    $rune = [System.Text.Rune]::GetRuneAt($Text, $index)
    [void]$points.Add($rune.ToString())
    $index += $rune.Utf16SequenceLength
  }
  return ,$points.ToArray()
}

function Encode-CountMap($Map, [int]$KeyLength) {
  $keys = [string[]]@($Map.Keys)
  [Array]::Sort($keys, [StringComparer]::Ordinal)
  $builder = [Text.StringBuilder]::new()
  foreach ($key in $keys) {
    $count = ([double]$Map[$key]).ToString('0.####', $culture)
    [void]$builder.Append($key).Append($count)
  }
  return $builder.ToString()
}

function Encode-ShapeMap($Map, [int]$KeyLength) {
  $keys = [string[]]@($Map.Keys)
  [Array]::Sort($keys, [StringComparer]::Ordinal)
  $builder = [Text.StringBuilder]::new()
  foreach ($key in $keys) {
    $shape = $Map[$key]
    $one = ([double]$shape.one).ToString('0.####', $culture)
    $two = ([double]$shape.two).ToString('0.####', $culture)
    [void]$builder.Append($key).Append($one).Append('/').Append($two).Append(';')
  }
  return $builder.ToString()
}

function Encode-FrontCodedNames($Names) {
  $nameSet = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($name in $Names) { if ($name) { [void]$nameSet.Add([string]$name) } }
  $values = [string[]]::new($nameSet.Count)
  $nameSet.CopyTo($values)
  [Array]::Sort($values, [StringComparer]::Ordinal)
  $alphabet = '0123456789abcdefghijklmnopqrstuvwxyz'
  $previous = ''
  $builder = [Text.StringBuilder]::new()
  foreach ($name in $values) {
    $commonUnits = 0
    $limit = [Math]::Min($previous.Length, $name.Length)
    while ($commonUnits -lt $limit -and $previous[$commonUnits] -ceq $name[$commonUnits]) { $commonUnits += 1 }
    # Keep the cut on a Unicode code point boundary, even for supplementary characters.
    if ($commonUnits -gt 0 -and $commonUnits -lt $previous.Length -and [char]::IsHighSurrogate($previous[$commonUnits - 1])) { $commonUnits -= 1 }
    if ($commonUnits -gt 0 -and $commonUnits -lt $name.Length -and [char]::IsHighSurrogate($name[$commonUnits - 1])) { $commonUnits -= 1 }
    $commonPoints = 0
    for ($index = 0; $index -lt $commonUnits; $index += 1) {
      if ([char]::IsHighSurrogate($previous[$index]) -and $index + 1 -lt $commonUnits -and [char]::IsLowSurrogate($previous[$index + 1])) { $index += 1 }
      $commonPoints += 1
    }
    if ($commonPoints -ge $alphabet.Length) { throw "Blacklist common prefix exceeds packed limit: $name" }
    [void]$builder.Append($alphabet[$commonPoints]).Append($name.Substring($commonUnits)).Append(';')
    $previous = $name
  }
  return $builder.ToString()
}

function New-EmptyPositionModel {
  return @{
    p1=@{}; p2=@{}; s1=@{}; s2=@{}; s3=@{}; f1=@{}; f2=@{}
    one=0.0; two=0.0; names=0; records=0; frequency=0.0
  }
}

function Add-PositionRecord($Model, $Record) {
  $core = [string]$Record.coreName
  $chars = Get-CodePoints $core
  if ($chars.Count -lt 2) { return }
  $frequency = [double]$Record.frequency
  if ($frequency -le 0) { $frequency = 1 }
  $samplingWeight = [double]$Record.samplingWeight
  if ($samplingWeight -le 0) { $samplingWeight = 1 }
  $weight = $frequency * $samplingWeight
  $Model.frequency += $weight
  if ($chars.Count -eq 2) {
    Add-Count $Model.p1 $chars[0] $weight
    Add-Count $Model.s1 $chars[1] $weight
    $Model.one += $weight
  } else {
    Add-Count $Model.p2 ($chars[0] + $chars[1]) $weight
    Add-Count $Model.f1 $chars[0] $weight
    Add-Count $Model.f2 $chars[1] $weight
    Add-Count $Model.s2 $chars[$chars.Count - 1] $weight
    if ($chars.Count -eq 3) { Add-Count $Model.s3 $chars[$chars.Count - 1] $weight }
    $Model.two += $weight
  }
  $Model.names += 1
}

function Convert-PositionModel($Model) {
  return [ordered]@{
    p1=(Encode-CountMap $Model.p1 1); p2=(Encode-CountMap $Model.p2 2)
    s1=(Encode-CountMap $Model.s1 1); s2=(Encode-CountMap $Model.s2 1)
    s3=(Encode-CountMap $Model.s3 1)
    f1=(Encode-CountMap $Model.f1 1); f2=(Encode-CountMap $Model.f2 1)
    one=$Model.one; two=$Model.two; names=$Model.names; records=$Model.records
    frequency=$Model.frequency
  }
}

function New-ModelFromStatistics($Statistics, [int]$RecordCount, [int]$NameCount, [double]$Frequency) {
  $model = New-EmptyPositionModel
  foreach ($row in $Statistics.prefix1) { $model.p1[[string]$row[0]] = [double]$row[1]; $model.one += [double]$row[1] }
  foreach ($row in $Statistics.prefix2) { $model.p2[[string]$row[0]] = [double]$row[1]; $model.two += [double]$row[1] }
  foreach ($row in $Statistics.suffix1) { $model.s1[[string]$row[0]] = [double]$row[1] }
  foreach ($row in $Statistics.suffix2) { $model.s2[[string]$row[0]] = [double]$row[1] }
  foreach ($row in $Statistics.suffixFromThreeCharacterNames) { $model.s3[[string]$row[0]] = [double]$row[1] }
  foreach ($row in $Statistics.firstPositionLong) { $model.f1[[string]$row[0]] = [double]$row[1] }
  foreach ($row in $Statistics.secondPositionLong) { $model.f2[[string]$row[0]] = [double]$row[1] }
  $model.records = $RecordCount; $model.names = $NameCount; $model.frequency = $Frequency
  return Convert-PositionModel $model
}

function Get-CategoryData([string]$Country, [string]$Category) {
  $path = Join-Path $sourceData "$($Country.ToLowerInvariant())-$Category.js"
  $marker = '["' + $Country + '"]["' + $Category + '"]='
  return Read-AssignedJson $path $marker
}

function New-CompactStandardCategory([string]$Country, [string]$Category, $Dataset) {
  $eligible = @($Dataset.records | Where-Object { $_.samplingEligible -ne $false -and -not ($Country -eq 'CN' -and $Category -eq 'urban' -and $_.nameStyle -eq 'regional') })
  $styleNames = if ($Country -eq 'CN') { @($eligible | ForEach-Object { $_.nameStyle } | Sort-Object -Unique) } else { @('default') }
  $styles = [ordered]@{}
  foreach ($style in $styleNames) {
    $styleRecords = if ($Country -eq 'CN') { @($eligible | Where-Object { $_.nameStyle -eq $style }) } else { $eligible }
    $frequency = if ($Country -eq 'CN') { [double]$Dataset.meta.stylePlaceFrequency.$style } else { [double]$Dataset.meta.samplingPlaceFrequency }
    $stats = $Dataset.statisticsByStyle.$style
    $model = New-ModelFromStatistics $stats $styleRecords.Count $styleRecords.Count $frequency
    $styles[$style] = $model
  }
  $aggregate = New-ModelFromStatistics $Dataset.statistics $eligible.Count $eligible.Count ([double]$Dataset.meta.samplingPlaceFrequency)
  $historical = [ordered]@{}
  foreach ($style in @('han','regional')) {
    $entries = $Dataset.historicalNovelCharactersByStyle.$style
    if ($entries) { $historical[$style] = (@($entries | ForEach-Object { [string]$_[0] }) -join '') }
  }
  $compact = [ordered]@{ version=1; kind='position'; aggregate=$aggregate; styles=$styles; historicalCharacters=$historical }
  $meta = [ordered]@{
    country=$Country; category=$Category; source=$Dataset.meta.source; license=$Dataset.meta.license
    snapshotDate=$Dataset.meta.snapshotDate; recordCount=$eligible.Count; placeFrequency=[double]$Dataset.meta.samplingPlaceFrequency
    compactFormat='position-counts-v1'
  }
  return [ordered]@{meta=$meta;compactModel=$compact}
}

function New-UrbanCompactCategory($BaseDataset, $SupplementRecords, $AdminNames, [bool]$HasOsmSupplement) {
  $records = @($BaseDataset.records + $SupplementRecords | Where-Object {
    $_.samplingEligible -ne $false -and $_.nameStyle -ne 'regional'
  })
  $position = New-EmptyPositionModel
  $seenNames = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  $left1=@{}; $left2=@{}; $right1=@{}; $right2=@{}; $shape1=@{}; $shape2=@{}
  foreach ($record in $records) {
    $raw = [string]$record.rawName; $core = [string]$record.coreName; $style = [string]$record.nameStyle
    if (-not $raw -or -not $core) { continue }
    $identity = "$raw`u{0000}$core`u{0000}$style"
    if (-not $seenNames.Add($identity)) { continue }
    Add-PositionRecord $position $record
    $position.records += 1
    if (-not $record.urbanParts -or $record.urbanParts.Count -ne 2) { continue }
    $left = [string]$record.urbanParts[0]; $right = [string]$record.urbanParts[1]
    $leftLength = (Get-CodePoints $left).Count; $rightLength = (Get-CodePoints $right).Count
    if ($leftLength -lt 1 -or $leftLength -gt 2 -or $rightLength -lt 1 -or $rightLength -gt 2) { continue }
    if ($AdminNames.Contains($left) -or $AdminNames.Contains($right)) { continue }
    $samplingWeight = [double]$record.samplingWeight; if ($samplingWeight -le 0) { $samplingWeight = 1 }
    $frequency = [double]$record.frequency; if ($frequency -le 0) { $frequency = 1 }
    $partWeight = $frequency * $samplingWeight
    if ($leftLength -eq 1) { Add-Count $left1 $left $partWeight } else { Add-Count $left2 $left $partWeight }
    if ($rightLength -eq 1) { Add-Count $right1 $right $partWeight } else { Add-Count $right2 $right $partWeight }
    $shapeMap = if ($rightLength -eq 1) { $shape1 } else { $shape2 }
    if (-not $shapeMap.ContainsKey($right)) { $shapeMap[$right] = @{one=0.0;two=0.0} }
    if ($leftLength -eq 1) { $shapeMap[$right].one += $samplingWeight } else { $shapeMap[$right].two += $samplingWeight }
  }
  $model = Convert-PositionModel $position
  $model.left1 = Encode-CountMap $left1 1; $model.left2 = Encode-CountMap $left2 2
  $model.right1 = Encode-CountMap $right1 1; $model.right2 = Encode-CountMap $right2 2
  $model.shape1 = Encode-ShapeMap $shape1 1; $model.shape2 = Encode-ShapeMap $shape2 2
  $compact = [ordered]@{version=1;kind='urban-parts';styles=[ordered]@{han=$model};historicalCharacters=[ordered]@{}}
  $frequency = [Math]::Round($position.frequency, 4)
  $urbanSource = if ($HasOsmSupplement) { 'GeoNames + OpenStreetMap contributors' } else { 'GeoNames' }
  $urbanLicense = if ($HasOsmSupplement) { 'GeoNames CC BY 4.0; OSM ODbL 1.0' } else { 'GeoNames CC BY 4.0' }
  return [ordered]@{
    meta=[ordered]@{country='CN';category='urban';source=$urbanSource;license=$urbanLicense;recordCount=$position.records;placeFrequency=$frequency;compactFormat='position-counts-v1'}
    compactModel=$compact
  }
}

function Write-CategoryScript([string]$Country, [string]$Category, $PackedDataset) {
  $json = ConvertTo-Json -InputObject $PackedDataset -Depth 20 -Compress
  $countryJson = ConvertTo-Json -InputObject $Country -Compress
  $categoryJson = ConvertTo-Json -InputObject $Category -Compress
  $script = "window.PlaceNameData=window.PlaceNameData||{};window.PlaceNameData[$countryJson]=window.PlaceNameData[$countryJson]||{};window.PlaceNameData[$countryJson][$categoryJson]=$json;"
  $path = Join-Path (Join-Path $destination 'data') "$($Country.ToLowerInvariant())-$Category.js"
  [IO.File]::WriteAllText($path, $script, [Text.UTF8Encoding]::new($false))
}

$blacklistFile = Join-Path $sourceData 'blacklist.js'
$blacklist = Read-AssignedJson $blacklistFile 'window.PlaceNameData.blacklists='
$cnAdmin = Get-CategoryData 'CN' 'admin'
$adminNames = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
foreach ($record in $cnAdmin.records) {
  if ($record.samplingEligible -eq $false) { continue }
  [void]$adminNames.Add([string]$record.rawName)
  [void]$adminNames.Add([string]$record.coreName)
}
$supplementPath = Join-Path $sourceData 'cn-urban-osm-south.js'
$hasOsmSupplement = Test-Path -LiteralPath $supplementPath
$supplementRecords = @()
if ($hasOsmSupplement) {
  $supplementText = Get-Content -LiteralPath $supplementPath -Raw -Encoding UTF8
  $supplementMatch = [regex]::Match($supplementText, 'dataset\.records\.push\(\.\.\.(\[.*\])\);', [Text.RegularExpressions.RegexOptions]::Singleline)
  if (-not $supplementMatch.Success) { throw 'Could not read the CN urban OSM supplement.' }
  $supplementRecords = ConvertFrom-Json -InputObject $supplementMatch.Groups[1].Value -NoEnumerate
}
$urbanBase = Get-CategoryData 'CN' 'urban'
$urbanPacked = New-UrbanCompactCategory $urbanBase $supplementRecords $adminNames $hasOsmSupplement
Write-CategoryScript 'CN' 'urban' $urbanPacked

foreach ($country in @('CN','JP')) {
  $categories = if ($country -eq 'CN') { @('admin','town') } else { @('admin','town','urban') }
  foreach ($category in $categories) {
    $dataset = if ($country -eq 'CN' -and $category -eq 'admin') { $cnAdmin } else { Get-CategoryData $country $category }
    $packed = New-CompactStandardCategory $country $category $dataset
    Write-CategoryScript $country $category $packed
  }
}

$latinPacker = Join-Path $PSScriptRoot 'pack-latin-data.js'
& $NodeExecutable $latinPacker $sourceData (Join-Path $destination 'data')
if ($LASTEXITCODE -ne 0) { throw "Latin data packing failed with exit code $LASTEXITCODE." }

$packedBlacklists = [ordered]@{
  CN=(Encode-FrontCodedNames $blacklist.CN)
  JP=(Encode-FrontCodedNames $blacklist.JP)
  derived=[ordered]@{
    CN=(Encode-FrontCodedNames $blacklist.derived.CN)
    JP=(Encode-FrontCodedNames $blacklist.derived.JP)
  }
  admin=[ordered]@{
    CN=(Encode-FrontCodedNames $adminNames)
  }
}
$blacklistScript = 'window.PlaceNameData=window.PlaceNameData||{};window.PlaceNameData.blacklists=' + (ConvertTo-Json -InputObject $packedBlacklists -Depth 10 -Compress) + ';'
[IO.File]::WriteAllText((Join-Path (Join-Path $destination 'data') 'blacklist.js'), $blacklistScript, [Text.UTF8Encoding]::new($false))

$summary = Get-ChildItem (Join-Path $destination 'data') -File | Measure-Object -Property Length -Sum
[pscustomobject]@{
  compactDataFiles=(Get-ChildItem (Join-Path $destination 'data') -File).Count
  compactDataBytes=$summary.Sum
  compactDataMiB=[Math]::Round($summary.Sum / 1MB, 2)
  townSourceRecords=(Get-CategoryData 'CN' 'town').meta.recordCount
  blacklistCNNames=$blacklist.CN.Count
  blacklistJPNames=$blacklist.JP.Count
  osmSupplementRecords=$supplementRecords.Count
} | ConvertTo-Json -Compress

