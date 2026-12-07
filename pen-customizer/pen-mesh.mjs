import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';

const headerSize = 84;
const triangleSize = 50;
// This range is the isolated Extrude22 insert in the supplied Pen_trial_1.stl.
const firstInsertTriangle = 14024;
const originalInsertTriangles = 2016;
const templateHash = '5481d858318c490121bd0f7a8df1d6bf074bb62a9c7fbf16aa228d245441586f';
const targetMin = [12.193511962890625, 1.0437774658203125, 2.224005699157715];
const targetMax = [46.2347412109375, 5.4677734375, 7.087601661682129];
const penTemplatePath = new URL('../Pen_trial_1.stl', import.meta.url);
const archivedTemplatePath = new URL('../Pen_trial_1.stl.gz', import.meta.url);
const decompress = promisify(gunzip);

export async function loadPenTemplate() {
  let source = penTemplatePath;
  let base;
  try {
    base = await readFile(source);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    source = archivedTemplatePath;
    base = await decompress(await readFile(source), { maxOutputLength: 71_454_684 });
  }
  if (createHash('sha256').update(base).digest('hex') !== templateHash) {
    throw new Error('The supplied Pen_trial_1.stl template has changed. Restore the original template before exporting.');
  }
  return { data: base, source };
}

export function assemblePen(base, insert) {
  const minimum = [Infinity, Infinity, Infinity];
  const maximum = [-Infinity, -Infinity, -Infinity];
  for (let start = headerSize; start < insert.length; start += triangleSize) {
    for (let vertex = start + 12; vertex < start + 48; vertex += 12) {
      for (let axis = 0; axis < 3; axis++) {
        const value = insert.readFloatLE(vertex + 4 * axis);
        if (!Number.isFinite(value)) throw new Error('The engraved insert mesh contains an invalid coordinate.');
        minimum[axis] = Math.min(minimum[axis], value);
        maximum[axis] = Math.max(maximum[axis], value);
      }
    }
  }
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(minimum[axis] - targetMin[axis]) > 0.01 ||
        Math.abs(maximum[axis] - targetMax[axis]) > 0.01) {
      throw new Error('The exported insert no longer matches the position or size of the insert in Pen_trial_1.stl.');
    }
  }

  const header = Buffer.from(base.subarray(0, headerSize));
  header.writeUInt32LE(base.readUInt32LE(80) - originalInsertTriangles + insert.readUInt32LE(80), 80);
  const start = headerSize + firstInsertTriangle * triangleSize;
  const end = start + originalInsertTriangles * triangleSize;
  return [header, base.subarray(headerSize, start), insert.subarray(headerSize), base.subarray(end)];
}
