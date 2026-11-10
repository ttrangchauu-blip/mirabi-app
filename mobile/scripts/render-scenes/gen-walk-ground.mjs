// node gen-walk-ground.mjs <repo>/mobile : writes assets/world/walk/ground-day.webp and ground-night.webp, the meadow that goes on
// under the walk's near land when Khám phá shows it on the whole screen (WalkLandscape's `full`).
// Made from the render itself. The strip of meadow under the road gives the detail (its grass and little flowers): with its slow
// light and its top-to-bottom shading taken out, it is laid down again and again, each time shifted sideways (now and then
// mirrored), its edges blended into the one before, so no band or step shows. That detail sits on a smooth colour which starts as
// the picture's own last rows, column by column (no seam where the land ends), and turns into the meadow's mean colour further
// down, a little darker nearest the camera. Every row wraps round the picture's width, so it tiles as the land does. Day and night
// are laid the same way, so they crossfade in place.
import path from 'node:path';
import sharp from 'sharp';
const [mobile] = process.argv.slice(2);
const dir = path.join(mobile, 'assets/world/walk');
const STRIP = [401, 420]; // the rows of meadow under the road, in the 1260 x 420 pictures
const OVERLAP = 6;
const HEIGHT = 720;
const SETTLE = 90;    // rows over which the picture's own colours turn into the meadow's mean
const SMOOTH = 61;    // how wide (px) the slow light is that is taken out of the detail
const DEEPEN = 0.07;  // a little darker towards the bottom, the meadow nearest the camera

let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const H = STRIP[1] - STRIP[0];
const blocks = [];
for (let y = -OVERLAP; y < HEIGHT; y += H - OVERLAP) blocks.push({ y, dx: Math.floor(random() * 1260), mirror: random() < 0.35 });

/** A row of colours smoothed along x (a box `SMOOTH` wide, wrapping round). */
function smoothRow(row, W) {
  const out = new Float32Array(W * 3), half = SMOOTH >> 1;
  for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let k = -half; k <= half; k++) s += row[(((x + k) % W + W) % W) * 3 + c];
    out[x * 3 + c] = s / SMOOTH;
  }
  return out;
}

for (const time of ['day', 'night']) {
  const { data, info } = await sharp(path.join(dir, `near-${time}.webp`)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const at = (x, y, c) => data[(y * W + x) * 3 + c];
  // The strip's slow colour: by column (over all its rows, smoothed) and by row (its shading from top to bottom).
  const colMean = new Float32Array(W * 3), rowMean = new Float32Array(H * 3), mean = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    const v = at(x, STRIP[0] + y, c);
    colMean[x * 3 + c] += v / H; rowMean[y * 3 + c] += v / W; mean[c] += v / (W * H);
  }
  const slow = smoothRow(colMean, W);
  const detail = (x, y, c) => at(x, STRIP[0] + y, c) - slow[x * 3 + c] - (rowMean[y * 3 + c] - mean[c]);
  // The picture's own last rows, smoothed the same way: where the colour starts.
  const last = new Float32Array(W * 3);
  for (let y = STRIP[1] - 3; y < STRIP[1]; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) last[x * 3 + c] += at(x, y, c) / 3;
  const start = smoothRow(last, W);

  // The detail, laid block after block; rows from -H (the strip's own detail, unshifted, as the picture ends) down to HEIGHT.
  const rows = HEIGHT + H;
  const d = new Float32Array(W * rows * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) d[(y * W + x) * 3 + c] = detail(x, y, c);
  for (const { y: y0, dx, mirror } of blocks) {
    for (let r = 0; r < H; r++) {
      const y = y0 + r + H;
      if (y < 0 || y >= rows) continue;
      const w = r < OVERLAP ? (r + 1) / (OVERLAP + 1) : 1;
      for (let x = 0; x < W; x++) {
        const sx0 = (x + dx) % W, sx = mirror ? W - 1 - sx0 : sx0;
        for (let c = 0; c < 3; c++) { const i = (y * W + x) * 3 + c; d[i] = d[i] * (1 - w) + detail(sx, r, c) * w; }
      }
    }
  }
  const px = Buffer.alloc(W * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y++) {
    const t = Math.min(1, y / SETTLE), ease = t * t * (3 - 2 * t);
    const k = 1 - DEEPEN * (y / HEIGHT);
    for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      const base = start[x * 3 + c] * (1 - ease) + mean[c] * ease;
      px[(y * W + x) * 3 + c] = Math.max(0, Math.min(255, Math.round((base + d[((y + H) * W + x) * 3 + c]) * k)));
    }
  }
  await sharp(px, { raw: { width: W, height: HEIGHT, channels: 3 } }).webp({ quality: 82 }).toFile(path.join(dir, `ground-${time}.webp`));
  console.log('written', `ground-${time}.webp`);
}
