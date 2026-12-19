import { allNodes } from "../geometry/rings.js";
import { styleContext, restoreStyleContext } from "../model/style-context.js";
import { HistoryAssetStore, assetDigest } from './history-asset-store.js';
import { normalizePlanetRoadMetrics } from '../../planet/road-metrics.js';

function sourceStamp(feature, ref) {
  const { nodes, holes, ...metadata } = feature;
  return JSON.stringify([
    ref?.x,
    ref?.y,
    ref?.width,
    ref?.height,
    ref?.rotation,
    ref?.shearX,
    ref?.shearY,
    ref?.flipX,
    ref?.flipY,
    metadata,
  ]);
}

// Compact history is canonically written with the project id first. Debug
// bookkeeping must not parse a hundred-megabyte atlas on the UI thread.
export function historyProjectId(value) {
  if (value?.__ofmp_history) return `ref:${value.__ofmp_history.slice(0, 8)}`;
  if (typeof value !== "string") return "invalid";
  const id = /"id"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(value.slice(0, 1024));
  if (!id) return "invalid";
  try {
    return JSON.parse(id[1]);
  } catch {
    return "invalid";
  }
}

function compactStringAssets(raw, intern) {
  if (raw.length < 2050) return raw;
  const chunks = [];
  let copied = 0;
  // Long user strings can still occur outside the explicitly compacted
  // feature fields.  Scan only quotes that can begin JSON values; object
  // keys account for a large fraction of quotes in coordinate-heavy states
  // and can never be assets.  This keeps the fallback safe while avoiding a
  // full escape check for every key name.
  const valueQuote = (from) => {
    for (let i = from - 1; i >= 0 && from - i <= 16; i--) {
      const c = raw[i];
      if (/\s/.test(c)) continue;
      return c === ':' || c === '[' || c === ',';
    }
    return false;
  };
  for (let start = raw.indexOf('"'); start >= 0;) {
    if (!valueQuote(start)) {
      start = raw.indexOf('"', start + 1);
      continue;
    }
    let end = raw.indexOf('"', start + 1);
    while (raw[end - 1] === '\\') {
      let slash = end - 2;
      while (raw[slash] === '\\') slash--;
      if ((end - slash) % 2 === 1) break;
      end = raw.indexOf('"', end + 1);
    }
    if (end < 0) throw Error('历史记录字符串无效');
    if (end - start > 2049 && raw[end + 1] !== ':') {
      const value = JSON.parse(raw.slice(start, end + 1));
      if (value.length >= 2048) {
        chunks.push(raw.slice(copied, start), JSON.stringify({ __ofmp_asset: intern(value) }));
        copied = end + 1;
      }
    }
    start = raw.indexOf('"', end + 1);
  }
  return copied ? (chunks.push(raw.slice(copied)), chunks.join('')) : raw;
}

// Imported geometry is shared by undo states until transferred to a working layer.
export class HistoryCodec {
  constructor() {
    this.assets = new HistoryAssetStore();
    this.byValue = new Map();
    this.byDigest = new Map();
    this.compactQueue = new Set();
    this.compactScheduled = false;
    this.compactGeneration = 0;
    this.compactWorker = null;
    this.sent = new Set();
    this.svgCache = new WeakMap();
    this.parsedSVG = new Map();
    this.parsedSVGBytes = 0;
    this.styleBaselines = new WeakMap();
    this.nodeBuckets = new Map();
    this.nodeBlocks = [];
    this.nodeOwner = null;
    this.parsedNodes = new Map();
    this.parsedNodeBytes = 0;
    this.chains = new WeakMap();
    this.parsedChains = new Map();
    this.parsedChainBytes = 0;
  }

  intern(value) {
    let id = this.byValue.get(value);
    if (!id) {
      const existing=this.byDigest.size?(this.byDigest.get(assetDigest(value))||[]):[];
      id=existing.find(candidate=>this.assets.get(candidate)===value);
      if(id)return id;
      id = crypto.randomUUID();
      this.byValue.set(value, id);
      this.assets.set(id, value);
    }
    return id;
  }

