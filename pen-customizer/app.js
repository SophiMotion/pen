import { messages } from './locales.mjs';

const language = document.querySelector('#language');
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
const languageKey = 'perzonalize-pen-language';
let locale = 'en';
let busy = false;
let engraver;
let downloadUrl;
let status;

function setLanguage(value) {
  locale = Object.hasOwn(messages, value) ? value : 'en';
  document.documentElement.lang = locale;
  language.value = locale;
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = messages[locale][element.dataset.i18n];
  }
  render();
}

function fitPreview() {
  preview.style.removeProperty('transform');
  const available = preview.parentElement.clientWidth - 4;
  if (preview.offsetWidth > available) {
    preview.style.transform = `scale(${Math.max(0, available) / preview.offsetWidth})`;
  }
}

function render() {
  const copy = messages[locale];
  const text = input.value.trim();
  const length = Array.from(text).length;
  const tooLong = length > maxCharacters;
  preview.textContent = text;
  count.textContent = `${length} / ${maxCharacters}`;
  count.classList.toggle('over-limit', tooLong);
  input.setCustomValidity(tooLong ? copy.limit : '');
  input.readOnly = busy;
  generate.disabled = busy || tooLong;
  generate.textContent = busy ? copy.generating : copy.generate;
  feedback.textContent = status ? statusMessage(copy) : '';
  if (status?.error) {
    feedback.dataset.error = 'true';
  } else {
    delete feedback.dataset.error;
  }
  fitPreview();
}

function statusMessage(copy) {
  if (status.characters) return copy.font.replace('{characters}', status.characters);
  if (locale === 'en' && status.detail) return status.detail;
  return copy[status.key];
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
      reject(new Error('worker'));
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
  status = { key: 'progress' };
  render();

  try {
    const file = await (localServer ? exportLocally(text) : exportInBrowser(text));
    stlLink.href = file.url;
    stlLink.download = file.filename;
    stlPath.textContent = file.path ?? '';
    stlResult.hidden = false;
    status = { key: localServer ? 'saved' : 'ready' };
  } catch (error) {
    const detail = error.message;
    status = { key: 'error', error: true, detail };
    if (detail === 'worker' || (localServer && detail === 'Failed to fetch')) {
      status = { key: detail === 'worker' ? 'worker' : 'offline', error: true };
    } else if (/^The engraving font does not support |^No installed engraving font supports /.test(detail)) {
      status.characters = detail.match(/U\+[0-9A-F]+/g)?.join(', ');
    }
  } finally {
    busy = false;
    render();
  }
}

input.addEventListener('input', render);
language.addEventListener('change', () => {
  setLanguage(language.value);
  try {
    localStorage.setItem(languageKey, locale);
  } catch {
    // Language switching still works when storage is unavailable.
  }
});
form.addEventListener('submit', event => {
  event.preventDefault();
  if (!generate.disabled) generateStl(input.value.trim());
});
new ResizeObserver(fitPreview).observe(document.querySelector('.plate'));
let savedLanguage;
try {
  savedLanguage = localStorage.getItem(languageKey);
} catch {
  // Use English when storage is unavailable.
}
setLanguage(savedLanguage);
