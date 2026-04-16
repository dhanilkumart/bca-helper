const htmlInput = document.getElementById("html-input");
const htmlFileInput = document.getElementById("html-file-input");
const extractButton = document.getElementById("extract-button");
const copyJsonButton = document.getElementById("copy-json-button");
const copyJsonPreviewButton = document.getElementById("copy-json-preview-button");
const downloadJsonButton = document.getElementById("download-json-button");
const clearButton = document.getElementById("clear-button");
const openAiApiKeyInput = document.getElementById("openai-api-key");
const openAiModelInput = document.getElementById("openai-model");
const askAiButton = document.getElementById("ask-ai-button");
const copyAiButton = document.getElementById("copy-ai-button");
const clearAiButton = document.getElementById("clear-ai-button");
const statusText = document.getElementById("status-text");
const aiStatusText = document.getElementById("ai-status-text");
const questionCount = document.getElementById("question-count");
const optionCount = document.getElementById("option-count");
const selectionSummary = document.getElementById("selection-summary");
const markedCount = document.getElementById("marked-count");
const jsonOutput = document.getElementById("json-output");
const resultsList = document.getElementById("results-list");
const aiAnswersList = document.getElementById("ai-answers-list");

const state = {
  questions: [],
  answers: {},
  aiAnswers: [],
  aiIsLoading: false,
};

const EMOTICON_MAP = {
  no: "(n)",
  yes: "(y)",
};

const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const DEFAULT_AI_MODEL = "gpt-5.4-mini";
const AI_ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          questionId: { type: "string" },
          questionNumber: { type: "string" },
          questionText: { type: "string" },
          selectedOptionLetters: {
            type: "array",
            items: { type: "string" },
          },
          selectedOptionTexts: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: [
          "questionId",
          "questionNumber",
          "questionText",
          "selectedOptionLetters",
          "selectedOptionTexts",
        ],
      },
    },
  },
  required: ["answers"],
};

htmlFileInput.addEventListener("change", handleFileSelection);
extractButton.addEventListener("click", handleExtract);
copyJsonButton.addEventListener("click", handleCopyJson);
copyJsonPreviewButton.addEventListener("click", handleCopyJson);
downloadJsonButton.addEventListener("click", handleDownloadJson);
clearButton.addEventListener("click", handleClear);
openAiApiKeyInput.addEventListener("input", syncAiControls);
openAiModelInput.addEventListener("input", syncAiControls);
askAiButton.addEventListener("click", handleAskAi);
copyAiButton.addEventListener("click", handleCopyAiAnswers);
clearAiButton.addEventListener("click", handleClearAiAnswers);

function handleFileSelection(event) {
  const [file] = event.target.files || [];

  if (!file) {
    return;
  }

  file
    .text()
    .then((text) => {
      htmlInput.value = text;
      setStatus(`Loaded ${file.name}. Ready to extract its English-only questions.`, "success");
    })
    .catch(() => {
      setStatus("Could not read that file. Try pasting the HTML into the editor instead.", "error");
    });
}

function handleExtract() {
  const source = htmlInput.value.trim();

  if (!source) {
    setStatus("Paste or load some quiz HTML first.", "error");
    resetOutput();
    return;
  }

  const questions = extractQuestions(source);

  if (!questions.length) {
    setStatus(
      "No Moodle-style question blocks were found. Check that the pasted HTML still contains the .que question markup.",
      "error"
    );
    resetOutput();
    return;
  }

  state.questions = questions;
  state.answers = {};
  state.aiAnswers = [];
  state.aiIsLoading = false;
  renderOutput();
  setAiStatus("Questions extracted. Paste your API key when you want AI to answer them.", "neutral");

  const multipleCount = questions.filter((question) => question.selectionType === "multiple").length;
  const suffix =
    multipleCount > 0
      ? ` Found ${multipleCount} multi-select question${multipleCount === 1 ? "" : "s"} too.`
      : "";

  setStatus(
    `Extracted ${questions.length} question${questions.length === 1 ? "" : "s"} in English-only mode.${suffix}`,
    "success"
  );
}