  compactGeometry(projectNodes, projectFeatures, projectReferences) {
    const regularNodes = new Set();
    // Only the presence of source geometry matters here. Building a union
    // of every imported node id merely to read Set.size retained hundreds of
    // thousands of redundant entries in large geographic histories.
    if (
      !projectFeatures.some(
        (feature) =>
          feature.extensions?.svgSource &&
          (feature.nodes.length || feature.holes?.some((ring) => ring.length)),
      )
    )
      return null;
    const references = new Map(projectReferences.map((r) => [r.id, r]));
    const features = projectFeatures.map((f) => {
      if (!f.extensions?.svgSource) {
        for (const id of allNodes(f)) regularNodes.add(id);
        return f;
      }
      const ref = references.get(f.extensions.svgSource.refId);
      const stamp = sourceStamp(f, ref);
      let cached = this.svgCache.get(f);
      if (
        !cached ||
        cached.stamp !== stamp ||
        cached.nodes !== f.nodes ||
        cached.holes !== f.holes
      ) {
        const nodes = {};
        for (const id of f.nodes) nodes[id] = projectNodes[id];
        for (const ring of f.holes || [])
          for (const id of ring) nodes[id] = projectNodes[id];
        // Restoration appends immutable node-id chains after the metadata.
        // Canonicalize that order here too; otherwise the first undo creates
        // another multi-megabyte asset for identical source geometry.
        const { nodes: chain, holes, ...metadata } = f;
        const source = {
          ...metadata,
          nodes: chain,
          ...(holes ? { holes } : {}),
        };
        const asset = this.intern(JSON.stringify({ feature: source, nodes }));
        cached = { stamp, nodes: f.nodes, holes: f.holes, asset };
        this.svgCache.set(f, cached);
      }
      return { __ofmp_svg: cached.asset };
    });
    const nodes = {};
    for (const id of regularNodes)
      if (projectNodes[id]) nodes[id] = projectNodes[id];
    return { nodes, features };
  }

