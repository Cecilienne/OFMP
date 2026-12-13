import { Zlib } from '../../../assets/vendor/fflate/fflate.js';

const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

function pngChunk(type, data) {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(encoder.encode(type), 4);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < bytes.length - 4; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  view.setUint32(bytes.length - 4, (crc ^ 0xffffffff) >>> 0);
  return bytes;
}

export async function renderRasterTiles(svg, width, height, visit, { bandHeight = 1536, tileWidth = 4096, background } = {}) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw Error('当前环境无法创建此尺寸的画布');
  try {
    for (let y = 0; y < height; y += bandHeight) {
      const h = Math.min(bandHeight, height - y);
      canvas.height = h;
      for (let x = 0; x < width; x += tileWidth) {
        const w = Math.min(tileWidth, width - x);
        canvas.width = w;
        // Crop in output-pixel coordinates so every tile retains the same
        // projection, stroke scale, label layout and pattern origin.
        const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${svg}</svg>`;
        const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
        try {
          const image = await new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(Error('当前环境无法编码此尺寸的图片'));
            image.src = url;
          });
          if (background) {
            context.fillStyle = background;
            context.fillRect(0, 0, w, h);
          }
          context.drawImage(image, 0, 0, w, h);
          if (context.isContextLost?.()) throw Error('当前环境无法创建此尺寸的画布');
          await visit(canvas, context, x, y, w, h);
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    }
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export async function encodeMapPNG(svg, width, height, { background, tileWidth, onBand } = {}) {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 6; // RGBA, eight bits per channel.
  const chunks = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), pngChunk('IHDR', header)];
  const stream = new Zlib({ level: 3 }, (bytes) => {
    if (bytes.length) chunks.push(pngChunk('IDAT', bytes));
  });
  const stride = width * 4 + 1;
  const bandHeight = Math.max(1, Math.min(1536, Math.floor((40 * 1024 ** 2) / stride)));
  let rows;
  await renderRasterTiles(svg, width, height, (_canvas, context, x, y, w, h) => {
    if (x === 0) rows = new Uint8Array(stride * h);
    const pixels = context.getImageData(0, 0, w, h).data;
    for (let row = 0; row < h; row++)
      rows.set(pixels.subarray(row * w * 4, (row + 1) * w * 4), row * stride + x * 4 + 1);
    if (x + w !== width) return;
    for (let row = 0; row < h; row++) {
      const start = row * stride;
      rows[start] = 1; // PNG Sub filter. Apply after stitching the full row.
      for (let i = start + stride - 1; i > start + 4; i--) rows[i] -= rows[i - 4];
    }
    stream.push(rows, y + h === height);
    rows = null;
    return onBand?.((y + h) / height);
  }, { bandHeight, tileWidth, background });
  chunks.push(pngChunk('IEND', new Uint8Array(0)));
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
