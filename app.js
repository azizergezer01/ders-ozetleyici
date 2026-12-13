import { Anthropic, marked, DOMPurify, mammoth } from "./vendor/libs.js";
import { markdownToPdfBlob, preloadPdf } from "./pdf.js";
import { GEMINI_CHAIN, GeminiError, geminiStreamOnce, listGeminiModels } from "./gemini.js";

/* ------------------------------------------------------------------ */
/* Sabitler                                                            */
/* ------------------------------------------------------------------ */
const PRICES = { // USD / 1M token (giriş, çıkış)
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.10, 0.50],
};
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

const LEVELS = {
  1: { name: "Kısa", maxTokens: 4000,
    desc: "Sadece ana fikirler: 5–10 madde ve kısa bir sonuç. Hızlı tekrar için.",
    rule: "KISA bir özet yaz. Yalnızca en önemli ana fikirleri ve sonuçları ver (yaklaşık 5–10 madde). Ayrıntı, örnek ve yan bilgileri atla." },
  2: { name: "Orta", maxTokens: 8000,
    desc: "Her ana başlık için birkaç cümlelik açıklama ve temel tanımlar.",
    rule: "ORTA uzunlukta bir özet yaz. Kaynaktaki her ana başlığı koru ve her biri için temel fikri ve önemli tanımları birkaç cümleyle açıkla. Küçük ayrıntıları atlayabilirsin." },
  3: { name: "Detaylı", maxTokens: 16000,
    desc: "Tüm başlık ve alt başlıklar, tanımlar, önemli örnekler ve ilişkiler.",
    rule: "DETAYLI bir özet yaz. Kaynaktaki tüm başlık ve alt başlıkları koru. Her kavramın tanımını, önemli örnekleri, neden-sonuç ilişkilerini ve kritik sayıları/tarihleri ver. Yalnızca gerçekten tekrar eden veya önemsiz kısımları kısalt." },
  4: { name: "Çok detaylı", maxTokens: 32000,
    desc: "Ders notu yerine geçecek düzey: neredeyse her kavram açıklanır, örnekler korunur.",
    rule: "ÇOK DETAYLI bir ders notu hazırla; öğrenci kaynağı hiç okumadan yalnızca bu notla sınava çalışabilmeli. Kaynaktaki neredeyse her kavramı, tanımı, açıklamayı, örneği, formülü, sayıyı, tarihi ve istisnayı koru. Karmaşık yerleri adım adım açıkla. Yalnızca birebir tekrarları kısalt." },
  5: { name: "Maksimum", maxTokens: 64000,
    desc: "Hiçbir bilgi atlanmaz: kaynak, açıklamalarla zenginleştirilmiş eksiksiz bir ders notuna dönüşür.",
    rule: "MAKSİMUM DETAYDA, EKSİKSİZ bir ders notu hazırla. Kaynaktaki HİÇBİR bilgiyi atlama: her paragrafın, her tanımın, her örneğin, her formülün, her tablonun ve her slaytın içeriği notta yer almalı. Bilgiyi mantıklı bir yapıya yeniden düzenle, zor kısımları adım adım ve sade bir dille açıkla. Uzunluk sorun değil; eksik bilgi sorundur." },
};

const FORMATS = {
  structured: "Biçim: Başlıklı ders notu. Markdown başlıkları (##, ###), kısa paragraflar ve gerektiğinde madde işaretleri kullan. Önemli terimleri **kalın** yaz.",
  bullets: "Biçim: Madde madde. Başlıklar (##) altında hiyerarşik madde işaretleri kullan; uzun paragraflardan kaçın. Önemli terimleri **kalın** yaz.",
  prose: "Biçim: Akıcı paragraflar. Başlıklar (##) altında, birbirine bağlanan açıklayıcı paragraflar yaz; madde işaretlerini az kullan.",
  qa: "Biçim: Soru–cevap. Konuyu, her biri kaynaktaki bir bilgiyi kapsayan **soru** ve ayrıntılı cevap çiftleri halinde başlıklar (##) altında düzenle.",
};

