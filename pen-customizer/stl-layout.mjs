export const templateHash = '5481d858318c490121bd0f7a8df1d6bf074bb62a9c7fbf16aa228d245441586f';
export const templateSize = 71_454_684;

const headerSize = 84;
const triangleSize = 50;
// This range is the isolated Extrude22 insert in the supplied Pen_trial_1.stl.
const firstInsertTriangle = 14024;
const originalInsertTriangles = 2016;
const targetMin = [12.193511962890625, 1.0437774658203125, 2.224005699157715];
const targetMax = [46.2347412109375, 5.4677734375, 7.087601661682129];

export function assemblePen(base, insert) {
  const insertView = new DataView(insert.buffer, insert.byteOffset, insert.byteLength);
  const minimum = [Infinity, Infinity, Infinity];
  const maximum = [-Infinity, -Infinity, -Infinity];
  for (let start = headerSize; start < insert.length; start += triangleSize) {
    for (let vertex = start + 12; vertex < start + 48; vertex += 12) {
      for (let axis = 0; axis < 3; axis++) {
        const value = insertView.getFloat32(vertex + 4 * axis, true);
        if (!Number.isFinite(value)) throw new Error('The engraved insert mesh contains an invalid coordinate.');
        minimum[axis] = Math.min(minimum[axis], value);
        maximum[axis] = Math.max(maximum[axis], value);
      }
    }
  }
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(minimum[axis] - targetMin[axis]) > 0.01 ||
        Math.abs(maximum[axis] - targetMax[axis]) > 0.01) {
      throw new Error('The exported insert no longer matches the position or size of the original insert.');
    }
  }

  const header = Uint8Array.from(base.subarray(0, headerSize));
  const view = new DataView(header.buffer);
  view.setUint32(80, view.getUint32(80, true) - originalInsertTriangles + insertView.getUint32(80, true), true);
  const start = headerSize + firstInsertTriangle * triangleSize;
  const end = start + originalInsertTriangles * triangleSize;
  return [header, base.subarray(headerSize, start), insert.subarray(headerSize), base.subarray(end)];
}
