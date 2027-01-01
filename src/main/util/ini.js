'use strict';

/**
 * Line-preserving INI reader/writer.
 *
 * The document keeps every original line so that comments, blank lines and
 * ordering survive a round trip. Values may be quoted (Qt style, as used by
 * Prism Launcher / MultiMC instance.cfg): `"a=b \"c\""`.
 */

function splitLines(text) {
  return String(text).split(/\r?\n/);
}

function detectNewline(text) {
  return String(text).includes('\r\n') ? '\r\n' : '\n';
}

function parseIni(text) {
  const lines = splitLines(text);
  let section = null;
  const doc = { lines: [], newline: detectNewline(text), trailingNewline: /\n$/.test(String(text)) };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      section = trimmed.slice(1, -1);
      doc.lines.push({ type: 'section', raw, section });
      continue;
    }
    const eq = raw.indexOf('=');
    if (eq > 0 && !trimmed.startsWith(';') && !trimmed.startsWith('#')) {
      const key = raw.slice(0, eq).trim();
      const value = raw.slice(eq + 1);
      doc.lines.push({ type: 'kv', raw, section, key, value: unquote(value) });
      continue;
    }
    doc.lines.push({ type: 'other', raw, section });
  }
  return doc;
}

function unquote(value) {
  const v = String(value).replace(/^\s+/, '').replace(/\s+$/, '');
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v
      .slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  return v;
}

/** Quotes a value the way Qt's INI writer would. */
function quoteValue(value, { force = false } = {}) {
  const s = String(value == null ? '' : value);
  const needsQuotes =
    force ||
    s === '' ||
    /^\s|\s$/.test(s) ||
    /[=;"#[\]\\]/.test(s) ||
    /[\r\n\t]/.test(s);
  if (!needsQuotes) return s;
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
}

function findLine(doc, section, key) {
  const lowerKey = String(key).toLowerCase();
  for (let i = 0; i < doc.lines.length; i++) {
    const line = doc.lines[i];
    if (line.type !== 'kv') continue;
    if ((line.section || null) !== (section || null)) continue;
    if (line.key.toLowerCase() === lowerKey) return i;
  }
  return -1;
}

/** Returns the value for `key` in `section`, or null when it does not exist. */
function getValue(doc, section, key) {
  const idx = findLine(doc, section, key);
  return idx >= 0 ? doc.lines[idx].value : null;
}

function hasSection(doc, section) {
  return doc.lines.some((l) => l.type === 'section' && l.section === section);
}

/**
 * Sets a value, updating the existing line when present and otherwise
 * appending it to the end of the section (creating the section if needed).
 * Returns true when the document changed.
 */
function setValue(doc, section, key, value, options = {}) {
  const encoded = quoteValue(value, options);
  const idx = findLine(doc, section, key);
  if (idx >= 0) {
    const line = doc.lines[idx];
    const nextRaw = `${line.key}=${encoded}`;
    if (nextRaw === line.raw) return false;
    line.raw = nextRaw;
    line.value = String(value);
    return true;
  }

  const newLine = { type: 'kv', raw: `${key}=${encoded}`, section: section || null, key, value: String(value) };

  if (section && !hasSection(doc, section)) {
    doc.lines.push({ type: 'other', raw: '', section: null });
    doc.lines.push({ type: 'section', raw: `[${section}]`, section });
    doc.lines.push(newLine);
    return true;
  }

  // Insert after the last line that belongs to the section.
  let insertAt = -1;
  for (let i = 0; i < doc.lines.length; i++) {
    const line = doc.lines[i];
    if (line.type === 'section') {
      if (line.section === section) insertAt = i;
      else if (insertAt >= 0) break;
    } else if (line.type === 'kv' && (line.section || null) === (section || null)) {
      insertAt = i;
    }
  }
  if (insertAt < 0) {
    doc.lines.push(newLine);
  } else {
    doc.lines.splice(insertAt + 1, 0, newLine);
  }
  return true;
}

function removeKey(doc, section, key) {
  const idx = findLine(doc, section, key);
  if (idx < 0) return false;
  doc.lines.splice(idx, 1);
  return true;
}

function serializeIni(doc, newline) {
  const nl = newline || doc.newline || '\n';
  let out = doc.lines.map((l) => l.raw).join(nl);
  if (doc.trailingNewline && !out.endsWith(nl)) out += nl;
  return out;
}

/**
 * Converts the document to a plain object.
 * With `sectionFilter` the result is the key/value map of that section;
 * without it every section becomes a property of the returned object.
 */
function toObject(doc, sectionFilter) {
  if (sectionFilter !== undefined) {
    const result = {};
    for (const line of doc.lines) {
      if (line.type !== 'kv') continue;
      if ((line.section || null) !== (sectionFilter || null)) continue;
      result[line.key] = line.value;
    }
    return result;
  }
  const result = {};
  for (const line of doc.lines) {
    if (line.type !== 'kv' || !line.section) continue;
    if (!result[line.section]) result[line.section] = {};
    result[line.section][line.key] = line.value;
  }
  return result;
}

module.exports = {
  parseIni,
  serializeIni,
  detectNewline,
  getValue,
  setValue,
  removeKey,
  hasSection,
  findLine,
  toObject,
  unquote,
  quoteValue,
};