const SYSTEM_PROMPT = `Sen deneyimli bir öğretmen ve not çıkarma uzmanısın. Öğrencinin verdiği ders materyallerinden (PDF, slayt, ders notu fotoğrafı, metin) çalışmaya hazır özetler ve ders notları hazırlıyorsun.

İlkeler:
- Kaynağa sadık kal. Kaynakta olmayan bilgiyi kaynaktanmış gibi yazma. Anlamayı kolaylaştırmak için kendi bilginden kısa bir açıklama veya örnek eklersen, sonuna "_(ek açıklama)_" yaz.
- Fotoğraflardaki el yazısını dikkatle oku; okunamayan kısımları [okunamadı] diye belirt, tahmin uydurma.
- Birden fazla kaynak verilirse bunları tek, tutarlı bir yapıda birleştir.
- Yanıtı Markdown ile yaz. İlk satır "# " ile başlayan kısa ve açıklayıcı bir başlık olsun.
- Formülleri LaTeX kullanmadan, okunaklı düz metin/Unicode ile yaz (ör. \`E = m·c²\`, \`∑ xᵢ / n\`) ve gerekirse satır içi kod biçiminde ver.
- Tablolar için Markdown tablo sözdizimini kullan.
- Giriş cümlesi ("İşte özetiniz" gibi) veya kapanış nezaketi ekleme; doğrudan içerikle başla.`;

/* ------------------------------------------------------------------ */
/* Yardımcılar                                                         */
/* ------------------------------------------------------------------ */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
function toast(msg, ms = 2200) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}
const fmtBytes = (n) => n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function renderMd(md) { return DOMPurify.sanitize(marked.parse(md, { gfm: true, breaks: false })); }

