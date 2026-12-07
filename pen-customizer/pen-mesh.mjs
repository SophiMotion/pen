import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { templateHash, templateSize } from './stl-layout.mjs';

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
    base = await decompress(await readFile(source), { maxOutputLength: templateSize });
  }
  if (createHash('sha256').update(base).digest('hex') !== templateHash) {
    throw new Error('The supplied Pen_trial_1.stl template has changed. Restore the original template before exporting.');
  }
  return { data: base, source };
}