  capture(project, {pointOnly=false,appendOnly=false,styleFeatureIds=null,nodeIds=null,geometryFeatureIds=null,planetReferenceOnly=false}={}) {
    const configs={},configPointers={};
    const pack = value => compactStringAssets(JSON.stringify(value), string => this.intern(string));
    const config = (value,threshold=0,key=null) => {
      if(!value||typeof value!=='object')return value;
      if(key){
        configPointers[key]=value;
        // Point/text edits leave style and engineering tables unchanged.
        // Drawing can still update the remembered defaults for that point.
        if (fast && key !== 'defaults' && previous.configPointers?.[key] === value)
          return configs[key] = previous.configs[key];
      }
      const raw=JSON.stringify(value);
      const encoded=raw.length>=threshold?{__ofmp_config:this.intern(raw)}:value;
      if(key)configs[key]=encoded;
      return encoded;
    };
    const previous=this.lastCapture,
      additions=appendOnly&&previous?.project===project?project.features.filter(f=>!previous.features.has(f)):null,
      append=!!additions&&project.features.length-additions.length===previous.featureCount&&additions.every(f=>!f.extensions?.svgSource),
      styleOnly=styleFeatureIds && previous?.project===project && project.features.length===previous.featureCount &&
        project.features.every(f=>previous.features.has(f)) ? new Set(styleFeatureIds) : null,
      geometryOnly=geometryFeatureIds && nodeIds && previous?.project===project && project.features.length===previous.featureCount &&
        project.features.every(f=>previous.features.has(f)) ? new Set(geometryFeatureIds) : null,
      fast=(pointOnly&&previous?.project===project&&project.features.every(f=>f.geometry==='point'||previous.features.has(f)))||append||styleOnly||geometryOnly,
      reuseFeature = (f) => previous.features.has(f) && (append || (geometryOnly ? !geometryOnly.has(f.id) : styleOnly ? !styleOnly.has(f.id) : f.geometry !== 'point')),
      pointIds=new Set(project.features.filter(f=>f.geometry==='point'&&!f.extensions?.svgSource).flatMap(f=>f.nodes)),
      changedIds=geometryOnly?nodeIds:append?new Set(additions.flatMap(allNodes)):styleOnly?new Set():fast?new Set([...previous.pointIds,...pointIds]):null;
    if (globalThis.__ofmpFillPerformanceProbe)
      (globalThis.__ofmpHistoryCaptureTimings ??= []).push({ geometryOnly: !!geometryOnly, nodeIds: nodeIds?.size, fast: !!fast });
    let geometry;
    if(fast){
      const nodes=previous.regularNodes;
      if(nodes!==project.nodes){
        if(append){for(const id of changedIds)if(project.nodes[id])nodes[id]=project.nodes[id];}
        else if(geometryOnly){for(const id of nodeIds){if(Object.hasOwn(project.nodes,id))nodes[id]=project.nodes[id];else delete nodes[id];}}
        else if(!styleOnly){for(const id of previous.pointIds)if(!pointIds.has(id))delete nodes[id];for(const id of pointIds)if(project.nodes[id])nodes[id]=project.nodes[id];}
      }
      geometry={nodes,features:project.features.map(f=>reuseFeature(f)?previous.features.get(f):f)};
    }else geometry = this.compactGeometry(
      project.nodes,
      project.features,
      project.references,
    );
    let compact = geometry ? { ...project, ...geometry } : project;
    const context = styleContext(project);
    if (context) {
      let asset = this.styleBaselines.get(context.styles);
      if (!asset) {
        asset = this.intern(JSON.stringify(context.styles));
        this.styleBaselines.set(context.styles, asset);
      }
      compact = {
        ...compact,
        extensions: {
          ...compact.extensions,
          __ofmpStyleContext: {
            baseline: { __ofmp_config: asset },
            basePaintOverrides: context.basePaintOverrides,
          },
        },
      };
    }
    const atlas = project.extensions?.planetAtlas;
    let atlasCapture;
    if (atlas) {
      const cached = previous?.atlasCapture;
      if (planetReferenceOnly && cached?.atlas === atlas && cached.revision === atlas.geometryRevision) {
        atlasCapture = cached;
      } else {
        const entries = Object.entries(atlas.features);
        const imported = this.compactGeometry(atlas.nodes, entries.map(([, feature]) => feature), Object.values(atlas.references));
        const features = imported ? Object.fromEntries(entries.map(([id], i) => [id, imported.features[i]])) : atlas.features;
        const geometry = {
          features,
          nodes: config(imported?.nodes || atlas.nodes),
          nativeNodes: config(atlas.nativeNodes),
          nodeUse: config(atlas.nodeUse),
        };
        atlasCapture = { atlas, revision: atlas.geometryRevision, geometry, packedFeatures: pack(features) };
      }
      const encoded = { ...atlas, ...atlasCapture.geometry };
      // Spatial tables and node-use counts are data, but do not need the
      // expensive per-scalar JSON replacer. Immutable content-addressed blobs
      // also stop unchanged indexes being copied into every history state.
      for (const key of [
        "tiles",
        "fineTiles",
        "wide",
        "wideFine",
      ])
        if (encoded[key] && typeof encoded[key] === "object")
          encoded[key] = {
            __ofmp_config: this.intern(JSON.stringify(encoded[key])),
          };
      compact = {
        ...compact,
        extensions: { ...compact.extensions, planetAtlas: encoded },
      };
    }
    compact = {
      ...compact,
      nodes: this.compactNodes(compact.nodes, project.id,nodeIds || changedIds),
      features: compact.features.map((f,i) =>
        fast && reuseFeature(project.features[i])
          ? previous.features.get(project.features[i])
          : f.__ofmp_svg
          ? f
          : {
              ...f,
              nodes: this.compactChain(f.nodes),
              ...(f.holes
                ? { holes: f.holes.map((r) => this.compactChain(r)) }
                : {}),
              // The default line style is repeated on many medium-size
              // features. Intern it before the snapshot reaches the JSON
              // writer; this keeps the compact chain budget below the
              // session-history threshold without changing restored data.
              ...(f.style?{style:config(f.style,128)}:{}),
              ...(f.properties?{properties:config(f.properties,128)}:{}),
              ...(f.extensions?{extensions:config(f.extensions,512)}:{}),
            },
      ),
    };
    compact = {
      ...compact,
      styles: config(compact.styles,0,'styles'),
      defaults: config(compact.defaults,0,'defaults'),
      // Reference payloads are immutable strings. Intern the original value
      // before JSON encoding, rather than escaping, scanning and decoding
      // several megabytes of identical SVG/image data on every edit.
      references: compact.references.map(reference=>Object.fromEntries(Object.entries(reference).map(([key,value])=>[
        key,typeof value==='string'&&value.length>=2048?{__ofmp_asset:this.intern(value)}:value,
      ]))),
      extensions: {
        ...compact.extensions,
        stylePolicies: config(compact.extensions?.stylePolicies,0,'policies'),
        ...(compact.extensions?.facilityScatter
          ? { facilityScatter: config(compact.extensions.facilityScatter, 2048) }
          : {}),
        ...(compact.extensions?.engineeringGuides?{engineeringGuides:config(compact.extensions.engineeringGuides,0,'guides')}:{}),
        ...(compact.extensions?.engineeringRouteIndex?{engineeringRouteIndex:config(compact.extensions.engineeringRouteIndex,0,'routes')}:{}),
        display: {
          ...compact.extensions?.display,
          styleRanges: config(compact.extensions?.display?.styleRanges,0,'ranges'),
        },
      },
    };
    const { features, ...header } = compact;
    const serialized = new WeakMap();
    const records = features.map(feature => {
      const raw = fast && previous.serialized.get(feature) || pack(feature);
      serialized.set(feature, raw);
      return raw;
    });
    this.lastCapture = { project, pointIds, configs, configPointers, serialized, atlasCapture,
      featureCount: project.features.length, regularNodes: geometry?.nodes || project.nodes,
      features: new WeakMap(project.features.map((f, i) => [f, features[i]])) };
    let encodedHeader;
    if (atlasCapture) {
      // Keep features inline for the disk history index, while reusing their
      // serialized representation when only a basemap changes.
      const { extensions, ...base } = header;
      const { planetAtlas: archive, ...otherExtensions } = extensions;
      const { features: archivedFeatures, ...atlasHeader } = archive;
      const encodedAtlas = pack(atlasHeader).slice(0, -1) + ',"features":' + atlasCapture.packedFeatures + '}';
      const encodedExtensions = pack(otherExtensions).slice(0, -1) + ',"planetAtlas":' + encodedAtlas + '}';
      encodedHeader = pack({ id: project.id, ...base }).slice(0, -1) + ',"extensions":' + encodedExtensions;
    } else encodedHeader = pack({ id: project.id, ...header }).slice(0, -1);
    return encodedHeader + ',"features":[' + records.join(',') + ']}';
  }

