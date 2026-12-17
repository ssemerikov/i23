const API_URL = window.location.protocol === "file:"
  ? "http://127.0.0.1:8000/pos"
  : "/pos";

const EXAMPLE_TEXT =
  "The economy's temperature will be taken from several vantage points this week.";

const form = document.getElementById("pos-form");
const textInput = document.getElementById("text-input");
const submitBtn = document.getElementById("submit-btn");
const exampleBtn = document.getElementById("example-btn");
const statusBox = document.getElementById("status");
const resultsSection = document.getElementById("results");
const resultsBody = document.getElementById("results-body");
const tokenCount = document.getElementById("token-count");

function setStatus(message, isError = false) {
  if (!message) {
    statusBox.hidden = true;
    statusBox.textContent = "";
    statusBox.classList.remove("error");
    return;
  }
  statusBox.hidden = false;
  statusBox.textContent = message;
  statusBox.classList.toggle("error", isError);
}

function renderTokens(tokens) {
  resultsBody.replaceChildren();
  for (const item of tokens) {
    const row = document.createElement("tr");

    const wordCell = document.createElement("td");
    wordCell.textContent = item.word;

    const tagCell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "tag-badge";
    badge.textContent = item.tag;
    tagCell.appendChild(badge);

    const descCell = document.createElement("td");
    descCell.textContent = item.description;

    row.append(wordCell, tagCell, descCell);
    resultsBody.appendChild(row);
  }

  tokenCount.textContent = `Токенів: ${tokens.length}`;
  resultsSection.hidden = false;
}

exampleBtn.addEventListener("click", () => {
  textInput.value = EXAMPLE_TEXT;
  textInput.focus();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = textInput.value.trim();
  if (!text) {
    setStatus("Введіть непорожній рядок для аналізу.", true);
    resultsSection.hidden = true;
    return;
  }

  submitBtn.disabled = true;
  setStatus("Виконується розмітка...");

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || `Помилка сервера (${response.status})`);
    }

    setStatus("");
    renderTokens(data.tokens || []);
  } catch (error) {
    resultsSection.hidden = true;
    setStatus(error.message || "Не вдалося виконати запит до сервера.", true);
  } finally {
    submitBtn.disabled = false;
  }
});
