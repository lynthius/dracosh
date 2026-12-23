import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { t } from "./i18n.js";
import { HOME } from "./store.js";

// Where AI help comes from. Anthropic speaks its own API; everything else the OpenAI-compatible one
// (`/chat/completions`, `/models`), local servers included. `keyEnv`: the environment variable read
// for the key; `local`: runs on this computer, free and with no key.
export const PROVIDERS = {
  anthropic: { api: "anthropic", url: "https://api.anthropic.com/v1", keyEnv: "ANTHROPIC_API_KEY", needsKey: true, model: "claude-haiku-5-5", site: "console.anthropic.com" },
  openai: { api: "openai", url: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY", needsKey: true, site: "platform.openai.com/api-keys" },
  openrouter: { api: "openai", url: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", needsKey: true, site: "openrouter.ai/keys" },
  ollama: { api: "openai", url: "http://localhost:11434/v1", local: true },
  lmstudio: { api: "openai", url: "http://localhost:1234/v1", local: true },
  custom: { api: "openai", keyEnv: "DRACOSH_AI_KEY" } // any OpenAI-compatible address; a key only if it asks
};
export const PROVIDER_NAMES = { anthropic: "Anthropic", openai: "OpenAI", openrouter: "OpenRouter", ollama: "Ollama", lmstudio: "LM Studio", custom: null };

export const isUrl = (text) => typeof text === "string" && /^https?:\/\/[^\s/]+\S*$/i.test(text.trim()) && URL.canParse(text.trim());
export const cleanUrl = (text) => String(text).trim().replace(/\/+$/, "");

// settings.ai, as saved: { provider, model, url? } (url: the custom address, or a local server moved
// to another port), or null for no AI
export function normalizeAi(raw) {
  if (!raw || typeof raw !== "object" || !Object.hasOwn(PROVIDERS, raw.provider)) return null;
  const model = typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : null;
  // a cloud preset always talks to its own host: its key is never sent anywhere else
  const url = isUrl(raw.url) && (raw.provider === "custom" || PROVIDERS[raw.provider].local) ? cleanUrl(raw.url) : null;
  if (!model || (raw.provider === "custom" && !url)) return null;
  return { provider: raw.provider, model, ...(url ? { url } : {}) };
}

export const providerName = (provider) => PROVIDER_NAMES[provider] ?? t("ai.customName");
// the endpoint as the screens show it: "✦ ollama · llama3.2"
export const aiLabel = (ai) => (ai ? `${providerName(ai.provider)} · ${ai.model}` : t("settings.off"));
// your own server is named by its address: "localhost:8000"
export const serverName = (ai) => (ai.provider === "custom" ? new URL(urlOf(ai)).host : providerName(ai.provider));
const onThisComputer = (ai) => PROVIDERS[ai.provider].local || /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(urlOf(ai)).hostname);
export const urlOf = (ai) => ai.url ?? PROVIDERS[ai.provider].url;
// the settings row: the endpoint and what it costs, "LM Studio · free · qwen3" (the model last, as the
// part a narrow row can lose)
export const aiCostLabel = (ai) => (ai ? `${providerName(ai.provider)} · ${t(PROVIDERS[ai.provider].local ? "ai.free" : PROVIDERS[ai.provider].needsKey ? "ai.paid" : "ai.yourServer")} · ${ai.model}` : t("settings.off"));
// a small, cheap model by its name (mini, nano, haiku, flash, lite…): offered first where you pay per use
export const isSmallModel = (name) => /(^|[^a-z])(mini|ministral|nano|micro|haiku|flash|lite|small|tiny)([^a-z]|$)/i.test(name);

// Keys live in keys.json next to the data, readable by you only, and are never part of a backup or an
// export (DATA_FILES leaves the file out). A key in the environment wins over a saved one.
const KEYS_FILE = join(HOME, "keys.json");

async function readKeys() {
  try {
    const keys = JSON.parse(await readFile(KEYS_FILE, "utf8"));
    return keys && typeof keys === "object" && !Array.isArray(keys) ? keys : {};
  } catch {
    return {}; // missing or broken: no saved keys, typed again when needed
  }
}

async function writeKeys(keys) {
  await mkdir(HOME, { recursive: true });
  const tmp = `${KEYS_FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(keys, null, 2), { mode: 0o600 });
  await chmod(tmp, 0o600); // the mode above only counts for a file that wasn't there
  await rename(tmp, KEYS_FILE);
}

// a key for "other" belongs to its address: it's never sent to another server
const slot = (provider, url) => (provider === "custom" ? `custom ${cleanUrl(url ?? "")}` : provider);

// keys kept here for more than AI help: natural voices (voice.js)
const OTHER_KEY_ENVS = { elevenlabs: "ELEVENLABS_API_KEY" };

const envKey = (provider) => {
  const name = PROVIDERS[provider]?.keyEnv ?? OTHER_KEY_ENVS[provider];
  const value = name && process.env[name]?.trim();
  return value ? { key: value, from: "env", env: name } : null;
};

// → { key, from: "env" | "saved", env? } or null; `url`: the address, for "other"
export async function findKey(provider, url) {
  const fromEnv = envKey(provider);
  if (fromEnv) return fromEnv;
  const saved = (await readKeys())[slot(provider, url)];
  return typeof saved === "string" && saved ? { key: saved, from: "saved" } : null;
}

export async function saveKey(provider, key, url) {
  const keys = await readKeys();
  keys[slot(provider, url)] = key.trim();
  await writeKeys(keys);
}

// a key saved in Dracosh (not only in the environment, which a keyboard shortcut doesn't see)
export async function keySaved(provider, url) {
  const saved = (await readKeys())[slot(provider, url)];
  return typeof saved === "string" && Boolean(saved);
}

export async function forgetKey(provider, url) {
  const keys = await readKeys();
  if (!(slot(provider, url) in keys)) return;
  delete keys[slot(provider, url)];
  await writeKeys(keys);
}

// a key shown without giving it away: "sk-a…f3c9"
export const maskKey = (key) => (key.length <= 10 ? "•".repeat(key.length) : `${key.slice(0, 4)}…${key.slice(-4)}`);

// What went wrong, said as what to do: `code` is noKey, badKey, noModel, noApi (an address that isn't
// such an API), rateLimit, noCredit (the account is out of credit), offline, offlineLocal (a server on this computer that isn't running),
// timeout, server or failed. The key is never part of the message.
export class AiError extends Error {
  constructor(code, vars = {}) {
    super(t(`ai.errors.${code}`, vars));
    this.code = code;
    this.provider = vars.provider;
  }
}

const TIMEOUT_MS = 30_000;

// `onText`: the request streams (server-sent events), each piece of the answer heard as it comes; → the
// whole text then, the parsed JSON otherwise
async function call(ai, key, path, body, { signal, timeoutMs = TIMEOUT_MS, onText } = {}) {
  const { api } = PROVIDERS[ai.provider];
  const url = `${urlOf(ai)}${path}`;
  const headers = { "content-type": "application/json" };
  if (api === "anthropic") Object.assign(headers, { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" });
  else if (key) headers.authorization = `Bearer ${key}`;
  if (ai.provider === "openrouter") headers["x-title"] = "Dracosh";
  const vars = { provider: serverName(ai), model: ai.model, url: urlOf(ai) };
  const timeout = AbortSignal.timeout(timeoutMs);
  let response;
  try {
    response = await fetch(url, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (err) {
    if (signal?.aborted) throw err; // cancelled by the caller: not a problem to show
    if (timeout.aborted) throw new AiError("timeout", vars);
    throw new AiError(onThisComputer(ai) ? "offlineLocal" : "offline", vars);
  }
  let text;
  try {
    // a server that doesn't stream answers whole: its text, all at once
    if (onText && response.ok && !/event-stream/i.test(response.headers.get("content-type") ?? "")) {
      const answer = JSON.parse(await response.text());
      if (onlyError(answer)) throw new AiError("server", { ...vars, status: response.status });
      const whole = textOf(api, answer);
      onText(whole, whole);
      return whole;
    }
    if (onText && response.ok) return await readStream(response, api, onText, { ...vars, key });
    text = await response.text();
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (signal?.aborted) throw err;
    throw new AiError(timeout.aborted ? "timeout" : "offline", vars);
  }
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  if (response.ok && onlyError(data)) throw new AiError("server", { ...vars, status: response.status });
  if (response.ok && data) return data;
  const said = reasonOf(data, key);
  if (response.ok) throw new AiError("failed", { ...vars, status: response.status, detail: t("ai.errors.notJson") });
  // out of credit: 402, OpenAI's insufficient_quota (a 429, like a passing rate limit, told apart by its
  // code), or a refusal that says so (Anthropic: "Your credit balance is too low")
  const code = data?.error?.code ?? data?.error?.type;
  if (response.status === 402 || code === "insufficient_quota" || ([400, 403].includes(response.status) && /credit|quota|billing|balance/i.test(said))) throw new AiError("noCredit", vars);
  if (response.status === 401 || response.status === 403) throw new AiError("badKey", vars);
  if (response.status === 404 && !body) throw new AiError("noApi", vars); // listing models: the address is wrong
  if (response.status === 404 || (response.status === 400 && /model/i.test(said) && /not|unknown|invalid|exist/i.test(said))) throw new AiError("noModel", vars);
  if (response.status === 429) throw new AiError("rateLimit", vars);
  if (response.status >= 500) throw new AiError("server", { ...vars, status: response.status });
  throw new AiError("failed", { ...vars, status: response.status, detail: said || response.statusText });
}

// an error some servers send as a success (200)
const onlyError = (data) => Boolean(data?.error) && !data.choices && !data.content;

// what a server said went wrong, never with the key in it (a server may repeat it)
function reasonOf(data, key) {
  const reason = data?.error?.message ?? data?.error ?? data?.message ?? "";
  return (typeof reason === "string" ? reason : JSON.stringify(reason)).split(key || "\u0000").join("…").slice(0, 200);
}

const textOf = (api, data) => (api === "anthropic" ? (data.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("") : String(data.choices?.[0]?.message?.content ?? ""));

// the text of a streamed answer: Anthropic's content_block_delta events, or OpenAI's chunks
async function readStream(response, api, onText, { key, ...vars }) {
  const decoder = new TextDecoder();
  let pending = "";
  let whole = "";
  const event = (line) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let data;
    try {
      data = JSON.parse(payload);
    } catch {
      return;
    }
    if (data.type === "error" || data.error) throw new AiError("failed", { ...vars, status: 200, detail: reasonOf(data, key) });
    const piece = api === "anthropic" ? (data.type === "content_block_delta" && data.delta?.type === "text_delta" ? data.delta.text : "") : (data.choices?.[0]?.delta?.content ?? "");
    if (piece) {
      whole += piece;
      onText(piece, whole);
    }
  };
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split(/\r\n|\r|\n/);
    pending = lines.pop();
    lines.forEach(event);
  }
  event(pending);
  return whole;
}

async function keyFor(ai) {
  const found = await findKey(ai.provider, urlOf(ai));
  if (!found && PROVIDERS[ai.provider].needsKey) throw new AiError("noKey", { provider: providerName(ai.provider), env: PROVIDERS[ai.provider].keyEnv });
  return found?.key ?? null;
}

// One answer from the model: `system` sets the task, `prompt` is the message. → the text. `key`: the
// key to use, null for none; left out, the saved one (or the environment's)
export async function ask(ai, { system, prompt, maxTokens = 400, signal, timeoutMs, key }) {
  if (key === undefined) key = await keyFor(ai);
  if (PROVIDERS[ai.provider].api === "anthropic") {
    const data = await call(ai, key, "/messages", { model: ai.model, max_tokens: maxTokens, system, messages: [{ role: "user", content: prompt }] }, { signal, timeoutMs });
    return textOf("anthropic", data).trim();
  }
  // OpenAI's newer models take max_completion_tokens; the compatible servers know max_tokens
  const limit = ai.provider === "openai" ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens };
  const data = await call(ai, key, "/chat/completions", { model: ai.model, ...limit, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }, { signal, timeoutMs });
  return textOf("openai", data).trim();
}

// One answer, streamed: `onText`(piece, sofar) hears it as it's written. → the whole text
export async function stream(ai, { system, prompt, maxTokens = 2000, signal, timeoutMs = 120_000, key, onText }) {
  if (key === undefined) key = await keyFor(ai);
  if (PROVIDERS[ai.provider].api === "anthropic") return call(ai, key, "/messages", { model: ai.model, max_tokens: maxTokens, system, messages: [{ role: "user", content: prompt }], stream: true }, { signal, timeoutMs, onText });
  const limit = ai.provider === "openai" ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens };
  return call(ai, key, "/chat/completions", { model: ai.model, ...limit, messages: [{ role: "system", content: system }, { role: "user", content: prompt }], stream: true }, { signal, timeoutMs, onText });
}

// models that don't write text (embeddings, speech, images, moderation) can't suggest a card
const NOT_CHAT = /embed|tts|whisper|transcribe|dall-e|image|moderation|rerank|audio|realtime|search|codex/i;

// the models the endpoint offers, by name (a local server lists the ones downloaded)
export async function listModels(ai, { key, signal } = {}) {
  if (key === undefined) key = await keyFor(ai);
  const data = await call({ ...ai, model: ai.model ?? "" }, key, PROVIDERS[ai.provider].api === "anthropic" ? "/models?limit=1000" : "/models", null, { signal, timeoutMs: 15_000 });
  const list = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const names = list.map((model) => model?.id ?? model?.name).filter((id) => typeof id === "string" && id && !NOT_CHAT.test(id));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

// a tiny request that proves the key, the address and the model work together
export const checkAi = (ai, { key } = {}) => ask(ai, { key, system: "Reply with the single word OK.", prompt: "OK?", maxTokens: 16 });