function bufToB64(buf) {
  const bytes = new Uint8Array(buf); let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/* ---- IndexedDB (geçmiş) ---- */
const db = {
  _p: null,
  open() {
    return this._p ??= new Promise((res, rej) => {
      const r = indexedDB.open("ozetleyici", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("summaries", { keyPath: "id" });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const d = await this.open();
    return new Promise((res, rej) => {
      const t = d.transaction("summaries", mode); const s = t.objectStore("summaries");
      const r = fn(s); t.oncomplete = () => res(r?.result); t.onerror = () => rej(t.error);
    });
  },
  put(o) { return this.tx("readwrite", (s) => s.put(o)); },
  get(id) { return this.tx("readonly", (s) => s.get(id)); },
  all() { return this.tx("readonly", (s) => s.getAll()); },
  del(id) { return this.tx("readwrite", (s) => s.delete(id)); },
  clear() { return this.tx("readwrite", (s) => s.clear()); },
};

/* ------------------------------------------------------------------ */
/* Durum                                                               */
/* ------------------------------------------------------------------ */
let files = [];          // { id, file, kind }
let session = null;      // { id, title, model, messages, segments:[{label?, text}], usage:{...}, created }
let running = null;      // { stream, abort }
let wakeLock = null;

/* ------------------------------------------------------------------ */
/* Sekmeler                                                            */
/* ------------------------------------------------------------------ */
const TITLES = { summarize: "Özetle", history: "Geçmiş", settings: "Ayarlar" };
$$(".tabbar button").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
function showView(v) {
  $$(".view").forEach((s) => s.classList.toggle("active", s.id === `view-${v}`));
  $$(".tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.view === v));
  $("#screenTitle").textContent = TITLES[v];
  if (v === "history") loadHistory();
  window.scrollTo(0, 0);
}

/* ------------------------------------------------------------------ */
/* Ayarlar                                                             */
/* ------------------------------------------------------------------ */
const SETTING_IDS = ["model", "effort", "geminiModel", "detailLevel", "format", "outLang",
  "optTldr", "optTerms", "optExamples", "optFormulas", "optTables", "optQuestions", "optMnemonics"];
const KEY_STORE = { gemini: "geminiKey", claude: "apiKey" };
const provider = () => store.get("provider", "gemini");
const keyFor = (p) => store.get(KEY_STORE[p], "");
function loadSettings() {
  const s = store.get("settings", {});
  for (const id of SETTING_IDS) {
    const el = $("#" + id); if (!(id in s)) continue;
    if (el.type === "checkbox") el.checked = s[id]; else el.value = s[id];
  }
  $("#apiKey").value = store.get("apiKey", "");
  $("#geminiKey").value = store.get("geminiKey", "");
  updateDetailDesc(); updatePriceInfo(); updateProviderUI();
}
function saveSettings() {
  const s = {};
  for (const id of SETTING_IDS) { const el = $("#" + id); s[id] = el.type === "checkbox" ? el.checked : el.value; }
  store.set("settings", s);
}
SETTING_IDS.forEach((id) => $("#" + id).addEventListener("change", () => { saveSettings(); updatePriceInfo(); }));
$("#detailLevel").addEventListener("input", updateDetailDesc);
function updateDetailDesc() {
  const l = LEVELS[$("#detailLevel").value];
  $("#detailDesc").innerHTML = `<b>${l.name}:</b> ${l.desc}`;
}
function updatePriceInfo() {
  const [pi, po] = PRICES[$("#model").value];
  $("#priceInfo").innerHTML = `Fiyat: 1M giriş token’ı $${pi}, 1M çıkış token’ı $${po}. ` +
    `Kabaca 20 sayfalık bir PDF ≈ 15–30 bin token. Her özetin tahmini maliyeti özetin altında gösterilir.`;
}
function updateProviderUI() {
  const p = provider();
  $$("#providerSeg button").forEach((b) => b.classList.toggle("active", b.dataset.p === p));
  $("#geminiBox").classList.toggle("hidden", p !== "gemini");
  $("#claudeBox").classList.toggle("hidden", p !== "claude");
  $("#keyMsg").textContent = "";
  updateKeyWarning();
}
function updateKeyWarning() { $("#keyWarning").classList.toggle("hidden", !!keyFor(provider())); }
$("#providerSeg").addEventListener("click", (e) => {
  const p = e.target.closest("button")?.dataset.p; if (!p) return;
  store.set("provider", p); updateProviderUI();
});

$$(".toggleKey").forEach((b) => b.addEventListener("click", () => {
  const k = $("#" + b.dataset.for); k.type = k.type === "password" ? "text" : "password";
}));
function saveKeys() {
  store.set("apiKey", $("#apiKey").value.trim()); store.set("geminiKey", $("#geminiKey").value.trim()); updateKeyWarning();
}
$("#saveKey").addEventListener("click", () => { saveKeys(); toast("Kaydedildi"); });
$("#testKey").addEventListener("click", async () => {
  const p = provider(); const msg = $("#keyMsg");
  const key = (p === "gemini" ? $("#geminiKey") : $("#apiKey")).value.trim();
  if (!key) { msg.textContent = "Önce anahtarı gir."; return; }
  msg.textContent = "Test ediliyor…";
  try {
    if (p === "gemini") {
      const names = await listGeminiModels(key);
      const free = GEMINI_CHAIN.filter((m) => names.includes(m));
      saveKeys();
      msg.textContent = `✅ Bağlantı başarılı. Kullanılabilir ücretsiz modeller: ${free.join(", ") || "listede bulunamadı"}. Anahtar kaydedildi.`;
    } else {
      const m = await makeClient(key).models.retrieve($("#model").value);
      saveKeys();
      msg.textContent = `✅ Bağlantı başarılı (${m.display_name ?? m.id}). Anahtar kaydedildi.`;
    }
  } catch (e) { msg.textContent = "❌ " + explainError(e); }
});
$("#clearHistory").addEventListener("click", async () => {
  if (!confirm("Tüm özet geçmişi silinsin mi?")) return;
  await db.clear(); toast("Geçmiş silindi");
});
$("#clearAll").addEventListener("click", async () => {
  if (!confirm("API anahtarı, ayarlar ve geçmiş dahil her şey silinsin mi?")) return;
  await db.clear(); localStorage.clear(); loadSettings(); toast("Her şey silindi");
});

/* ------------------------------------------------------------------ */
/* Dosyalar                                                            */
/* ------------------------------------------------------------------ */
function fileKind(f) {
  const n = f.name.toLowerCase();
  if (f.type === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp|gif)$/.test(n)) return "image";
  if (n.endsWith(".docx")) return "docx";
  if (f.type.startsWith("text/") || /\.(txt|md|csv|html?|json|rtf)$/.test(n)) return "text";
  return null;
}
function addFiles(list) {
  for (const f of list) {
    const kind = fileKind(f);
    if (!kind) { toast(`Desteklenmeyen dosya: ${f.name}`); continue; }
    if (kind === "pdf" && f.size > 30 * 1048576) { toast(`${f.name} 30 MB’tan büyük; daha küçük parçalara böl.`, 4000); continue; }
    files.push({ id: crypto.randomUUID(), file: f, kind });
  }
  renderFiles();
}
function renderFiles() {
  const icons = { pdf: "📕", image: "🖼️", docx: "📘", text: "📄" };
  $("#fileList").innerHTML = files.map((x) =>
    `<li><span>${icons[x.kind]} ${escapeHtml(x.file.name)} · ${fmtBytes(x.file.size)}</span><button data-id="${x.id}" aria-label="Kaldır">✕</button></li>`).join("");
}
$("#fileList").addEventListener("click", (e) => {
  const id = e.target.closest("button")?.dataset.id; if (!id) return;
  files = files.filter((x) => x.id !== id); renderFiles();
});
$("#fileInput").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
$("#cameraInput").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });

async function imageToJpegB64(file, maxSide = 2000) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Görüntü açılamadı: " + file.name)); i.src = url; });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85).split(",")[1];
  } finally { URL.revokeObjectURL(url); }
}

