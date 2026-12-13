// Markdown -> PDF (pdfmake). Kütüphane yalnızca ilk PDF isteğinde yüklenir.
import { marked } from "./vendor/libs.js";

let loading = null;
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = src; s.onload = res;
    s.onerror = () => rej(new Error("PDF kütüphanesi yüklenemedi")); document.head.appendChild(s);
  });
}
export function preloadPdf() {
  return loading ??= loadScript("vendor/pdfmake.min.js").then(() => loadScript("vendor/vfs_fonts.js"))
    .catch((e) => { loading = null; throw e; });
}

const ACCENT = "#4f46e5";
const decode = (s = "") => s.replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, (m, e) =>
  ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#x27": "'", nbsp: " " }[e]));

// pdfmake iç içe metin dizilerinde stili devralmadığı için stil yapraklara taşınır.
function inline(tokens = [], st = {}) {
  const out = [];
  const leaf = (text, extra = {}) => out.push({ text, ...st, ...extra });
  for (const t of tokens) {
    switch (t.type) {
      case "strong": out.push(...inline(t.tokens, { ...st, bold: true })); break;
      case "em": out.push(...inline(t.tokens, { ...st, italics: true })); break;
      case "del": out.push(...inline(t.tokens, { ...st, decoration: "lineThrough" })); break;
      case "codespan": leaf(decode(t.text), { background: "#eeeef4", fontSize: 10 }); break;
      case "link": out.push(...inline(t.tokens, { ...st, link: t.href, color: ACCENT })); break;
      case "br": leaf("\n"); break;
      case "html": leaf(decode(t.text.replace(/<[^>]+>/g, ""))); break;
      case "image": leaf(`[${decode(t.text)}]`); break;
      default:
        if (t.tokens?.length) out.push(...inline(t.tokens, st));
        else leaf(decode(t.text ?? t.raw ?? ""));
    }
  }
  return out;
}

function blocks(tokens = []) {
  const out = [];
  for (const t of tokens) {
    switch (t.type) {
      case "heading":
        out.push({ text: inline(t.tokens), style: `h${Math.min(t.depth, 4)}`, headlineLevel: t.depth }); break;
      case "paragraph": out.push({ text: inline(t.tokens), margin: [0, 0, 0, 6] }); break;
      case "text": out.push({ text: inline(t.tokens?.length ? t.tokens : [t]), margin: [0, 0, 0, 2] }); break;
      case "list": {
        const items = t.items.map((it) => ({ stack: blocks(it.tokens), margin: [0, 0, 0, 2] }));
        out.push(t.ordered ? { ol: items, start: Number(t.start) || 1, margin: [0, 0, 0, 6] } : { ul: items, margin: [0, 0, 0, 6] });
        break;
      }
      case "table": {
        const n = t.header.length;
        const body = [t.header.map((c) => ({ text: inline(c.tokens, { bold: true }), fillColor: "#eef0ff" })),
          ...t.rows.map((r) => r.map((c) => ({ text: inline(c.tokens) })))];
        out.push({ table: { headerRows: 1, widths: Array(n).fill("*"), body }, fontSize: 9.5,
          layout: { hLineColor: "#d8d8e2", vLineColor: "#d8d8e2", paddingTop: () => 3, paddingBottom: () => 3 },
          margin: [0, 4, 0, 10] });
        break;
      }
      case "blockquote":
        out.push({ table: { widths: ["*"], body: [[{ stack: blocks(t.tokens), fillColor: "#f1f1fb", margin: [6, 4, 4, 0] }]] },
          layout: { hLineWidth: () => 0, vLineWidth: (i) => (i === 0 ? 3 : 0), vLineColor: () => ACCENT },
          margin: [0, 4, 0, 10] });
        break;
      case "code":
        out.push({ table: { widths: ["*"], body: [[{ text: t.text, fontSize: 9, preserveLeadingSpaces: true, fillColor: "#f3f3f7" }]] },
          layout: "noBorders", margin: [0, 4, 0, 10] });
        break;
      case "hr":
        out.push({ canvas: [{ type: "line", x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.6, lineColor: "#c8c8d4" }], margin: [0, 8, 0, 10] });
        break;
      case "space": break;
      case "html": { const s = decode(t.text.replace(/<[^>]+>/g, "")).trim(); if (s) out.push({ text: s }); break; }
      default: if (t.text) out.push({ text: decode(t.text) });
    }
  }
  return out;
}

export async function markdownToPdfBlob(md, title) {
  await preloadPdf();
  const pdfMake = window.pdfMake;
  const content = blocks(marked.lexer(md, { gfm: true }));
  const doc = {
    info: { title, creator: "Ders Özetleyici" },
    pageSize: "A4", pageMargins: [40, 48, 40, 48],
    defaultStyle: { font: "Roboto", fontSize: 11, lineHeight: 1.3, color: "#1c1c24" },
    styles: {
      h1: { fontSize: 20, bold: true, color: ACCENT, margin: [0, 0, 0, 10] },
      h2: { fontSize: 15, bold: true, margin: [0, 12, 0, 6] },
      h3: { fontSize: 12.5, bold: true, margin: [0, 10, 0, 4] },
      h4: { fontSize: 11.5, bold: true, italics: true, margin: [0, 8, 0, 3] },
    },
    content,
    footer: (page, count) => ({ text: `${page} / ${count}`, alignment: "center", fontSize: 8, color: "#999", margin: [0, 16, 0, 0] }),
    pageBreakBefore: (node, following) => node.headlineLevel && following.length === 0, // başlık sayfa sonunda yalnız kalmasın
  };
  const p = pdfMake.createPdf(doc);
  const r = p.getBlob();
  if (r && typeof r.then === "function") return r;
  return new Promise((res) => p.getBlob(res));
}
