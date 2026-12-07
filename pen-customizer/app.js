const input = document.querySelector('#engraving');
const preview = document.querySelector('#preview-text');
const count = document.querySelector('#count');
const feedback = document.querySelector('#feedback');
const form = document.querySelector('#engraving-form');
const generate = document.querySelector('#download-stl');
const stlResult = document.querySelector('#stl-result');
const stlLink = document.querySelector('#stl-link');
const stlPath = document.querySelector('#stl-path');
const maxCharacters = 32;
const localServer = location.hostname === '127.0.0.1' && location.port === '4173';
let busy = false;
let engraver;
let downloadUrl;

function fitPreview() {
  preview.style.removeProperty('transform');
  const available = preview.parentElement.clientWidth - 4;
  if (preview.offsetWidth > available) {
    preview.style.transform = `scale(${Math.max(0, available) / preview.offsetWidth})`;
  }
}

function render() {
  const text = input.value.trim();
  const length = Array.from(text).length;
  const tooLong = length > maxCharacters;
  preview.textContent = text;
  count.textContent = `${length} / ${maxCharacters}`;
  count.classList.toggle('over-limit', tooLong);
  input.setCustomValidity(tooLong ? `Use up to ${maxCharacters} characters.` : '');
  input.readOnly = busy;
  generate.disabled = busy || tooLong;
  generate.textContent = busy ? 'Generating…' : 'Generate pen STL';
  fitPreview();
}

async function exportLocally(text) {
  const response = await fetch('/api/stl', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ text }),
  });
  const file = await response.json();
  if (!response.ok) throw new Error(file.error);
  return file;
}

function exportInBrowser(text) {
  engraver ??= new Worker(new URL('./browser-engraver.mjs', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    engraver.onerror = () => {
      engraver.terminate();
      engraver = undefined;
      reject(new Error('Could not load the browser engraver. Reload the page and try again.'));
    };
    engraver.onmessage = ({ data: file }) => {
      if (file.error) {
        reject(new Error(file.error));
        return;
      }
      downloadUrl = URL.createObjectURL(file.blob);
      resolve({ url: downloadUrl, filename: file.filename });
    };
    engraver.postMessage(text);
  });
}

async function generateStl(text) {
  busy = true;
  stlResult.hidden = true;
  if (downloadUrl) {
    URL.revokeObjectURL(downloadUrl);
    downloadUrl = undefined;
  }
  feedback.textContent = 'Generating the personalized pen STL.';
  delete feedback.dataset.error;
  render();

  try {
    const file = await (localServer ? exportLocally(text) : exportInBrowser(text));
    stlLink.href = file.url;
    stlLink.download = file.filename;
    stlPath.textContent = file.path ?? '';
    stlResult.hidden = false;
    feedback.textContent = localServer
      ? 'STL saved. Open this file in your slicer or download a copy.'
      : 'STL ready to download. Import it into your slicer in millimeters.';
  } catch (error) {
    feedback.dataset.error = 'true';
    feedback.textContent = localServer && error.message === 'Failed to fetch'
      ? 'The local workbench server is unavailable.'
      : error.message;
  } finally {
    busy = false;
    render();
  }
}

input.addEventListener('input', render);
form.addEventListener('submit', event => {
  event.preventDefault();
  if (!generate.disabled) generateStl(input.value.trim());
});
new ResizeObserver(fitPreview).observe(document.querySelector('.plate'));
render();