async function buildSourceBlocks() {
  const blocks = [];
  for (const { file, kind } of files) {
    if (kind === "pdf") {
      blocks.push({ type: "document", title: file.name,
        source: { type: "base64", media_type: "application/pdf", data: bufToB64(await file.arrayBuffer()) } });
    } else if (kind === "image") {
      blocks.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: await imageToJpegB64(file) } });
    } else if (kind === "docx") {
      const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
      if (value.trim()) blocks.push({ type: "document", title: file.name, source: { type: "text", media_type: "text/plain", data: value } });
    } else {
      const t = await file.text();
      if (t.trim()) blocks.push({ type: "document", title: file.name, source: { type: "text", media_type: "text/plain", data: t } });
    }
  }
  const pasted = $("#pasteText").value.trim();
  if (pasted) blocks.push({ type: "document", title: "Yapıştırılan metin", source: { type: "text", media_type: "text/plain", data: pasted } });
  return blocks;
}

function buildInstruction() {
  const lvl = LEVELS[$("#detailLevel").value];
  const extras = [];
  if ($("#optTldr").checked) extras.push("En başa, başlığın hemen altına 3–5 cümlelik bir **Kısa Özet** bölümü koy.");
  if ($("#optTerms").checked) extras.push("Sona bir **Anahtar Kavramlar** sözlüğü ekle (terim: kısa tanım).");
  if ($("#optExamples").checked) extras.push("Kaynaktaki örnekleri koru; anlaşılması zor kavramlar için kısa örnekler ver.");
  if ($("#optFormulas").checked) extras.push("Tüm formülleri, kuralları ve resmi tanımları eksiksiz ve ayrıca vurgulanmış şekilde ver; formüldeki her sembolün anlamını açıkla.");
  if ($("#optTables").checked) extras.push("Karşılaştırılabilir kavramlar (türler, yöntemler, dönemler vb.) için Markdown karşılaştırma tabloları kullan.");
  if ($("#optQuestions").checked) extras.push("Sona cevaplarıyla birlikte 8–12 adet **Çalışma / Sınav Sorusu** ekle (karışık: kısa cevaplı, çoktan seçmeli, yorum).");
  if ($("#optMnemonics").checked) extras.push("Ezberlenmesi gereken listeler için akılda tutma ipuçları (kısaltma, çağrışım) ekle.");
  const focus = $("#focus").value.trim();
  return [
    "Yukarıdaki ders materyalini özetle.",
    `Detay seviyesi (${lvl.name}): ${lvl.rule}`,
    FORMATS[$("#format").value],
    `Özetin dili: ${$("#outLang").value}.`,
    ...extras,
    focus ? `Öğrencinin özel isteği: ${focus}` : "",
  ].filter(Boolean).join("\n\n");
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */
function makeClient(key) {
  return new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 20 * 60 * 1000 });
}

function explainError(e) {
  if (e instanceof GeminiError) {
    if (e.status === 429) return "Gemini ücretsiz kotası doldu. Biraz bekle (dakikalık sınır) ya da yarın tekrar dene; Ayarlar’dan başka bir model de seçebilirsin.";
    if (e.reason === "API_KEY_INVALID" || /api key/i.test(e.message)) return "Gemini API anahtarı geçersiz. Ayarlar’dan kontrol et.";
    if (e.status === 404) return "Bu Gemini modeli bulunamadı. Ayarlar’dan “Otomatik” seç.";
    if (/location is not supported/i.test(e.message)) return "Gemini API bulunduğun bölgede kullanılamıyor.";
    if (e.status === 413 || /too large|payload/i.test(e.message)) return "Dosyalar Gemini için çok büyük (toplam ~20 MB sınırı). Daha küçük parçalara böl.";
    if (e.status >= 500) return "Google sunucularında geçici sorun. Biraz sonra tekrar dene.";
    return `Gemini hatası (${e.status}): ${e.message}`;
  }
  if (e instanceof TypeError && /fetch/i.test(e.message)) return "Bağlantı kurulamadı. İnterneti kontrol et.";
  if (e instanceof Anthropic.APIUserAbortError) return "Durduruldu.";
  if (e instanceof Anthropic.AuthenticationError) return "API anahtarı geçersiz. Ayarlar’dan kontrol et.";
  if (e instanceof Anthropic.PermissionDeniedError) return "Bu anahtarın bu modele erişim izni yok.";
  if (e instanceof Anthropic.NotFoundError) return "Model bulunamadı. Ayarlar’dan başka bir model seç.";
  if (e instanceof Anthropic.RateLimitError) return "Hız sınırına takıldın. Bir dakika bekleyip tekrar dene.";
  if (e instanceof Anthropic.BadRequestError) {
    const m = e.error?.error?.message || e.message || "";
    if (/credit balance/i.test(m)) return "Hesabında yeterli kredi yok. console.anthropic.com → Billing’den kredi yükle.";
    if (/too long|maximum|exceed/i.test(m)) return "Kaynak çok büyük. Dosyayı bölerek dene. (" + m + ")";
    return "İstek reddedildi: " + m;
  }
  if (e instanceof Anthropic.InternalServerError) return "Anthropic sunucularında geçici sorun. Biraz sonra tekrar dene.";
  if (e instanceof Anthropic.APIConnectionError) return "Bağlantı kurulamadı. İnterneti kontrol et.";
  if (e instanceof Anthropic.APIError) return `Hata (${e.status ?? "?"}): ${e.message}`;
  return e?.message || String(e);
}

