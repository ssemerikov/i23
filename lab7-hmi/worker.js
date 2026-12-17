"use strict";

const START = 0;
const END = 1;
const UNKNOWN = 2;
const MAX_TOKEN = 4096;
const SPACE = "\\t\\v\\f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const WORDS = new RegExp(`[\\p{L}\\p{N}_'’]+|[^${SPACE}]`, "gu");
const WHITESPACE = new RegExp(`[^${SPACE}]+`, "gu");

class LanguageModel {
  constructor(data) {
    const { version, mode, tokenLimit, tokens, orders } = data;
    if (version !== 1 || !["words", "whitespace"].includes(mode) || tokenLimit !== MAX_TOKEN ||
        !Array.isArray(tokens) || tokens.slice(0, 3).join(" ") !== "<s> </s> <unk>" ||
        !Array.isArray(orders) || !orders.length) {
      throw new Error("Виберіть JSON, створений командою export.");
    }
    this.mode = mode;
    this.tokens = tokens;
    this.ids = new Map();
    for (let id = UNKNOWN; id < tokens.length; id++) {
      if (typeof tokens[id] !== "string") throw new Error("Пошкоджений словник.");
      this.ids.set(tokens[id], id);
    }
    this.orders = orders.map((entries, index) => {
      const stride = index + 2;
      if (!Array.isArray(entries) || !entries.length || entries.length % stride) {
        throw new Error("Пошкоджена таблиця переходів.");
      }
      let wideCounts = false;
      for (let i = stride - 1; i < entries.length; i += stride) {
        const count = entries[i];
        if (!Number.isSafeInteger(count) || count < 1 ||
            !Number.isInteger(entries[i - 1]) || entries[i - 1] < END || entries[i - 1] >= tokens.length) {
          throw new Error("Некоректні частоти або номери токенів.");
        }
        wideCounts ||= count > 0xffffffff;
      }
      return wideCounts ? new Float64Array(entries) : new Uint32Array(entries);
    });
  }

  history(text, order) {
    const line = text.slice(Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r")) + 1);
    const history = Array(order - 1).fill(START);
    const pattern = this.mode === "words" ? WORDS : WHITESPACE;
    for (const [token] of line.matchAll(pattern)) {
      // Only count code points when UTF-16 length might exceed the limit.
      const word = token.length > MAX_TOKEN && [...token].length > MAX_TOKEN ?
        this.tokens[UNKNOWN] : token.toLowerCase();
      history.push(this.ids.get(word) ?? UNKNOWN);
    }
    return history.slice(history.length - order + 1);
  }

  compare(table, offset, width, history) {
    const start = history.length - width;
    for (let i = 0; i < width; i++) {
      const diff = table[offset + i] - history[start + i];
      if (diff) return diff;
    }
    return 0;
  }

  boundary(table, stride, history, upper) {
    let low = 0;
    let high = table.length / stride;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const diff = this.compare(table, middle * stride, stride - 2, history);
      if (diff < 0 || (upper && diff === 0)) low = middle + 1;
      else high = middle;
    }
    return low * stride;
  }

  *ranges(history, order) {
    for (let n = order; n >= 1; n--) {
      const table = this.orders[n - 1];
      const stride = n + 1;
      const start = this.boundary(table, stride, history, false);
      const end = this.boundary(table, stride, history, true);
      if (start < end) yield { table, stride, start, end };
    }
  }

  suggest(text, prefix, order, k) {
    const normalized = prefix.toLowerCase();
    for (const { table, stride, start, end } of this.ranges(this.history(text, order), order)) {
      let total = 0;
      const best = [];
      for (let i = start + stride - 2; i < end; i += stride) {
        const token = table[i];
        const count = table[i + 1];
        total += count;
        if (token > UNKNOWN && this.tokens[token].startsWith(normalized)) {
          const last = best[4];
          if (!last || count > last.count) {
            best.push({ token, count });
            best.sort((a, b) => b.count - a.count || a.token - b.token);
            if (best.length > 5) best.pop();
          }
        }
      }
      if (best.length) {
        const denominator = total + k * (this.tokens.length - 1);
        return best.map(({ token, count }) => ({ token: this.tokens[token], p: (count + k) / denominator }));
      }
    }
    return [];
  }

  sample(history, order, atStart) {
    for (const { table, stride, start, end } of this.ranges(history, order)) {
      const first = start + stride - 2;
      let total = 0;
      for (let i = first; i < end; i += stride) {
        if (!atStart || table[i] !== END) total += table[i + 1];
      }
      if (!total) continue;
      let pick = Math.random() * total;
      for (let i = first; i < end; i += stride) {
        if (atStart && table[i] === END) continue;
        pick -= table[i + 1];
        if (pick < 0) return table[i];
      }
    }
    throw new Error("Модель не містить продовжень для генерації.");
  }

  generate(seed, length, order) {
    const history = this.history(seed, order);
    let atStart = !seed.split(/[\r\n]/).at(-1).trim();
    let text = seed;
    let emitted = 0;
    while (emitted < length) {
      const token = this.sample(history, order, atStart);
      if (token === END) {
        history.fill(START);
        atStart = true;
        text += "\n";
        continue;
      }
      if (text && !/\s$/.test(text)) text += " ";
      text += this.tokens[token];
      if (history.length) {
        history.shift();
        history.push(token);
      }
      atStart = false;
      emitted++;
    }
    return text;
  }
}

let model;
self.onmessage = async ({ data: request }) => {
  const { type, id } = request;
  const reply = payload => self.postMessage({ id, ...payload });
  try {
    if (type === "load") {
      model = undefined;
      model = new LanguageModel(JSON.parse(await request.file.text()));
      reply({ type: "ready", order: model.orders.length });
      return;
    }
    if (!model) throw new Error("Спочатку виберіть модель.");
    const { text, order = model.orders.length } = request;
    if (!Number.isInteger(order) || order < 1 || order > model.orders.length) {
      throw new Error("Виберіть доступний порядок моделі.");
    }
    if (type === "suggest") {
      const { prefix = "", k = 1 } = request;
      if (!Number.isFinite(k) || k < 0) throw new Error("Введіть невід’ємне значення k.");
      reply({ type, suggestions: model.suggest(text, prefix, order, k) });
    } else if (type === "generate") {
      const { length } = request;
      if (!Number.isSafeInteger(length) || length < 1 || length > 10000) {
        throw new Error("Введіть довжину від 1 до 10 000 токенів.");
      }
      reply({ type, text: model.generate(text, length, order) });
    }
  } catch (error) {
    reply({ type: "error", message: error instanceof SyntaxError ? "Файл не містить коректного JSON." : error.message });
  }
};
