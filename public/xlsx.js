// Small Excel reader and writer, so the organiser page needs no outside library.
const enc = new TextEncoder();
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b) => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

function zip(files) {
  const parts = []; const dir = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name); const d = enc.encode(text); const crc = crc32(d);
    const head = (sig, extra) => {
      const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0;
      const w2 = (x) => { v.setUint16(o, x, true); o += 2; }; const w4 = (x) => { v.setUint32(o, x, true); o += 4; };
      w4(sig); if (extra) w2(20);
      w2(20); w2(0x800); w2(0); w2(0); w2(0x21); w4(crc); w4(d.length); w4(d.length); w2(n.length); w2(0);
      if (extra) { w2(0); w2(0); w2(0); w4(0); w4(at); }
      return new Uint8Array(v.buffer);
    };
    dir.push(head(0x02014b50, true), n);
    parts.push(head(0x04034b50, false), n, d);
    at += 30 + n.length + d.length;
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  const end = new DataView(new ArrayBuffer(22)); const count = Object.keys(files).length;
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...dir, end.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const col = (i) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// sheets: [{ name, rows: [[header...], [cell...]...] }]
export function writeXlsx(sheets) {
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId99" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${XML}<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF476C4C"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  sheets.forEach(({ rows }, n) => {
    const widths = rows[0].map((_, c) => Math.min(44, Math.max(...rows.map((r) => String(r[c] ?? '').length)) + 3));
    const body = rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => {
      const ref = `r="${col(x)}${y + 1}"${y ? '' : ' s="1"'}`;
      return typeof v === 'number' ? `<c ${ref}><v>${v}</v></c>` : `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${esc(v ?? '')}</t></is></c>`;
    }).join('')}</row>`).join('');
    files[`xl/worksheets/sheet${n + 1}.xml`] = `${XML}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData><autoFilter ref="A1:${col(rows[0].length - 1)}${rows.length}"/></worksheet>`;
  });
  return zip(files);
}

async function unzip(buffer) {
  const v = new DataView(buffer); const bytes = new Uint8Array(buffer); const out = {};
  let e = buffer.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  let p = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    const method = v.getUint16(p + 10, true); const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true); const at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (/\.(xml|rels)$/.test(name)) {
      const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const raw = new Blob([bytes.subarray(start, start + size)]);
      out[name] = await new Response(method ? raw.stream().pipeThrough(new DecompressionStream('deflate-raw')) : raw).text();
    }
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}

// Returns every visible-or-not sheet as rows of strings, in workbook order.
export async function readXlsx(buffer) {
  const files = await unzip(buffer);
  const xml = (s) => new DOMParser().parseFromString(s, 'text/xml');
  const tags = (n, t) => [...n.getElementsByTagNameNS('*', t)];
  const words = (n) => tags(n, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');
  const shared = files['xl/sharedStrings.xml'] ? tags(xml(files['xl/sharedStrings.xml']), 'si').map(words) : [];
  const rels = Object.fromEntries(tags(xml(files['xl/_rels/workbook.xml.rels']), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
  return tags(xml(files['xl/workbook.xml']), 'sheet').map((s) => {
    const target = rels[s.getAttributeNS(REL, 'id')] ?? '';
    const file = files[target.startsWith('/') ? target.slice(1) : `xl/${target}`];
    if (!file) return [];
    return tags(xml(file), 'row').map((r) => {
      const cells = [];
      tags(r, 'c').forEach((c, i) => {
        const letters = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        const x = letters ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : i;
        const raw = tags(c, 'v')[0]?.textContent ?? '';
        cells[x] = c.getAttribute('t') === 's' ? shared[Number(raw)] ?? '' : c.getAttribute('t') === 'inlineStr' ? words(c) : raw;
      });
      return Array.from(cells, (x) => x ?? '');
    });
  });
}
