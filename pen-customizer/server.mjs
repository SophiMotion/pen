import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdir, mkdtemp, readFile, rm, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assemblePen, loadPenTemplate } from './pen-mesh.mjs';

const host = '127.0.0.1';
const port = 4173;
const origin = `http://${host}:${port}`;
const runFile = promisify(execFile);
const blender = process.env.PEN_BLENDER_EXE ||
  join(process.env.ProgramFiles || 'C:/Program Files', 'Blender Foundation', 'Blender 5.0', 'blender.exe');
const meshScript = fileURLToPath(new URL('engrave-mesh.py', import.meta.url));
const outputFolder = fileURLToPath(new URL('../stl-exports/', import.meta.url));
const illegalFilenameCharacters = /[<>:"/\\|?*\p{C}\p{Zl}\p{Zp}]/gu;
const reservedWindowsName = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/iu;
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/profabx.png', ['profabx.png', 'image/png']],
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function getEngravingText(req) {
  if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') {
    throw new RequestError(403, 'Generate files from the local Perzonalize Pen page.');
  }
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk;
    if (body.length > 2048) throw new RequestError(413, 'The request was too large.');
  }
  let parameters;
  try {
    parameters = JSON.parse(body);
  } catch {
    throw new RequestError(400, 'The request was not valid JSON.');
  }
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters) ||
      ('text' in parameters && typeof parameters.text !== 'string')) {
    throw new RequestError(400, 'Engraving text must be a string when provided.');
  }
  const text = (parameters.text ?? '').trim();
  if (Array.from(text).length > 32 || /[\p{C}\p{Zl}\p{Zp}]/u.test(text)) {
    throw new RequestError(400, 'Use one line of engraving text, up to 32 characters.');
  }
  return text;
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function filenameStem(text) {
  const name = text.replace(illegalFilenameCharacters, '_');
  return reservedWindowsName.test(name.split('.')[0].trimEnd()) ? `_${name}` : name;
}

function encodeFilename(filename) {
  return encodeURIComponent(filename).replace(/[!'()*]/g, char =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function getDownloadName(encodedName) {
  let name;
  try {
    name = decodeURIComponent(encodedName);
  } catch {
    throw new RequestError(404, 'That STL file was not found.');
  }
  const stem = name.slice(0, -4);
  if (!name.endsWith('.stl') || !stem || stem.length > 96 || filenameStem(stem) !== stem) {
    throw new RequestError(404, 'That STL file was not found.');
  }
  return name;
}

async function sendStl(res, filename) {
  const filePath = join(outputFolder, filename);
  const file = await stat(filePath).catch(error => {
    if (error.code === 'ENOENT') throw new RequestError(404, 'That STL file was not found.');
    throw error;
  });
  if (!file.isFile()) throw new RequestError(404, 'That STL file was not found.');
  const fallback = filename.replace(/[^A-Za-z0-9 ._-]/gu, '_');
  res.writeHead(200, {
    'Content-Type': 'model/stl',
    'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encodeFilename(filename)}`,
    'Content-Length': file.size,
  });
  await pipeline(createReadStream(filePath), res);
}

async function saveStl(segments, stem) {
  await mkdir(outputFolder, { recursive: true });
  const staging = await mkdtemp(join(outputFolder, '.working-'));
  const stagePath = join(staging, 'pen.stl');
  try {
    await pipeline(Readable.from(segments), createWriteStream(stagePath, { flags: 'wx' }));
    for (let version = 1; ; version++) {
      const filename = `${stem}${version === 1 ? '' : `-${version}`}.stl`;
      try {
        await link(stagePath, join(outputFolder, filename));
        return filename;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
  } finally {
    await rm(stagePath, { force: true });
    await rmdir(staging);
  }
}

async function engraveInsert(text, templateSource) {
  const folder = await mkdtemp(join(tmpdir(), 'pen-workbench-'));
  const exportPath = join(folder, 'insert.stl');
  try {
    try {
      await runFile(blender, [
        '--background', '--factory-startup', '--python-exit-code', '1', '--python', meshScript,
        '--', fileURLToPath(templateSource), exportPath, text,
      ], { windowsHide: true, timeout: 30000 });
    } catch (error) {
      const detail = error.stdout?.match(/^PEN_ERROR:(.+)$/m)?.[1];
      throw new RequestError(422, detail || 'Could not generate the engraving. Check that Blender 5.0 is available and try again.');
    }
    const insert = await readFile(exportPath);
    if (insert.length < 134 || insert.length !== 84 + insert.readUInt32LE(80) * 50) {
      throw new RequestError(502, 'The engraver did not produce a complete STL insert.');
    }
    return insert;
  } finally {
    await rm(exportPath, { force: true });
    await rmdir(folder);
  }
}

async function generateStl(text) {
  let template;
  try {
    template = await loadPenTemplate();
  } catch (error) {
    throw new RequestError(409, error.code === 'ENOENT'
      ? 'Keep Pen_trial_1.stl.gz or Pen_trial_1.stl beside the pen-customizer folder.'
      : error.message);
  }

  let segments = [template.data];
  if (text !== '2027 Bob') {
    const insert = await engraveInsert(text, template.source);
    try {
      segments = assemblePen(template.data, insert);
    } catch (error) {
      throw new RequestError(409, error.message);
    }
  }
  return saveStl(segments, text ? filenameStem(text) : 'Unengraved Pen');
}

let busy = false;
createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  try {
    if (req.headers.host !== `${host}:${port}`) throw new RequestError(403, 'Use the local Perzonalize Pen address.');

    const download = req.method === 'GET' && /^\/exports\/([^/?#]+)$/.exec(req.url);
    if (download) {
      await sendStl(res, getDownloadName(download[1]));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/stl') {
      const text = await getEngravingText(req);
      if (busy) throw new RequestError(409, 'Another STL is being generated. Please try again in a moment.');
      busy = true;
      let filename;
      try {
        filename = await generateStl(text);
      } finally {
        busy = false;
      }
      if (req.headers.accept === 'application/json') {
        sendJson(res, 201, {
          filename,
          path: join(outputFolder, filename),
          url: `/exports/${encodeFilename(filename)}`,
        });
      } else {
        await sendStl(res, filename);
      }
      return;
    }
    const asset = assets.get(req.url);
    if (!asset || req.method !== 'GET') throw new RequestError(404, 'Page not found.');
    const [path, type] = asset;
    const content = await readFile(new URL(path, import.meta.url));
    res.writeHead(200, { 'Content-Type': type });
    res.end(content);
  } catch (error) {
    if (res.headersSent || res.destroyed) {
      res.destroy();
      return;
    }
    if (error instanceof RequestError) {
      sendJson(res, error.status, { error: error.message });
    } else {
      console.error(error);
      sendJson(res, 500, { error: 'The workbench could not save or open the STL file.' });
    }
  }
}).listen(port, host, () => console.log(`Perzonalize Pen is ready at ${origin}`));
