const illegalFilenameCharacters = /[<>:"/\\|?*\p{C}\p{Zl}\p{Zp}]/gu;
const reservedWindowsName = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/iu;

export function filenameStem(text) {
  const name = text.replace(illegalFilenameCharacters, '_');
  return reservedWindowsName.test(name.split('.')[0].trimEnd()) ? `_${name}` : name;
}

export function engravingFilenameStem(text) {
  return text ? filenameStem(text) : 'Unengraved Pen';
}
