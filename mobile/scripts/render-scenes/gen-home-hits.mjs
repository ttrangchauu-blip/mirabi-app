// node gen-home-hits.mjs <repo>/mobile : writes src/screens/room/homeHits.ts, where each thing of Nhà của Pet really is in its pictures, for
// picking it up while decorating. Run it after gen-home-plates.mjs (it reads the boxes that file wrote, and the pictures it names).
// A picture is the thing (opaque) and its own shadow (black, see-through): only the opaque pixels count, so a tap on the shadow is a tap
// on the floor. The box is in canvas units around the item's anchor, unflipped and untilted, like `box` in room-art.json.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
const [mobile] = process.argv.slice(2);
const plates = fs.readFileSync(path.join(mobile, 'src/screens/room/homePlates.ts'), 'utf8');
const items = plates.slice(plates.indexOf('HOME_ITEMS'), plates.indexOf('HOME_WALLS'));
const OPAQUE = 200;

async function solid(file, [bx, by, bw, bh]) {
  const { data, info } = await sharp(path.join(mobile, 'assets/world/home', file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let x0 = info.width, y0 = info.height, x1 = -1, y1 = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (data[(y * info.width + x) * 4 + 3] < OPAQUE) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const sx = bw / info.width, sy = bh / info.height;
  return [bx + x0 * sx, by + y0 * sy, bx + (x1 + 1) * sx, by + (y1 + 1) * sy];
}

const out = [];
for (const m of items.matchAll(/^ {2}(\w+): \{ anchor: \[([\d.]+),([\d.]+)\]([\s\S]*?)\n {2}\} \},/gm)) {
  const [, id, ax, ay, body] = m;
  let hit = null;
  for (const p of body.matchAll(/home\/([^']+\.webp)'\), box: \[([\d.,]+)\]/g)) {
    const b = await solid(p[1], p[2].split(',').map(Number));
    if (b) hit = hit ? [Math.min(hit[0], b[0]), Math.min(hit[1], b[1]), Math.max(hit[2], b[2]), Math.max(hit[3], b[3])] : b;
  }
  if (!hit) continue;
  const rel = [Math.floor(hit[0] - ax), Math.floor(hit[1] - ay), Math.ceil(hit[2] - ax), Math.ceil(hit[3] - ay)];
  out.push(`  ${id}: ${JSON.stringify(rel)},`);
}
const src = `// Written by scripts/render-scenes/gen-home-hits.mjs from the pictures of homePlates.ts: where each thing of Nhà của Pet is drawn, its own
// shadow left out, in canvas units around its anchor (unflipped, untilted), for picking it up while decorating.
import type { Box } from '../../room/art';

export const HOME_HITS: Record<string, Box> = {
${out.join('\n')}
};
`;
fs.writeFileSync(path.join(mobile, 'src/screens/room/homeHits.ts'), src.replaceAll('\n', '\r\n'));
console.log('written', out.length, 'items');