/* Yedek model devreye girdiyse, geri gönderilecek içeriği API kurallarına göre hazırlar. */
function contentForReplay(content) {
  const lastFb = content.map((b) => b.type).lastIndexOf("fallback");
  if (lastFb < 0) return content;
  const keepBefore = new Set(["text", "fallback", "server_tool_use", "web_search_tool_result"]);
  return content.filter((b, i) => i >= lastFb || keepBefore.has(b.type));
}

function costOf(model, u) {
  const [pi, po] = PRICES[model] ?? PRICES["claude-opus-5-5"];
  const inTok = u.input_tokens || 0, cw = u.cache_creation_input_tokens || 0, cr = u.cache_read_input_tokens || 0, out = u.output_tokens || 0;
  return (inTok * pi + cw * pi * 1.25 + cr * pi * 0.1 + out * po) / 1e6;
}

/* ------------------------------------------------------------------ */
/* Çıktı                                                               */
/* ------------------------------------------------------------------ */
let viewLang = "orig";   // "orig" | "en"
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function currentMarkdown() {
  return viewLang === "en" && session?.translation ? session.translation.text : sessionMarkdown(session);
}
function sessionMarkdown(s) {
  return s.segments.map((g) => (g.label ? `\n\n---\n\n> **İstek:** ${g.label}\n\n` : "") + g.text).join("");
}
function renderSession(streaming = false) {
  const out = $("#output");
  if (viewLang === "en" && !session.translation) viewLang = "orig";
  out.innerHTML = renderMd(currentMarkdown());
  $("#langToggle").classList.toggle("hidden", !session.translation);
  $$("#langToggle button").forEach((b) => b.classList.toggle("active", b.dataset.lang === viewLang));
  const stale = session.translation && session.translation.srcLen !== sessionMarkdown(session).length;
  $("#translateBtn").textContent = session.translation && !stale ? "🇬🇧 İngilizceyi göster" : stale ? "🇬🇧 Çeviriyi güncelle" : "🇬🇧 İngilizceye çevir";
  out.classList.toggle("cursor", streaming);
  const u = session.usage;
  $("#usage").textContent = u.output_tokens
    ? `Kullanım: ${(u.input_tokens + u.cache_read + u.cache_write).toLocaleString("tr-TR")} giriş + ${u.output_tokens.toLocaleString("tr-TR")} çıkış token · ${session.provider === "gemini" ? `ücretsiz (${session.lastModel || "Gemini"})` : `tahmini maliyet ≈ $${u.cost.toFixed(3)}`}`
    : "";
}
let renderTimer = null;
function scheduleRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => { renderTimer = null; if (running) renderSession(true); }, 120);
}
function setRunning(on) {
  $("#runBtn").disabled = on; $("#followBtn").disabled = on; $("#continueBtn").disabled = on;
  $("#stopBtn").classList.toggle("hidden", !on);
  const hasAnswer = !!session?.messages.some((m) => m.role === "assistant");
  $("#actions").classList.toggle("hidden", on || !session?.segments.some((g) => g.text));
  $("#followBox").classList.toggle("hidden", on || !hasAnswer);
  $("#translateBtn").disabled = on;
  if (!on && hasAnswer) setTimeout(() => preloadPdf().catch(() => {}), 500);
}

/* Ortak akış çağrısı: metin geldikçe onText çağrılır, son mesajı döndürür. */
async function geminiCall(params, onText) {
  const key = keyFor("gemini");
  const chain = params.model === "auto" ? GEMINI_CHAIN : [params.model];
  const ctrl = new AbortController();
  running = { stream: { abort: () => ctrl.abort() } };
  const status = $("#status");
  let gotText = false, lastErr;
  for (let i = 0; i < chain.length; i++) {
    try {
      const msg = await geminiStreamOnce(chain[i], params, key, (t) => {
        if (!gotText) { gotText = true; status.textContent = `Yazılıyor… (${chain[i]})`; }
        onText(t); scheduleRender();
      }, ctrl.signal);
      session.usage.input_tokens += msg.usage.input_tokens;
      session.usage.output_tokens += msg.usage.output_tokens;
      session.lastModel = msg.model;
      return msg;
    } catch (e) {
      lastErr = e;
      const retriable = e instanceof GeminiError && (e.status === 429 || e.status === 404 || e.status >= 500);
      if (gotText || !retriable || i === chain.length - 1) throw e;
      status.textContent = `${chain[i]} kullanılamadı, ${chain[i + 1]} deneniyor…`;
    }
  }
  throw lastErr;
}

