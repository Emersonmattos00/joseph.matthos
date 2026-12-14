// js/lrc-parser.js
// Parseia LRC padrão e enhanced (com timestamps por palavra)
export function parseLRC(text) {
  const lines = [];
  const meta = {};
  const reMeta = /^\[(ti|ar|al|by|offset|re|ve):([^\]]*)\]/i;
  const reTime = /\[(\d{2}):(\d{2})\.(\d{2,3})\]/g;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const mm = line.match(reMeta);
    if (mm && !/^\[(\d{2}):/.test(line)) {
      meta[mm[1].toLowerCase()] = mm[2].trim();
      continue;
    }
    const times = [];
    let m;
    reTime.lastIndex = 0;
    while ((m = reTime.exec(line)) !== null) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const frac = m[3].length === 2 ? parseInt(m[3], 10) / 100 : parseInt(m[3], 10) / 1000;
      times.push(min * 60 + sec + frac);
    }
    if (!times.length) continue;
    const content = line.replace(reTime, '').trim();
    for (const t of times) lines.push({ time: t, text: content });
  }
  lines.sort((a, b) => a.time - b.time);
  const offset = meta.offset ? Number(meta.offset) / 1000 : 0;
  if (offset) lines.forEach(l => l.time += offset);
  return { meta, lines };
}
