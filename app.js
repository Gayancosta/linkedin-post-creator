/* ========================================
   SysEng AI — Application Logic
   ======================================== */

// --- State ---
const state = {
  apiKey: localStorage.getItem('gemini_api_key') || '',
  voice: 'cloud',
  topic: '',
  library: JSON.parse(localStorage.getItem('syseng_library')) || []
};

// --- DOM Elements ---
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

const els = {
  topic: $('#topic'),
  voiceSelect: $('#voice-select'),
  btnGenerate: $('#generate-btn'),
  
  inputPanel: $('#input-panel'),
  progressPanel: $('#progress-panel'),
  outputContainer: $('#output-container'),
  
  // Output nodes
  outPost: $('#out-post'),
  outArch: $('#out-arch'),
  outHowto: $('#out-howto'),
  outReqs: $('#out-reqs'),
  outDiagram: $('#out-diagram'),
  
  // Tabs
  tabBtns: $$('.tab-btn'),
  tabContents: $$('.tab-content'),
  
  // Actions
  btnCopyPost: $('#btn-copy-post'),
  copyGenerics: $$('.copy-generic'),
  btnSave: $('#btn-save'),
  
  // Library
  libraryList: $('#library-list'),
  emptyLibrary: $('#empty-library'),
  
  // Modal & Toast
  modal: $('#modal-backdrop'),
  apiBtn: $('#api-key-btn'),
  apiStatus: $('#api-key-status'),
  apiInput: $('#api-key-input'),
  btnSaveApi: $('#modal-save'),
  btnCancelApi: $('#modal-cancel'),
  toast: $('#toast')
};

// --- Init ---
function init() {
  updateApiUI();
  renderLibrary();
  
  els.apiBtn.addEventListener('click', showApiModal);
  els.btnCancelApi.addEventListener('click', hideApiModal);
  els.btnSaveApi.addEventListener('click', saveApiKey);
  
  els.btnGenerate.addEventListener('click', handleGenerate);
  els.voiceSelect.addEventListener('change', (e) => state.voice = e.target.value);
  
  els.btnCopyPost.addEventListener('click', () => copyText(els.outPost.textContent));
  
  els.copyGenerics.forEach(btn => {
    btn.addEventListener('click', (e) => {
      const targetId = e.currentTarget.dataset.copytarget;
      copyText($('#' + targetId).innerText); // innerText preserves markdown line breaks somewhat better
    });
  });
  
  els.btnSave.addEventListener('click', saveToLibrary);
  
  // Tabs Setup
  els.tabBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      els.tabBtns.forEach(b => b.classList.remove('active'));
      els.tabContents.forEach(c => c.classList.remove('active'));
      
      const target = e.currentTarget.dataset.target;
      e.currentTarget.classList.add('active');
      $('#' + target).classList.add('active');
    });
  });
}

// --- Utils ---
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  setTimeout(() => els.toast.classList.add('hidden'), 3000);
}

function copyText(text) {
  navigator.clipboard.writeText(text).then(() => showToast("Copied to clipboard!"));
}

// --- API Key Management ---
function updateApiUI() {
  if (state.apiKey) {
    els.apiBtn.classList.add('has-key');
    els.apiStatus.textContent = 'API Key Active';
  } else {
    els.apiBtn.classList.remove('has-key');
    els.apiStatus.textContent = 'Set API Key';
  }
}
function showApiModal() { els.apiInput.value = state.apiKey; els.modal.classList.remove('hidden'); }
function hideApiModal() { els.modal.classList.add('hidden'); }
function saveApiKey() {
  const key = els.apiInput.value.trim();
  if (key) {
    state.apiKey = key;
    localStorage.setItem('gemini_api_key', key);
    updateApiUI();
    hideApiModal();
  }
}

// --- API & Prompt ---
const PERSONAS = {
  cloud: "You are a Principal Cloud Architect. Focus on scalability, high availability, cloud-native services, elasticity, and fault tolerance.",
  security: "You are a Senior Security Specialist. Focus on Zero Trust, encryption, identity access management, compliance, and securing the perimeter.",
  devops: "You are a Lead DevOps Engineer. Focus on CI/CD pipelines, Infrastructure as Code, observability, automation, and deployment strategies.",
  data: "You are a Staff Data Engineer. Focus on data pipelines, storage, ETL/ELT, streaming architectures, and data governance."
};

function buildPrompt(topic) {
  const persona = PERSONAS[state.voice];
  
  return `
${persona}

Your task is to design a robust architecture spec and accompanying social media post based on the following topic/request:
"${topic}"

You must output exactly 5 sections, wrapped in the specific tags provided below. Do not include any text outside of these tags.

[POST]
Write a highly engaging, professional LinkedIn post announcing this architecture or explaining a core insight. Keep it punchy. Single sentence paragraphs. No AI buzzwords (e.g., "delve", "unlock"). End with a question.
[/POST]

[DESCRIPTION]
Write a detailed, high-level Architecture Deep Dive. Use Markdown formatting. Explain the "Why" and the "What". Cover the core components, design decisions, and trade-offs.
[/DESCRIPTION]

[HOW_TO]
Write a Step-by-Step Implementation Guide. Use Markdown. Detail exactly how another engineer would go about building this system from scratch (e.g., Step 1: Provision networking, Step 2: Configure event bus).
[/HOW_TO]

[REQUIREMENTS]
Use Markdown. List the System Requirements. Include:
- Tech Stack recommendations.
- Prerequisites (knowledge or existing infrastructure).
- Scalability & Performance SLAs (e.g., expected latency, throughput).
[/REQUIREMENTS]

[DIAGRAM]
Write a detailed prompt or Mermaid.js code that represents the visual architecture diagram of this system. It should be highly descriptive so an engineer could easily visualize the boxes and arrows.
[/DIAGRAM]
  `;
}