async function streamCall(params, onText) {
  if (session.provider === "gemini") return geminiCall(params, onText);
  const client = makeClient(keyFor("claude"));
  if (FALLBACK_MODELS.has(params.model)) { params.betas = ["server-side-fallback-2026-07-01"]; params.fallbacks = "default"; }
  const status = $("#status");
  let gotText = false;
  const stream = client.beta.messages.stream(params);
  running = { stream };
  for await (const ev of stream) {
    if (ev.type === "content_block_start" && ev.content_block.type === "fallback") {
      status.textContent = "Yedek modele geçildi, devam ediliyor…";
    } else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
      if (!gotText) { gotText = true; status.textContent = "Yazılıyor…"; }
      onText(ev.delta.text); scheduleRender();
    }
  }
  const msg = await stream.finalMessage();
  const u = msg.usage || {};
  session.usage.input_tokens += u.input_tokens || 0;
  session.usage.cache_read += u.cache_read_input_tokens || 0;
  session.usage.cache_write += u.cache_creation_input_tokens || 0;
  session.usage.output_tokens += u.output_tokens || 0;
  session.usage.cost += costOf(params.model, u);
  return msg;
}
const isAbort = (e) => e instanceof Anthropic.APIUserAbortError || e?.name === "AbortError";
const costText = (s) => s.provider === "gemini" ? "ücretsiz" : `≈ $${(s.usage?.cost || 0).toFixed(3)}`;

async function requestWakeLock() { try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* yok */ } }
function releaseWakeLock() { wakeLock?.release?.().catch(() => {}); wakeLock = null; }

/* Bir tur çalıştırır: session.messages zaten son user mesajıyla bitiyor olmalı. */
async function runTurn(segment) {
  if (!keyFor(session.provider)) { showView("settings"); toast("Önce API anahtarını gir"); return; }
  const params = {
    model: session.model,
    max_tokens: session.maxTokens,
    system: SYSTEM_PROMPT,
    thinking: { type: "adaptive" },
    output_config: { effort: session.effort },
    cache_control: { type: "ephemeral" },
    messages: session.messages,
  };
  viewLang = "orig";
  $("#continueBox").classList.add("hidden");
  setRunning(true); requestWakeLock();
  const status = $("#status");
  status.textContent = "Kaynak okunuyor ve düşünülüyor…";
  try {
    const msg = await streamCall(params, (t) => { segment.text += t; });
    if (msg.stop_reason === "refusal") {
      status.textContent = "⚠️ Model bu isteği yanıtlamadı.";
      if (!segment.text) segment.text = "_Model bu içeriği işlemeyi reddetti. Farklı bir kaynak veya istekle tekrar dene._";
      session.messages.pop(); // reddedilen isteği geçmişten çıkar
    } else {
      session.messages.push({ role: "assistant", content: contentForReplay(msg.content) });
      if (msg.stop_reason === "max_tokens") {
        status.textContent = "⏸ Uzunluk sınırına ulaşıldı";
        $("#continueBox").classList.remove("hidden");
      } else {
        status.textContent = "✅ Tamamlandı";
      }
    }
  } catch (e) {
    status.textContent = "";
    if (isAbort(e)) {
      status.textContent = "■ Durduruldu";
      // Yarım kalan cevabı geçmişe metin olarak ekle ki takip istekleri çalışsın
      if (segment.text) session.messages.push({ role: "assistant", content: [{ type: "text", text: segment.text.trimEnd() }] });
      else session.messages.pop();
    } else {
      session.messages.pop();
      toast(explainError(e), 6000);
      if (!segment.text) segment.text = `**Hata:** ${explainError(e)}`;
    }
  } finally {
    running = null; releaseWakeLock();
    clearTimeout(renderTimer); renderTimer = null;
    renderSession(false);
    setRunning(false);
    await saveSession();
  }
}