async function handleCopyJson() {
  const payload = getJsonPreviewText();

  if (!payload) {
    return;
  }

  try {
    await copyTextToClipboard(payload);
    setStatus("Copied the JSON preview content to your clipboard.", "success");
  } catch {
    setStatus("Clipboard access was blocked, so the JSON could not be copied automatically.", "error");
  }
}

function handleDownloadJson() {
  const payload = getJsonPreviewText();

  if (!payload) {
    return;
  }
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "exam-helper-study-sheet.json";
  link.click();

  setTimeout(() => URL.revokeObjectURL(url), 0);
  setStatus("Downloaded the extracted JSON file.", "success");
}

function handleClear() {
  htmlInput.value = "";
  htmlFileInput.value = "";
  state.questions = [];
  state.answers = {};
  state.aiAnswers = [];
  state.aiIsLoading = false;
  resetOutput();
  setStatus("Cleared the editor and results.", "success");
}

async function handleAskAi() {
  const apiKey = openAiApiKeyInput.value.trim();
  const model = openAiModelInput.value.trim() || DEFAULT_AI_MODEL;
  const questions = getQuestionsFromJsonPreview();

  if (!apiKey) {
    setAiStatus("Paste your OpenAI API key first.", "error");
    return;
  }

  if (!questions) {
    setAiStatus("The JSON preview is not valid JSON right now, so AI cannot read it yet.", "error");
    return;
  }

  if (!questions.length) {
    setAiStatus("Extract some questions first so the JSON preview has data to send.", "error");
    return;
  }

  state.aiIsLoading = true;
  syncAiControls();
  setAiStatus(
    `Sending ${questions.length} question${questions.length === 1 ? "" : "s"} to ${model}...`,
    "working"
  );

  try {
    const response = await fetch(OPENAI_RESPONSES_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(buildAiRequestPayload(questions, model)),
    });

    const data = await response.json();

    if (!response.ok) {
      const message = cleanText(data?.error?.message || response.statusText || "OpenAI request failed.");
      throw new Error(message);
    }

    const responseText = extractResponseText(data);

    if (!responseText) {
      throw new Error("OpenAI returned an empty response.");
    }

    const parsed = JSON.parse(responseText);

    if (!Array.isArray(parsed?.answers) || !parsed.answers.length) {
      throw new Error("OpenAI did not return a usable answer list.");
    }

    const normalizedAnswers = normalizeAiAnswers(parsed, questions);
    const answeredCount = normalizedAnswers.filter((answer) => answer.selectedOptionLetters.length).length;

    if (!answeredCount) {
      throw new Error("OpenAI returned data, but none of the answers matched the available options.");
    }

    state.aiAnswers = normalizedAnswers;
    renderAiAnswers();
    setAiStatus(
      `AI finished ${answeredCount} answer${answeredCount === 1 ? "" : "s"} with ${model}.`,
      "success"
    );
  } catch (error) {
    const fallback =
      "The AI answer request failed. Check the key, model, quota, or network access and try again.";
    const message = error instanceof Error && error.message ? error.message : fallback;
    setAiStatus(message, "error");
  } finally {
    state.aiIsLoading = false;
    syncAiControls();
  }
}

async function handleCopyAiAnswers() {
  const payload = buildAiAnswerText();

  if (!payload) {
    return;
  }

  try {
    await copyTextToClipboard(payload);
    setAiStatus("Copied the AI answer list to your clipboard.", "success");
  } catch {
    setAiStatus("Clipboard access was blocked, so the AI answers could not be copied.", "error");
  }
}

function handleClearAiAnswers() {
  if (!state.aiAnswers.length) {
    return;
  }

  state.aiAnswers = [];
  renderAiAnswers();
  syncAiControls();
  setAiStatus("Cleared the AI answers.", "success");
}

function extractQuestions(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const questionBlocks = Array.from(doc.querySelectorAll(".que"));

  return questionBlocks
    .map((block, index) => mapQuestionBlock(block, index))
    .filter(Boolean);
}

