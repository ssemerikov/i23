"use strict";

const byId = id => document.getElementById(id);
const fileInput = byId("model-file");
const status = byId("status");
const order = byId("order");
const smoothing = byId("smoothing");
const context = byId("context");
const prefix = byId("prefix");
const suggestions = byId("suggestions");
const completionStatus = byId("completion-status");
const generationStatus = byId("generation-status");
const generated = byId("generated");
const controls = ["settings", "completion-fields", "generation-fields"].map(byId);
let worker;
let sequence = 0;
let suggestionRequest = 0;
let generationRequest = 0;

function clearSuggestions() {
  suggestionRequest = 0;
  suggestions.replaceChildren();
  completionStatus.textContent = "";
}

function suggest() {
  if (!worker || order.disabled || !smoothing.reportValidity()) return;
  clearSuggestions();
  suggestionRequest = ++sequence;
  worker.postMessage({
    type: "suggest",
    id: suggestionRequest,
    text: context.value,
    prefix: prefix.value,
    order: Number(order.value),
    k: smoothing.value === "" ? 1 : smoothing.valueAsNumber
  });
}

fileInput.addEventListener("change", () => {
  worker?.terminate();
  worker = undefined;
  for (const field of controls) field.disabled = true;
  clearSuggestions();
  generationRequest = 0;
  generationStatus.textContent = "";
  generated.hidden = true;
  generated.textContent = "";
  order.replaceChildren();
  const file = fileInput.files[0];
  if (!file) {
    status.textContent = "Виберіть локальний JSON-файл моделі.";
    return;
  }
  status.textContent = `Завантаження ${file.name}…`;
  try {
    worker = new Worker("worker.js");
  } catch {
    status.textContent = "Не вдалося запустити модель. Відкрийте сторінку через локальний HTTP-сервер.";
    return;
  }
  worker.onerror = () => {
    status.textContent = "Помилка браузера під час роботи з моделлю.";
    for (const field of controls) field.disabled = true;
  };
  const loadId = ++sequence;
  worker.onmessage = ({ data }) => {
    if (data.id === loadId) {
      if (data.type === "error") {
        status.textContent = data.message;
        return;
      }
      for (let n = 1; n <= data.order; n++) order.add(new Option(String(n), String(n)));
      order.value = String(data.order);
      for (const field of controls) field.disabled = false;
      status.textContent = `Модель готова · ${file.name} · порядки 1–${data.order}`;
    } else if (data.id === suggestionRequest) {
      if (data.type === "error") {
        completionStatus.textContent = data.message;
        return;
      }
      completionStatus.textContent = data.suggestions.length ? "" : "Немає підказок.";
      for (const { token, p } of data.suggestions) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `${token} · ${(p * 100).toLocaleString("uk-UA", { maximumFractionDigits: 2 })}%`;
        button.addEventListener("click", () => {
          const separator = context.value && !/\s$/.test(context.value) ? " " : "";
          context.value += separator + token + " ";
          prefix.value = "";
          context.focus();
          suggest();
        });
        suggestions.append(button);
      }
    } else if (data.id === generationRequest) {
      generationStatus.textContent = data.type === "error" ? data.message : "Текст згенеровано.";
      if (data.type === "generate") {
        generated.textContent = data.text;
        generated.hidden = false;
      }
    }
  };
  worker.postMessage({ type: "load", id: loadId, file });
});

byId("completion").addEventListener("submit", event => {
  event.preventDefault();
  suggest();
});

for (const input of [context, prefix, order, smoothing]) input.addEventListener("input", clearSuggestions);

byId("generation").addEventListener("submit", event => {
  event.preventDefault();
  generationRequest = ++sequence;
  generationStatus.textContent = "Генерація…";
  generated.hidden = true;
  worker.postMessage({
    type: "generate",
    id: generationRequest,
    text: byId("seed").value,
    length: byId("length").valueAsNumber,
    order: Number(order.value)
  });
});
