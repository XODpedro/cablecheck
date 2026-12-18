'use strict';
// A small parser for the XML property lists that `ioreg -a` prints. No dependencies.

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e] ?? m;
});

/** ioreg prints negative numbers as unsigned 64-bit values (18446744073709551000 for -616). */
function toInt(text) {
  const t = text.trim();
  try {
    let b = BigInt(t);
    if (b >= 2n ** 63n) b -= 2n ** 64n;
    return Number(b);
  } catch { return Number(t); }
}

function parsePlist(xml) {
  const re = /<(\/?)([A-Za-z]+)(?:\s[^>]*?)?(\s*\/)?>|([^<]+)/g;
  const tokens = [];
  let m;
  const body = String(xml).replace(/<\?xml[^>]*\?>/, '').replace(/<!DOCTYPE[^>]*>/, '').replace(/<!--[\s\S]*?-->/g, '');
  while ((m = re.exec(body))) {
    if (m[4] != null) { if (m[4].trim()) tokens.push({ text: m[4] }); continue; }
    tokens.push({ close: !!m[1], tag: m[2], empty: !!m[3] });
  }
  let i = 0;
  const textUntil = (tag) => {
    let s = '';
    while (i < tokens.length && !(tokens[i].close && tokens[i].tag === tag)) { if (tokens[i].text != null) s += tokens[i].text; i++; }
    i++; // the closing tag
    return unescape(s);
  };
  function value() {
    const t = tokens[i++];
    if (!t || t.close || t.text != null) throw new Error('Bad plist');
    switch (t.tag) {
      case 'plist': { const v = value(); if (tokens[i] && tokens[i].close && tokens[i].tag === 'plist') i++; return v; }
      case 'dict': {
        const o = {};
        if (t.empty) return o;
        while (i < tokens.length && !(tokens[i].close && tokens[i].tag === 'dict')) {
          const k = tokens[i++];
          if (k.tag !== 'key') throw new Error('Expected key');
          const key = k.empty ? '' : textUntil('key');
          o[key] = value();
        }
        i++;
        return o;
      }
      case 'array': {
        const a = [];
        if (t.empty) return a;
        while (i < tokens.length && !(tokens[i].close && tokens[i].tag === 'array')) a.push(value());
        i++;
        return a;
      }
      case 'true': if (!t.empty) i++; return true;
      case 'false': if (!t.empty) i++; return false;
      case 'integer': return t.empty ? 0 : toInt(textUntil('integer'));
      case 'real': return t.empty ? 0 : Number(textUntil('real'));
      case 'string': return t.empty ? '' : textUntil('string');
      case 'date': return t.empty ? '' : textUntil('date');
      case 'data': return t.empty ? '' : textUntil('data').replace(/\s+/g, '');
      default: throw new Error('Unknown plist tag ' + t.tag);
    }
  }
  return value();
}

module.exports = { parsePlist, toInt };
