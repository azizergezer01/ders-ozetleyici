// Google Gemini API (ücretsiz katman) — tarayıcıdan doğrudan REST + SSE.
// İç mesaj biçimi Anthropic içerik bloklarıdır; burada Gemini biçimine çevrilir.

const BASE = "https://generativelanguage.googleapis.com/v1beta";

// "Otomatik" modda denenecek ücretsiz modeller (en iyiden en yüksek kotalıya).
export const GEMINI_CHAIN = ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

export class GeminiError extends Error {
  constructor(status, message, reason) { super(message); this.name = "GeminiError"; this.status = status; this.reason = reason; }
}

function toParts(content) {
  if (typeof content === "string") return [{ text: content }];
  const parts = [];
  for (const b of content) {
    if (b.type === "text" && b.text) parts.push({ text: b.text });
    else if ((b.type === "document" || b.type === "image") && b.source?.type === "base64")
      parts.push({ inline_data: { mime_type: b.source.media_type, data: b.source.data } });
    else if (b.type === "document" && b.source?.type === "text")
      parts.push({ text: `<document title="${(b.title || "belge").replace(/"/g, "'")}">\n${b.source.data}\n</document>` });
  }
  return parts.length ? parts : [{ text: " " }];
}

export function toGeminiBody(params) {
  return {
    systemInstruction: params.system ? { parts: [{ text: params.system }] } : undefined,
    contents: params.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: toParts(m.content) })),
    generationConfig: { maxOutputTokens: Math.min(params.max_tokens || 8192, 65536) },
    safetySettings: ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"]
      .map((category) => ({ category, threshold: "BLOCK_ONLY_HIGH" })),
  };
}

async function readError(res) {
  let msg = `HTTP ${res.status}`, reason;
  try {
    const j = await res.json();
    msg = j.error?.message || msg;
    reason = j.error?.details?.find((d) => d.reason)?.reason || j.error?.status;
  } catch { /* yok */ }
  return new GeminiError(res.status, msg, reason);
}

/* Tek model ile akış. onText(metin) her parça için çağrılır.
   Dönen değer Anthropic mesajına benzer: { content, stop_reason, usage, model } */
export async function geminiStreamOnce(model, params, key, onText, signal) {
  const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: "POST", signal,
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(toGeminiBody(params)),
  });
  if (!res.ok) throw await readError(res);

  const reader = res.body.getReader(); const dec = new TextDecoder();
  let buf = "", text = "", finish = null, usage = {}, blocked = null;
  const handle = (line) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim(); if (!data) return;
    let j; try { j = JSON.parse(data); } catch { return; }
    if (j.error) throw new GeminiError(j.error.code || 500, j.error.message, j.error.status);
    if (j.promptFeedback?.blockReason) blocked = j.promptFeedback.blockReason;
    const c = j.candidates?.[0];
    for (const p of c?.content?.parts || []) {
      if (p.text && !p.thought) { text += p.text; onText(p.text); }
    }
    if (c?.finishReason) finish = c.finishReason;
    if (j.usageMetadata) usage = j.usageMetadata;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, i).replace(/\r$/, "")); buf = buf.slice(i + 1); }
  }
  if (buf) handle(buf);

  const stop_reason = blocked || ["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"].includes(finish) ? "refusal"
    : finish === "MAX_TOKENS" ? "max_tokens" : "end_turn";
  return {
    model, stop_reason, content: text ? [{ type: "text", text }] : [],
    usage: { input_tokens: usage.promptTokenCount || 0, output_tokens: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0) },
  };
}

export async function listGeminiModels(key) {
  const res = await fetch(`${BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
  if (!res.ok) throw await readError(res);
  const j = await res.json();
  return (j.models || []).map((m) => m.name.replace(/^models\//, ""));
}