function mapQuestionBlock(block, index) {
  const questionNumber = cleanText(block.querySelector(".qno")?.textContent || `${index + 1}`);
  const questionText = extractEnglishLine(block.querySelector(".qtext"));
  const optionLabels = Array.from(block.querySelectorAll('.answer [data-region="answer-label"]'));
  const selectionType = detectSelectionType(block);
  const options = optionLabels
    .map((labelNode, optionIndex) => mapOption(labelNode, optionIndex))
    .filter((option) => option.text);

  if (!questionText || !options.length) {
    return null;
  }

  return {
    questionNumber,
    questionId: block.id || `question-${index + 1}`,
    selectionType,
    questionText,
    options,
  };
}

function mapOption(labelNode, optionIndex) {
  const letterSource = labelNode.querySelector(".answernumber")?.textContent;
  const optionTextNode = labelNode.querySelector(".flex-fill") || labelNode;

  return {
    letter: extractOptionLetter(letterSource, optionIndex),
    text: extractEnglishLine(optionTextNode),
  };
}

function detectSelectionType(block) {
  if (block.querySelector('.answer input[type="checkbox"]')) {
    return "multiple";
  }

  if (block.querySelector('.answer input[type="radio"]')) {
    return "single";
  }

  return "unknown";
}

function extractEnglishLine(node) {
  if (!node) {
    return "";
  }

  const lines = collectLogicalLines(node)
    .map((line) => cleanText(line))
    .filter(Boolean);

  if (!lines.length) {
    return "";
  }

  const firstNonHindiLine = lines.find((line) => !containsDevanagari(line));
  return firstNonHindiLine || lines[0];
}

function collectLogicalLines(root) {
  const lines = [[]];

  walkNode(root, lines);

  return lines.map((parts) => parts.join(""));
}

function walkNode(node, lines) {
  const activeLine = () => lines[lines.length - 1];

  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      activeLine().push(child.textContent || "");
      return;
    }

    if (child.nodeType !== Node.ELEMENT_NODE) {
      return;
    }

    const tagName = child.tagName.toUpperCase();

    if (tagName === "BR") {
      if (activeLine().length) {
        lines.push([]);
      }
      return;
    }

    if (tagName === "IMG") {
      activeLine().push(resolveImageText(child));
      return;
    }

    if (tagName === "SCRIPT" || tagName === "STYLE") {
      return;
    }

    walkNode(child, lines);
  });
}

function resolveImageText(imageNode) {
  const rawAlt = cleanText(imageNode.getAttribute("alt") || imageNode.getAttribute("title") || "");
  const mapped = EMOTICON_MAP[rawAlt.toLowerCase()];

  if (mapped) {
    return mapped;
  }

  return rawAlt ? ` ${rawAlt} ` : "";
}

function extractOptionLetter(rawLetter, fallbackIndex) {
  const match = String(rawLetter || "").match(/[A-Z]/i);

  if (match) {
    return match[0].toUpperCase();
  }

  return String.fromCharCode(65 + fallbackIndex);
}

function containsDevanagari(value) {
  return /[\u0900-\u097F]/.test(value);
}