  restore(data) {
    // Expand reserved, single-field reference objects before parsing. A JSON
    // reviver otherwise visits every x/y coordinate and scalar in a large map.
    // Quotes inside user strings are escaped, so these object tokens cannot
    // match marker-looking text inside names, SVG markup or other string data.
    const expanded = data.replace(
      /\{\s*"(__ofmp_config|__ofmp_asset)"\s*:\s*"([^"\\]+)"\s*\}/g,
      (_, kind, id) => {
        if (!this.assets.has(id))
          throw Error(
            kind === "__ofmp_config"
              ? "历史记录缺少样式配置"
              : "历史记录缺少素材",
          );
        const value = this.assets.get(id);
        return kind === "__ofmp_config" ? value : JSON.stringify(value);
      },
    );
    const project = JSON.parse(expanded);
    if (project.nodes?.__ofmp_node_blocks)
      project.nodes = this.restoreNodes(project.nodes.__ofmp_node_blocks);
    const context = project.extensions?.__ofmpStyleContext;
    if (context) {
      delete project.extensions.__ofmpStyleContext;
      restoreStyleContext(project, {
        styles: context.baseline,
        basePaintOverrides: context.basePaintOverrides,
      });
    }
    project.features = this.restoreGeometry(
      project.features,
      project.nodes,
      project.references,
    );
    const atlas = project.extensions?.planetAtlas;
    if (atlas) {
      const entries = Object.entries(atlas.features),
        features = this.restoreGeometry(
          entries.map(([, feature]) => feature),
          atlas.nodes,
          Object.values(atlas.references),
        );
      atlas.features = Object.fromEntries(
        entries.map(([id], i) => [id, features[i]]),
      );
      normalizePlanetRoadMetrics(project);
    }
    return project;
  }

  compactNodes(nodes, owner,changedIds=null) {
    if (this.nodeOwner !== owner) {
      this.nodeOwner = owner;
      this.nodeBuckets.clear();
      this.nodeBlocks = [];
    }
    const bucketOf = id => {
      let bucket = this.nodeBuckets.get(id);
      if (bucket === undefined) {
        let hash = 2166136261;
        for (let i = 0; i < id.length; i++)
          hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
        bucket = hash & 255;
        this.nodeBuckets.set(id, bucket);
      }
      return bucket;
    };
    const buckets = new Map();
    if (changedIds && this.nodeBlocks.length) {
      for (const id of changedIds) {
        const bucket = bucketOf(id);
        if (!buckets.has(bucket)) {
          const block = {};
          for (const key of this.nodeBlocks[bucket]?.keys || [])
            if (Object.hasOwn(nodes, key)) block[key] = nodes[key];
          buckets.set(bucket, block);
        }
        const block = buckets.get(bucket);
        if (Object.hasOwn(nodes, id)) block[id] = nodes[id];
        else delete block[id];
      }
    } else {
      const keys = Object.keys(nodes);
      if (keys.length < 2000) { this.nodeBlocks = []; return nodes; }
      for (const id of keys) {
        const bucket = bucketOf(id);
        if (!buckets.has(bucket)) buckets.set(bucket, {});
        buckets.get(bucket)[id] = nodes[id];
      }
      // A full capture must also clear buckets emptied by deletions.
      for (let i = 0; i < this.nodeBlocks.length; i++)
        if (!buckets.has(i)) this.nodeBlocks[i] = null;
    }
    for (const [bucket, block] of buckets) {
      const keys = Object.keys(block);
      if (!keys.length) { this.nodeBlocks[bucket] = null; continue; }
      // Let V8 encode numeric coordinates directly. Building and comparing
      // four JS scalars per node cost hundreds of ms on the complete map.
      // Serialized content also detects in-place edits and extra fields.
      const raw = JSON.stringify(block), previous = this.nodeBlocks[bucket];
      if (raw !== previous?.raw)
        this.nodeBlocks[bucket] = { keys, raw, id: this.intern(raw) };
    }
    return { __ofmp_node_blocks: this.nodeBlocks.filter(Boolean).map(block => block.id) };
  }

  restoreNodes(ids) {
    const nodes = {};
    for (const id of ids) {
      const raw = this.assets.get(id);
      if (raw === undefined) throw Error("历史记录缺少节点数据");
      let block = this.parsedNodes.get(id);
      if (!block) {
        const values = JSON.parse(raw), keys = Object.keys(values);
        let other;
        for (const key of keys) {
          const q = values[key];
          if (!q || typeof q !== "object" || Array.isArray(q) ||
              Object.keys(q).length !== 2 || !Object.hasOwn(q, "x") || !Object.hasOwn(q, "y")) {
            (other ??= new Set()).add(key);
          }
        }
        block = { values, keys, other };
        while (
          this.parsedNodeBytes + raw.length > 32 * 1024 * 1024 &&
          this.parsedNodes.size
        ) {
          const first = this.parsedNodes.keys().next().value;
          this.parsedNodeBytes -= this.assets.get(first).length;
          this.parsedNodes.delete(first);
        }
        if (raw.length < 32 * 1024 * 1024) {
          this.parsedNodes.set(id, block);
          this.parsedNodeBytes += raw.length;
        }
      }
      for (const key of block.keys) {
        const q = block.values[key];
        nodes[key] = block.other?.has(key) ? structuredClone(q) : { x: q.x, y: q.y };
      }
    }
    return nodes;
  }

  restoreGeometry(features, projectNodes, references = []) {
    const byId = new Map((references || []).map((r) => [r.id, r]));
    return features.map((f) => {
      if (!f.__ofmp_svg) {
        if (f.nodes?.__ofmp_chain)
          f.nodes = this.restoreChain(f.nodes.__ofmp_chain);
        if (f.holes)
          f.holes = f.holes.map((r) =>
            r.__ofmp_chain ? this.restoreChain(r.__ofmp_chain) : r,
          );
        return f;
      }
      const raw = this.assets.get(f.__ofmp_svg);
      if (raw === undefined) throw Error("历史记录缺少 SVG 几何");
      let payload = this.parsedSVG.get(f.__ofmp_svg);
      if (!payload) {
        payload = JSON.parse(raw);
        if (raw.length < 64 * 1024 * 1024) {
          while (
            this.parsedSVGBytes + raw.length > 64 * 1024 * 1024 &&
            this.parsedSVG.size
          ) {
            const oldest = this.parsedSVG.keys().next().value;
            this.parsedSVGBytes -= this.assets.get(oldest)?.length || 0;
            this.parsedSVG.delete(oldest);
          }
          this.parsedSVG.set(f.__ofmp_svg, payload);
          this.parsedSVGBytes += raw.length;
        }
      }
      for (const [id, q] of Object.entries(payload.nodes)) {
        if (!Object.hasOwn(projectNodes, id)) projectNodes[id] = q;
      }
      // The source geometry is immutable until materializeSVG makes an editable
      // copy. Reuse its node-id arrays across undo states so the source spatial
      // tree can also be reused instead of rebuilding 100k+ nodes on each undo.
      const { nodes, holes, ...metadata } = payload.feature;
      const feature = structuredClone(metadata);
      feature.nodes = nodes;
      if (holes) feature.holes = holes;
      this.svgCache.set(feature, {
        stamp: sourceStamp(
          feature,
          byId.get(feature.extensions?.svgSource?.refId),
        ),
        nodes,
        holes,
        asset: f.__ofmp_svg,
      });
      return feature;
    });
  }

  compactChain(ids) {
    if (!Array.isArray(ids) || ids.length < 32) return ids;
    let cached = this.chains.get(ids);
    if (
      !cached ||
      cached.values.length !== ids.length ||
      ids.some((id, i) => id !== cached.values[i])
    ) {
      cached = { values: ids.slice(), id: this.intern(JSON.stringify(ids)) };
      this.chains.set(ids, cached);
    }
    return { __ofmp_chain: cached.id };
  }

  restoreChain(id) {
    const raw = this.assets.get(id);
    if (raw === undefined) throw Error("历史记录缺少节点序列");
    let values = this.parsedChains.get(id);
    if (!values) {
      values = JSON.parse(raw);
      while (
        this.parsedChainBytes + raw.length > 16 * 1024 * 1024 &&
        this.parsedChains.size
      ) {
        const first = this.parsedChains.keys().next().value;
        this.parsedChainBytes -= this.assets.get(first).length;
        this.parsedChains.delete(first);
      }
      if (raw.length <= 16 * 1024 * 1024) {
        this.parsedChains.set(id, values);
        this.parsedChainBytes += raw.length;
      }
    }
    const ids = values.slice();
    this.chains.set(ids, { values, id });
    return ids;
  }

  import(assets) {
    for (const [id, value] of Object.entries(assets || {})) {
      this.assets.set(id, value);
      this.byValue.set(value, id);
      this.sent.add(id);
      this.compactQueue.add(id);
    }
    this.scheduleCompaction();
  }

  unsent() {
    return Object.fromEntries(
      [...this.assets.keys()].filter(id=>!this.sent.has(id)).map(id=>[id,this.assets.get(id)]),
    );
  }

  assetIds() {
    return [...this.assets.keys()];
  }

  acknowledge(ids) {
    ids.forEach((id) => this.sent.add(id));
    for(const id of ids)this.compactQueue.add(id);
    this.scheduleCompaction();
  }

  compactAcknowledged() {
    for(const id of this.compactQueue)this.compactAsset(id);
    this.compactQueue.clear();
  }
  compactAsset(id){
    const text=this.assets.compact(id);if(!text)return;
    this.indexCompactedAsset(id,text,assetDigest(text));
  }
  indexCompactedAsset(id,text,key){
    const ids=this.byDigest.get(key)||[];
    if(!ids.includes(id))ids.push(id);this.byDigest.set(key,ids);
    if(this.byValue.get(text)===id)this.byValue.delete(text);
  }
  async compactAssetInBackground(id) {
    const text=Map.prototype.get.call(this.assets,id);
    if(typeof text!=='string'||text.length<8192)return;
    if(typeof Worker!=='function'||this.compactWorkerFailed){this.compactAsset(id);return;}
    const generation=this.compactGeneration;
    try {
      const worker=this.compactWorker ||= new Worker(new URL('./history-compact-worker.js',import.meta.url),{type:'module'});
      const result=await new Promise(resolve=>{
        this.compactPendingFinish=()=>resolve(null);
        worker.onmessage=({data})=>resolve(data.id===id?data:null);
        worker.onerror=()=>resolve(null);
        worker.postMessage({id,text});
      });
      if(generation!==this.compactGeneration)return;
      this.compactPendingFinish=null;
      if(!result||result.error){
        worker.terminate();this.compactWorker=null;this.compactWorkerFailed=true;
        this.compactAsset(id);return;
      }
      // A read, reset or explicit synchronous compaction may have happened
      // while this job ran. Commit only to the exact string that was sent.
      if(Map.prototype.get.call(this.assets,id)===text&&result.bytes.length<text.length){
        this.assets.set(id,{bytes:result.bytes,characters:text.length});
        this.indexCompactedAsset(id,text,result.key);
      }
    } catch {
      if(generation===this.compactGeneration){
        this.compactWorker?.terminate();this.compactWorker=null;this.compactPendingFinish=null;
        this.compactWorkerFailed=true;this.compactAsset(id);
      }
    }
  }
  scheduleCompaction() {
    if(this.compactScheduled||!this.compactQueue.size)return;
    this.compactScheduled=true;
    const generation=this.compactGeneration;
    const run=async()=>{if(generation!==this.compactGeneration)return;const id=this.compactQueue.values().next().value;
      if(id!==undefined){this.compactQueue.delete(id);await this.compactAssetInBackground(id);}
      if(generation!==this.compactGeneration)return;
      this.compactScheduled=false;
      this.scheduleCompaction();};
    if(typeof requestIdleCallback==='function')requestIdleCallback(run,{timeout:3000});
    else setTimeout(run,0).unref?.();
  }

  reset() {
    this.compactGeneration++;
    this.compactWorker?.terminate();this.compactWorker=null;
    this.compactPendingFinish?.();this.compactPendingFinish=null;
    this.compactScheduled=false;
    this.compactWorkerFailed=false;
    this.lastCapture=null;
    this.assets.clear();
    this.byValue.clear();
    this.byDigest.clear();
    this.compactQueue.clear();
    this.sent.clear();
    this.svgCache = new WeakMap();
    this.styleBaselines = new WeakMap();
    this.parsedSVG.clear();
    this.parsedSVGBytes = 0;
    this.nodeBuckets.clear();
    this.nodeBlocks = [];
    this.nodeOwner = null;
    this.parsedNodes.clear();
    this.parsedNodeBytes = 0;
    this.chains = new WeakMap();
    this.parsedChains.clear();
    this.parsedChainBytes = 0;
  }

  stats() {
    return this.assets.stats();
  }
}