function titleFrom(md) {
  const m = md.match(/^#\s+(.+)$/m);
  return (m ? m[1] : md.slice(0, 60)).replace(/[*_`]/g, "").trim() || "Özet";
}
async function saveSession() {
  if (!session || !session.segments.some((g) => g.text)) return;
  session.title = titleFrom(session.segments[0].text);
  try { await db.put(structuredClone(session)); } catch (e) { console.warn("Kaydedilemedi", e); }
}

/* ---- Ana buton ---- */
$("#runBtn").addEventListener("click", async () => {
  if (running) return;
  if (!files.length && !$("#pasteText").value.trim()) { toast("Önce bir dosya seç veya metin yapıştır"); return; }
  if (!keyFor(provider())) { showView("settings"); toast("Önce API anahtarını gir"); return; }
  $("#runBtn").disabled = true; $("#runBtn").textContent = "Dosyalar hazırlanıyor…";
  let blocks;
  try { blocks = await buildSourceBlocks(); }
  catch (e) { toast("Dosya okunamadı: " + e.message, 5000); return; }
  finally { $("#runBtn").disabled = false; $("#runBtn").textContent = "✨ Özetle"; }
  if (!blocks.length) { toast("Dosyalarda okunabilir içerik bulunamadı"); return; }
  const b64Size = blocks.reduce((n, b) => n + (b.source?.type === "base64" ? b.source.data.length : 0), 0);
  if (provider() === "gemini" && b64Size > 19 * 1048576) { toast("Dosyalar Gemini için çok büyük (toplam ~14 MB sınırı). Daha az veya daha küçük dosya seç.", 5000); return; }

  const lvl = LEVELS[$("#detailLevel").value];
  $("#pdfReady").classList.add("hidden");
  session = {
    id: crypto.randomUUID(), created: Date.now(), title: "Özet",
    provider: provider(),
    model: provider() === "gemini" ? $("#geminiModel").value : $("#model").value,
    effort: $("#effort").value, maxTokens: lvl.maxTokens, level: lvl.name,
    sources: files.map((x) => x.file.name).concat($("#pasteText").value.trim() ? ["Yapıştırılan metin"] : []),
    messages: [{ role: "user", content: [...blocks, { type: "text", text: buildInstruction() }] }],
    segments: [{ text: "" }],
    usage: { input_tokens: 0, cache_read: 0, cache_write: 0, output_tokens: 0, cost: 0 },
  };
  $("#outputCard").classList.remove("hidden");
  $("#outTitle").textContent = "Özet";
  renderSession(true);
  $("#outputCard").scrollIntoView({ behavior: "smooth", block: "start" });
  await runTurn(session.segments[0]);
});

$("#continueBtn").addEventListener("click", async () => {
  if (!session || running) return;
  session.messages.push({ role: "user", content: "Kaldığın yerden, önceki kısmı tekrar etmeden ve aynı biçimde devam et." });
  await runTurn(session.segments[session.segments.length - 1]);
});

$("#followBtn").addEventListener("click", async () => {
  const t = $("#followText").value.trim();
  if (!t || !session || running) return;
  $("#followText").value = "";
  session.maxTokens = Math.max(session.maxTokens, 16000);
  session.messages.push({ role: "user", content: t });
  const seg = { label: t, text: "" }; session.segments.push(seg);
  renderSession(true);
  await runTurn(seg);
});

$("#stopBtn").addEventListener("click", () => running?.stream?.abort());

/* ---- İngilizce çeviri ---- */
const TRANSLATE_SYSTEM = `You are a professional academic translator. Translate study notes into natural, accurate English.
- Preserve the Markdown structure exactly: headings, lists, tables, bold/italic, blockquotes, code spans and formulas.
- Use standard English academic terminology for the subject. Keep proper nouns as they are.
- Translate everything, including labels such as "İstek", "Kısa Özet", "Anahtar Kavramlar", "(ek açıklama)".
- Output only the translation, with no preface or comments.`;

$("#translateBtn").addEventListener("click", async () => {
  if (!session || running) return;
  const src = sessionMarkdown(session);
  if (session.translation && session.translation.srcLen === src.length && session.translation.done) {
    viewLang = "en"; renderSession(false); return;
  }
  if (!keyFor(session.provider)) { showView("settings"); toast("Önce API anahtarını gir"); return; }
  const prev = session.translation;
  session.translation = { text: "", srcLen: src.length, done: false };
  viewLang = "en";
  setRunning(true); requestWakeLock();
  const status = $("#status");
  status.textContent = "İngilizceye çevriliyor…";
  renderSession(true);
  try {
    const msg = await streamCall({
      model: session.model, max_tokens: 64000, system: TRANSLATE_SYSTEM,
      thinking: { type: "adaptive" }, output_config: { effort: "medium" },
      messages: [{ role: "user", content: `Translate these study notes into English:\n\n<notes>\n${src}\n</notes>` }],
    }, (t) => { session.translation.text += t; });
    if (msg.stop_reason === "refusal") {
      session.translation = prev; viewLang = "orig"; status.textContent = "⚠️ Çeviri yapılamadı.";
    } else {
      session.translation.done = msg.stop_reason !== "max_tokens";
      status.textContent = session.translation.done ? "✅ Çeviri tamamlandı" : "⏸ Çeviri uzunluk sınırına ulaştı";
    }
  } catch (e) {
    if (isAbort(e)) { status.textContent = "■ Durduruldu"; if (!session.translation.text) { session.translation = prev; viewLang = "orig"; } }
    else { session.translation = prev; viewLang = "orig"; status.textContent = ""; toast(explainError(e), 6000); }
  } finally {
    running = null; releaseWakeLock();
    clearTimeout(renderTimer); renderTimer = null;
    renderSession(false); setRunning(false);
    await saveSession();
  }
});

$("#langToggle").addEventListener("click", (e) => {
  const l = e.target.closest("button")?.dataset.lang; if (!l || running) return;
  viewLang = l; renderSession(false);
});

/* ---- PDF ---- */
const safeName = (s) => s.replace(/[\\/:*?"<>|]/g, "-").slice(0, 80);
function exportBaseName() { return safeName(session.title) + (viewLang === "en" ? " (EN)" : ""); }
function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
let readyPdf = null;
async function deliverPdf(file) {
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); $("#pdfReady").classList.add("hidden"); }
    catch (e) {
      if (e?.name === "NotAllowedError") { readyPdf = file; $("#pdfReady").classList.remove("hidden"); toast("PDF hazır, kaydetmek için düğmeye dokun"); }
    }
  } else {
    downloadBlob(file, file.name); $("#pdfReady").classList.add("hidden"); toast("PDF indirildi");
  }
}
$("#pdfReady").addEventListener("click", () => readyPdf && deliverPdf(readyPdf));
async function exportPdf(btn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = "⏳ PDF hazırlanıyor…";
  try {
    const md = currentMarkdown();
    const title = viewLang === "en" ? titleFrom(md) : session.title;
    const blob = await markdownToPdfBlob(md, title);
    await deliverPdf(new File([blob], `${exportBaseName()}.pdf`, { type: "application/pdf" }));
  } catch (e) { console.error(e); toast("PDF oluşturulamadı: " + (e?.message || e), 5000); }
  finally { btn.disabled = false; btn.textContent = old; }
}

/* ---- Paylaş / kopyala / indir / yazdır ---- */
$("#actions").addEventListener("click", async (e) => {
  const btn = e.target.closest("button"); const act = btn?.dataset.act; if (!act || !session || running) return;
  const md = currentMarkdown();
  if (act === "copy") {
    try { await navigator.clipboard.writeText(md); toast("Kopyalandı"); } catch { toast("Kopyalanamadı"); }
  } else if (act === "share") {
    if (navigator.share) {
      try {
        const f = new File([md], `${exportBaseName()}.md`, { type: "text/markdown" });
        if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: session.title });
        else await navigator.share({ title: session.title, text: md });
      } catch { /* iptal */ }
    } else { toast("Bu cihaz paylaşımı desteklemiyor"); }
  } else if (act === "download") {
    downloadBlob(new Blob([md], { type: "text/markdown;charset=utf-8" }), `${exportBaseName()}.md`);
  } else if (act === "pdf") {
    await exportPdf(btn);
  } else if (act === "print") {
    window.print();
  }
});

/* ------------------------------------------------------------------ */
/* Geçmiş                                                              */
/* ------------------------------------------------------------------ */
async function loadHistory() {
  const items = (await db.all()).sort((a, b) => b.created - a.created);
  $("#historyEmpty").classList.toggle("hidden", items.length > 0);
  $("#historyList").innerHTML = items.map((s) => `
    <li data-id="${s.id}">
      <div class="meta">
        <div class="t">${escapeHtml(s.title)}</div>
        <div class="s">${new Date(s.created).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" })} · ${escapeHtml(s.level || "")} · ${costText(s)}</div>
      </div>
      <button data-del="${s.id}" aria-label="Sil">🗑</button>
    </li>`).join("");
}
$("#historyList").addEventListener("click", async (e) => {
  const del = e.target.closest("button")?.dataset.del;
  if (del) { if (confirm("Bu özet silinsin mi?")) { await db.del(del); loadHistory(); } return; }
  const id = e.target.closest("li")?.dataset.id; if (!id || running) return;
  session = await db.get(id); if (!session) return;
  viewLang = "orig"; $("#pdfReady").classList.add("hidden");
  showView("summarize");
  $("#outputCard").classList.remove("hidden");
  $("#status").textContent = "";
  $("#continueBox").classList.add("hidden");
  renderSession(false); setRunning(false);
  $("#outputCard").scrollIntoView({ block: "start" });
});

/* ------------------------------------------------------------------ */
/* Başlat                                                              */
/* ------------------------------------------------------------------ */
loadSettings();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