function cleanText(value) {
  return String(value || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function getJsonPreviewText() {
  return jsonOutput.innerText || jsonOutput.textContent || "";
}

function getQuestionsFromJsonPreview() {
  const payload = getJsonPreviewText();

  if (!payload) {
    return [];
  }

  try {
    const parsed = JSON.parse(payload);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return null;
  }
}

function buildAiRequestPayload(questions, model) {
  return {
    model,
    store: false,
    temperature: 0.2,
    text: {
      verbosity: "low",
      format: {
        type: "json_schema",
        name: "study_answers",
        description: "Suggested answers for study questions in the original order.",
        strict: true,
        schema: AI_ANSWER_SCHEMA,
      },
    },
    input: [
      {
        role: "system",
        content:
          "You are a study assistant. Answer each multiple choice question using only the supplied options. For single-select questions, choose exactly one option. For multiple-select questions, return every option that is most likely correct. Preserve questionId, questionNumber, and questionText exactly as given.",
      },
      {
        role: "user",
        content: `Answer this quiz JSON for study purposes:\n\n${JSON.stringify(questions, null, 2)}`,
      },
    ],
  };
}

function extractResponseText(responseData) {
  if (typeof responseData?.output_text === "string" && responseData.output_text) {
    return responseData.output_text;
  }

  const messages = Array.isArray(responseData?.output) ? responseData.output : [];

  for (const item of messages) {
    if (item?.type !== "message" || !Array.isArray(item.content)) {
      continue;
    }

    for (const part of item.content) {
      if (part?.type === "output_text" && typeof part.text === "string") {
        return part.text;
      }
    }
  }

  return "";
}

function normalizeAiAnswers(payload, questions) {
  const rawAnswers = Array.isArray(payload?.answers) ? payload.answers : [];
  const answerById = new Map();
  const answerByNumber = new Map();

  rawAnswers.forEach((answer) => {
    const questionId = cleanText(answer?.questionId);
    const questionNumber = cleanText(answer?.questionNumber);

    if (questionId) {
      answerById.set(questionId, answer);
    }

    if (questionNumber) {
      answerByNumber.set(questionNumber, answer);
    }
  });

  return questions.map((question) => {
    const source =
      answerById.get(String(question.questionId)) ||
      answerByNumber.get(String(question.questionNumber)) ||
      null;

    const selectedLetters = getNormalizedAnswerLetters(source, question);
    const selectedTexts = selectedLetters.map((letter) => {
      const option = question.options.find((entry) => entry.letter === letter);
      return option?.text || "";
    });

    return {
      questionId: question.questionId,
      questionNumber: question.questionNumber,
      questionText: question.questionText,
      selectedOptionLetters: selectedLetters,
      selectedOptionTexts: selectedTexts,
    };
  });
}

function getNormalizedAnswerLetters(source, question) {
  const optionMap = new Map(question.options.map((option) => [option.letter, option]));
  const selectedLetters = Array.isArray(source?.selectedOptionLetters)
    ? source.selectedOptionLetters
        .map((value) => cleanText(value).toUpperCase())
        .filter((value) => optionMap.has(value))
    : [];

  const matchedFromText = Array.isArray(source?.selectedOptionTexts)
    ? source.selectedOptionTexts
        .map((value) => cleanText(value).toLowerCase())
        .map((value) =>
          question.options.find((option) => cleanText(option.text).toLowerCase() === value)?.letter || ""
        )
        .filter((value) => optionMap.has(value))
    : [];

  const merged = Array.from(new Set([...selectedLetters, ...matchedFromText]));

  if (question.selectionType === "single" && merged.length > 1) {
    return merged.slice(0, 1);
  }

  return merged;
}

async function copyTextToClipboard(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const helper = document.createElement("textarea");

  helper.value = value;
  helper.setAttribute("readonly", "readonly");
  helper.style.position = "fixed";
  helper.style.opacity = "0";
  helper.style.pointerEvents = "none";

  document.body.appendChild(helper);
  helper.focus();
  helper.select();
  helper.setSelectionRange(0, helper.value.length);

  const copied = document.execCommand("copy");

  document.body.removeChild(helper);

  if (!copied) {
    throw new Error("Copy failed");
  }
}

function renderOutput() {
  const totalOptions = state.questions.reduce((sum, question) => sum + question.options.length, 0);
  const singleCount = state.questions.filter((question) => question.selectionType === "single").length;
  const multipleCount = state.questions.filter((question) => question.selectionType === "multiple").length;

  questionCount.textContent = String(state.questions.length);
  optionCount.textContent = String(totalOptions);
  selectionSummary.textContent = buildSelectionSummary(singleCount, multipleCount);
  markedCount.textContent = String(countMarkedQuestions());
  jsonOutput.textContent = JSON.stringify(state.questions, null, 2);

  copyJsonButton.disabled = false;
  copyJsonPreviewButton.disabled = false;
  downloadJsonButton.disabled = false;
  renderQuestionCards();
  renderAiAnswers();
  syncAiControls();
}

function buildSelectionSummary(singleCount, multipleCount) {
  if (!singleCount && !multipleCount) {
    return "Unknown";
  }

  if (singleCount && !multipleCount) {
    return `${singleCount} single`;
  }

  if (!singleCount && multipleCount) {
    return `${multipleCount} multiple`;
  }

  return `${singleCount} single, ${multipleCount} multiple`;
}

function renderQuestionCards() {
  if (!resultsList) {
    return;
  }

  resultsList.innerHTML = "";

  state.questions.forEach((question) => {
    const card = document.createElement("article");
    const top = document.createElement("div");
    const questionPill = document.createElement("span");
    const typePill = document.createElement("span");
    const heading = document.createElement("h4");
    const hint = document.createElement("p");
    const list = document.createElement("ul");

    card.className = "question-card";
    top.className = "question-card__top";
    questionPill.className = "pill pill--question";
    typePill.className = "pill pill--type";
    hint.className = "question-card__hint";
    list.className = "option-list";

    questionPill.textContent = `Question ${question.questionNumber}`;
    typePill.textContent = question.selectionType === "multiple" ? "Checkbox" : "Radio";
    heading.textContent = question.questionText;
    hint.textContent = "Mark your own answer here. Click the same option again to clear it.";

    question.options.forEach((option) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      const badge = document.createElement("span");
      const text = document.createElement("span");
      const selected = isOptionSelected(question, option.letter);

      button.type = "button";
      button.className = `choice-button${selected ? " is-selected" : ""}`;
      button.setAttribute("aria-pressed", selected ? "true" : "false");
      badge.className = "option-badge";
      badge.textContent = option.letter;
      text.textContent = option.text;

      button.addEventListener("click", () => {
        toggleChoice(question, option.letter);
      });

      button.appendChild(badge);
      button.appendChild(text);
      item.appendChild(button);
      list.appendChild(item);
    });

    top.appendChild(questionPill);
    top.appendChild(typePill);
    card.appendChild(top);
    card.appendChild(heading);
    card.appendChild(hint);
    card.appendChild(list);
    resultsList.appendChild(card);
  });
}

function isOptionSelected(question, letter) {
  const current = state.answers[question.questionId];

  if (question.selectionType === "multiple") {
    return Array.isArray(current) && current.includes(letter);
  }

  return current === letter;
}

function toggleChoice(question, letter) {
  const key = question.questionId;
  const current = state.answers[key];

  if (question.selectionType === "multiple") {
    const next = Array.isArray(current) ? [...current] : [];
    const existingIndex = next.indexOf(letter);

    if (existingIndex >= 0) {
      next.splice(existingIndex, 1);
    } else {
      next.push(letter);
      next.sort();
    }

    if (next.length) {
      state.answers[key] = next;
    } else {
      delete state.answers[key];
    }
  } else if (current === letter) {
    delete state.answers[key];
  } else {
    state.answers[key] = letter;
  }

  renderOutput();
}

function countMarkedQuestions() {
  return state.questions.reduce((count, question) => {
    const answer = state.answers[question.questionId];

    if (Array.isArray(answer)) {
      return count + (answer.length > 0 ? 1 : 0);
    }

    return count + (answer ? 1 : 0);
  }, 0);
}

function getSelectedOptions(question) {
  const answer = state.answers[question.questionId];

  if (Array.isArray(answer)) {
    return question.options.filter((option) => answer.includes(option.letter));
  }

  if (typeof answer === "string" && answer) {
    return question.options.filter((option) => option.letter === answer);
  }

  return [];
}

function buildAiAnswerText() {
  if (!state.aiAnswers.length) {
    return "";
  }

  return state.aiAnswers
    .map((answer) => {
      const summary = formatAiAnswerSummary(answer);
      return `Question ${answer.questionNumber}, ${answer.questionText}\nAns : ${summary}`;
    })
    .join("\n\n");
}

function formatAiAnswerSummary(answer) {
  if (!answer.selectedOptionLetters.length) {
    return "Not available";
  }

  return answer.selectedOptionLetters
    .map((letter, index) => {
      const text = answer.selectedOptionTexts[index] || "";
      return text ? `${letter} - ${text}` : letter;
    })
    .join(" | ");
}

function renderAiAnswers() {
  aiAnswersList.innerHTML = "";

  if (!state.aiAnswers.length) {
    aiAnswersList.innerHTML = `
      <article class="empty-state">
        <h4>No AI answers yet</h4>
        <p>Once you run Ask AI, the question list with answers will appear here.</p>
      </article>
    `;
    return;
  }

  state.aiAnswers.forEach((answer) => {
    const card = document.createElement("article");
    const top = document.createElement("div");
    const questionPill = document.createElement("span");
    const typePill = document.createElement("span");
    const heading = document.createElement("h4");
    const answerLine = document.createElement("p");

    card.className = "question-card ai-answer-card";
    top.className = "question-card__top";
    questionPill.className = "pill pill--question";
    typePill.className = "pill pill--ai";
    answerLine.className = "ai-answer-line";

    questionPill.textContent = `Question ${answer.questionNumber}`;
    typePill.textContent = "AI Answer";
    heading.textContent = answer.questionText;
    answerLine.textContent = `Ans : ${formatAiAnswerSummary(answer)}`;

    top.appendChild(questionPill);
    top.appendChild(typePill);
    card.appendChild(top);
    card.appendChild(heading);
    card.appendChild(answerLine);
    aiAnswersList.appendChild(card);
  });
}

function resetOutput() {
  state.questions = [];
  state.answers = {};
  state.aiAnswers = [];
  state.aiIsLoading = false;
  questionCount.textContent = "0";
  optionCount.textContent = "0";
  selectionSummary.textContent = "None yet";
  markedCount.textContent = "0";
  jsonOutput.textContent = "[]";
  copyJsonButton.disabled = true;
  copyJsonPreviewButton.disabled = true;
  downloadJsonButton.disabled = true;
  if (resultsList) {
    resultsList.innerHTML = `
      <article class="empty-state">
        <h4>No questions extracted yet</h4>
        <p>Once you paste some HTML, the question cards will appear here.</p>
      </article>
    `;
  }
  resetAiOutput();
  syncAiControls();
}

function setStatus(message, tone) {
  statusText.textContent = message;
  statusText.classList.remove("status-success", "status-error");

  if (tone === "success") {
    statusText.classList.add("status-success");
  }

  if (tone === "error") {
    statusText.classList.add("status-error");
  }
}

function resetAiOutput() {
  aiAnswersList.innerHTML = `
    <article class="empty-state">
      <h4>No AI answers yet</h4>
      <p>Once you run Ask AI, the question list with answers will appear here.</p>
    </article>
  `;
  setAiStatus("Extract questions first, paste your API key, then run Ask AI.", "neutral");
}

function setAiStatus(message, tone) {
  aiStatusText.textContent = message;
  aiStatusText.classList.remove(
    "assistant-note--success",
    "assistant-note--error",
    "assistant-note--working"
  );

  if (tone === "success") {
    aiStatusText.classList.add("assistant-note--success");
  }

  if (tone === "error") {
    aiStatusText.classList.add("assistant-note--error");
  }

  if (tone === "working") {
    aiStatusText.classList.add("assistant-note--working");
  }
}

function syncAiControls() {
  const hasQuestions = state.questions.length > 0;
  const hasApiKey = Boolean(openAiApiKeyInput.value.trim());
  const hasAiAnswers = state.aiAnswers.length > 0;

  askAiButton.disabled = !hasQuestions || !hasApiKey || state.aiIsLoading;
  copyAiButton.disabled = !hasAiAnswers || state.aiIsLoading;
  clearAiButton.disabled = !hasAiAnswers || state.aiIsLoading;
  openAiApiKeyInput.disabled = state.aiIsLoading;
  openAiModelInput.disabled = state.aiIsLoading;
  askAiButton.textContent = state.aiIsLoading ? "Asking AI..." : "Ask AI";
}

syncAiControls();
