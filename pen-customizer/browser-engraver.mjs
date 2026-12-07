import { assemblePen, templateHash, templateSize } from './stl-layout.mjs';
import { engravingFilenameStem } from './file-names.mjs';

const templateUrl = new URL('../Pen_trial_1.stl.gz', import.meta.url);
const blankUrl = new URL('./blank-insert.json', import.meta.url);
const fontUrl = new URL('./vendor/noto/NotoSansCJKsc-Regular.otf', import.meta.url);
let template;
let blank;
let kernel;
let font;

async function getAsset(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url.pathname.split('/').at(-1)}.`);
  return response;
}

async function loadTemplate() {
  const response = await getAsset(templateUrl);
  const contents = response.body.pipeThrough(new DecompressionStream('gzip'));
  const bytes = await new Response(contents).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
  if (bytes.byteLength !== templateSize || hash !== templateHash) {
    throw new Error('The pen template does not match the original mesh.');
  }
  return new Uint8Array(bytes);
}

async function loadFont() {
  const [{ default: opentype }, response] = await Promise.all([
    import('./vendor/opentype/dist/opentype.module.js'),
    getAsset(fontUrl),
  ]);
  return opentype.parse(await response.arrayBuffer());
}

async function loadKernel() {
  const { default: createManifold } = await import('./vendor/manifold/manifold.js');
  const wasm = await createManifold();
  wasm.setup();
  return wasm;
}

function textCommands(text, typeface) {
  const cap = typeface.charToGlyph('H').getBoundingBox();
  const size = 2 * typeface.unitsPerEm / (cap.y2 - cap.y1);
  let position = 0;
  let previous;
  const commands = [];
  for (const character of text.normalize('NFC')) {
    const glyph = typeface.charToGlyph(character);
    if (!glyph.index) {
      const point = character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
      throw new Error(`The engraving font does not support U+${point}.`);
    }
    if (previous) position += typeface.getKerningValue(previous, glyph) * size / typeface.unitsPerEm;
    commands.push(...glyph.getPath(position, 0, size).commands);
    position += glyph.advanceWidth * size / typeface.unitsPerEm;
    previous = glyph;
  }
  return commands;
}

function sampleCurve(points) {
  const distance = points.slice(1).reduce((length, p, i) =>
    length + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
  const steps = Math.max(2, Math.ceil(distance / 0.08));
  return Array.from({ length: steps }, (_, step) => {
    const t = (step + 1) / steps;
    let row = points;
    while (row.length > 1) {
      row = row.slice(1).map((p, i) => [
        row[i][0] * (1 - t) + p[0] * t,
        row[i][1] * (1 - t) + p[1] * t,
      ]);
    }
    return row[0];
  });
}

function glyphContours(commands) {
  const contours = [];
  let contour = [];
  const finish = () => {
    if (contour.length >= 3) contours.push(contour);
    contour = [];
  };
  for (const command of commands) {
    const end = [command.x, -command.y];
    switch (command.type) {
      case 'M': finish(); contour.push(end); break;
      case 'L': contour.push(end); break;
      case 'Q':
        contour.push(...sampleCurve([contour.at(-1), [command.x1, -command.y1], end]));
        break;
      case 'C':
        contour.push(...sampleCurve([contour.at(-1), [command.x1, -command.y1], [command.x2, -command.y2], end]));
        break;
      case 'Z': finish(); break;
    }
  }
  finish();

  const points = contours.flat();
  if (!points.length) throw new Error('The inscription must contain visible characters.');
  const bounds = [0, 1].map(axis => points.reduce(
    ([min, max], point) => [Math.min(min, point[axis]), Math.max(max, point[axis])],
    [Infinity, -Infinity],
  ));
  const [[left, right], [bottom, top]] = bounds;
  const width = right - left;
  const height = top - bottom;
  if (!width || !height) throw new Error('The inscription must contain visible characters.');
  const scale = Math.min(1, 25 / width, 3.4 / height);
  const center = [(left + right) / 2, (bottom + top) / 2];
  return contours.map(ring => ring.map(point => point.map((n, axis) => (n - center[axis]) * scale)));
}

function encodeInsert(vertices, triangles, stride, frame) {
  const stl = new Uint8Array(84 + triangles.length / 3 * 50);
  const view = new DataView(stl.buffer);
  view.setUint32(80, triangles.length / 3, true);

  function worldPoint(index) {
    const start = index * stride;
    return [0, 1, 2].map(axis => frame.axes.reduce((sum, basis, i) =>
      sum + basis[axis] * (vertices[start + i] + frame.origin[i]), 0));
  }

  for (let face = 0; face < triangles.length; face += 3) {
    const points = [0, 1, 2].map(i => worldPoint(triangles[face + i]));
    const a = points[1].map((v, axis) => v - points[0][axis]);
    const b = points[2].map((v, axis) => v - points[0][axis]);
    const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const scale = Math.hypot(...cross) || 1;
    const offset = 84 + face / 3 * 50;
    [...cross.map(n => n / scale), ...points.flat()].forEach((n, i) =>
      view.setFloat32(offset + 4 * i, n, true));
  }
  return stl;
}

function engrave(frame, contours, wasm) {
  const { CrossSection, Manifold, Mesh } = wasm;
  const objects = [];
  try {
    const solid = new Manifold(new Mesh({
      numProp: 3,
      vertProperties: new Float32Array(frame.vertices),
      triVerts: new Uint32Array(frame.triangles),
    }));
    objects.push(solid);
    if (solid.status() !== 'NoError') throw new Error('The original insert could not be loaded.');
    const shape = new CrossSection(contours, 'NonZero');
    objects.push(shape);
    if (shape.isEmpty()) throw new Error('The inscription must contain visible characters.');
    const extrusion = shape.extrude(0.7);
    objects.push(extrusion);
    const cutter = extrusion.translate(0, 0, -0.5);
    objects.push(cutter);
    const result = solid.subtract(cutter);
    objects.push(result);
    const removed = solid.volume() - result.volume();
    if (result.status() !== 'NoError' || !(removed > 0.02 && removed < 60)) {
      throw new Error('The engraving did not produce a closed insert. Try different text.');
    }
    const mesh = result.getMesh();
    return encodeInsert(mesh.vertProperties, mesh.triVerts, mesh.numProp, frame);
  } finally {
    for (const object of objects.reverse()) object.delete();
  }
}

async function generate(text) {
  template ??= await loadTemplate();
  let segments = [template];
  if (text !== '2027 Bob') {
    blank ??= await (await getAsset(blankUrl)).json();
    let insert;
    if (text) {
      [font, kernel] = await Promise.all([font ?? loadFont(), kernel ?? loadKernel()]);
      insert = engrave(blank, glyphContours(textCommands(text, font)), kernel);
    } else {
      insert = encodeInsert(blank.vertices, blank.triangles, 3, blank);
    }
    segments = assemblePen(template, insert);
  }
  return {
    filename: `${engravingFilenameStem(text)}.stl`,
    blob: new Blob(segments, { type: 'model/stl' }),
  };
}

self.onmessage = async ({ data: text }) => {
  try {
    self.postMessage(await generate(text));
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