function parseResponse(raw) {
  const sections = {
    post: "No post generated.",
    arch: "No description generated.",
    howto: "No implementation steps generated.",
    reqs: "No requirements generated.",
    diagram: "No diagram generated."
  };

  const getSection = (tagOpen, tagClose) => {
    // Escape tags for regex
    const escapeRegex = (string) => string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`${escapeRegex(tagOpen)}([\\s\\S]*?)${escapeRegex(tagClose)}`, 'i');
    const match = raw.match(regex);
    return match ? match[1].trim() : null;
  };

  const postMatch = getSection('[POST]', '[/POST]');
  if (postMatch) sections.post = postMatch;

  const archMatch = getSection('[DESCRIPTION]', '[/DESCRIPTION]');
  if (archMatch) sections.arch = archMatch;

  const howtoMatch = getSection('[HOW_TO]', '[/HOW_TO]');
  if (howtoMatch) sections.howto = howtoMatch;

  const reqsMatch = getSection('[REQUIREMENTS]', '[/REQUIREMENTS]');
  if (reqsMatch) sections.reqs = reqsMatch;

  const diagMatch = getSection('[DIAGRAM]', '[/DIAGRAM]');
  if (diagMatch) sections.diagram = diagMatch;

  return sections;
}

// --- Generation Flow ---
async function callGemini(prompt) {
  if (!state.apiKey) throw new Error("API Key missing");

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${state.apiKey}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.5, topK: 40 }
    })
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error?.message || "Failed to generate content.");
  }
  const data = await response.json();
  return data.candidates[0].content.parts[0].text;
}

async function handleGenerate() {
  const topic = els.topic.value.trim();
  if (!topic) {
    els.topic.classList.add('shake');
    setTimeout(() => els.topic.classList.remove('shake'), 500);
    showToast("Please enter a topic first!");
    return;
  }
  if (!state.apiKey) { showApiModal(); return; }

  els.inputPanel.classList.add('hidden');
  els.outputContainer.classList.add('hidden');
  els.progressPanel.classList.remove('hidden');

  try {
    const prompt = buildPrompt(topic);
    const raw = await callGemini(prompt);
    const parsed = parseResponse(raw);

    // Render Data
    els.outPost.textContent = parsed.post;
    
    // Parse markdown safely if marked exists, else just text
    if (typeof marked !== 'undefined') {
      els.outArch.innerHTML = marked.parse(parsed.arch);
      els.outHowto.innerHTML = marked.parse(parsed.howto);
      els.outReqs.innerHTML = marked.parse(parsed.reqs);
    } else {
      els.outArch.textContent = parsed.arch;
      els.outHowto.textContent = parsed.howto;
      els.outReqs.textContent = parsed.reqs;
    }
    
    els.outDiagram.textContent = parsed.diagram;

    // Show output
    els.progressPanel.classList.add('hidden');
    els.outputContainer.classList.remove('hidden');
    
    // Switch to first tab
    els.tabBtns[0].click();

  } catch (err) {
    alert(err.message);
    els.progressPanel.classList.add('hidden');
    els.inputPanel.classList.remove('hidden');
  }
}

// --- Library Management ---
function saveToLibrary() {
  const snippet = els.topic.value.trim().substring(0, 30) + '...';
  
  // We need to save the raw markdown/text to re-render it
  // Since we parsed markdown to HTML, we should really save the raw data.
  // For simplicity, we'll extract textContent. In a real app, save 'parsed' object.
  const newItem = {
    id: Date.now().toString(),
    date: new Date().toLocaleDateString(),
    snippet: snippet,
    post: els.outPost.textContent,
    arch: els.outArch.innerHTML, // Storing HTML directly for simplicity
    howto: els.outHowto.innerHTML,
    reqs: els.outReqs.innerHTML,
    diagram: els.outDiagram.textContent
  };
  
  state.library.unshift(newItem);
  localStorage.setItem('syseng_library', JSON.stringify(state.library));
  
  renderLibrary();
  showToast("Archived Specification!");
}

function renderLibrary() {
  if (state.library.length === 0) {
    els.libraryList.innerHTML = '';
    els.libraryList.appendChild(els.emptyLibrary);
    els.emptyLibrary.classList.remove('hidden');
    return;
  }

  els.emptyLibrary.classList.add('hidden');
  els.libraryList.innerHTML = '';

  state.library.forEach(item => {
    const div = document.createElement('div');
    div.className = 'library-item';
    div.textContent = `[${item.date}] ${item.snippet}`;
    
    div.addEventListener('click', () => {
      els.inputPanel.classList.add('hidden');
      els.outputContainer.classList.remove('hidden');
      
      els.outPost.textContent = item.post;
      els.outArch.innerHTML = item.arch;
      els.outHowto.innerHTML = item.howto;
      els.outReqs.innerHTML = item.reqs;
      els.outDiagram.textContent = item.diagram;
      
      els.tabBtns[0].click();
    });

    els.libraryList.appendChild(div);
  });
}

document.addEventListener('DOMContentLoaded', init);
