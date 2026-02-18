/*
  app.js — StudyAI
  ================
  Lógica principal de la aplicación.
  Flujo:
  1. Usuario guarda su API Key de Google Gemini
  2. Sube un PDF → PDF.js extrae el texto en el navegador
  3. Configura número/tipo/dificultad de preguntas
  4. Se envía el texto a la API de Gemini y el modelo genera las preguntas en JSON
  5. Se renderiza el quiz interactivo
  6. Al final se muestra el puntaje
*/

// ============================================================
// CONFIGURACIÓN DE PDF.JS
// Necesario para que PDF.js pueda usar su worker (proceso
// separado para no bloquear la UI del navegador)
// ============================================================
pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// ============================================================
// ESTADO GLOBAL DE LA APLICACIÓN
// Guardamos todo en un objeto para tener control central
// ============================================================
const state = {
  apiKey: localStorage.getItem('studyai_apikey') || '',
  pdfText: '',
  pdfName: '',
  pdfPages: 0,
  questions: [],
  answers: {},
  numQuestions: 5,
};

// ============================================================
// REFERENCIAS A ELEMENTOS DEL DOM
// Las guardamos en variables para no buscarlas cada vez
// con querySelector — más eficiente
// ============================================================
const el = {
  apiKeyInput:        document.getElementById('apiKeyInput'),
  saveApiBtn:         document.getElementById('saveApiBtn'),
  apiStatus:          document.getElementById('apiStatus'),
  dropZone:           document.getElementById('dropZone'),
  fileInput:          document.getElementById('fileInput'),
  fileInfo:           document.getElementById('fileInfo'),
  fileName:           document.getElementById('fileName'),
  filePages:          document.getElementById('filePages'),
  removeFile:         document.getElementById('removeFile'),
  numMinus:           document.getElementById('numMinus'),
  numPlus:            document.getElementById('numPlus'),
  numDisplay:         document.getElementById('numDisplay'),
  questionType:       document.getElementById('questionType'),
  difficulty:         document.getElementById('difficulty'),
  langOutput:         document.getElementById('langOutput'),
  generateBtn:        document.getElementById('generateBtn'),
  loadingSection:     document.getElementById('loadingSection'),
  loadingText:        document.getElementById('loadingText'),
  quizSection:        document.getElementById('quizSection'),
  quizMeta:           document.getElementById('quizMeta'),
  newQuizBtn:         document.getElementById('newQuizBtn'),
  progressFill:       document.getElementById('progressFill'),
  progressText:       document.getElementById('progressText'),
  questionsContainer: document.getElementById('questionsContainer'),
  checkAnswersBtn:    document.getElementById('checkAnswersBtn'),
  resultsPanel:       document.getElementById('resultsPanel'),
  scoreNumber:        document.getElementById('scoreNumber'),
  scoreTotal:         document.getElementById('scoreTotal'),
  scoreLabel:         document.getElementById('scoreLabel'),
  retryBtn:           document.getElementById('retryBtn'),
  errorToast:         document.getElementById('errorToast'),
  errorMsg:           document.getElementById('errorMsg'),
  closeToast:         document.getElementById('closeToast'),
};

// ============================================================
// INICIALIZACIÓN
// Si ya había una API key guardada en localStorage, la cargamos
// para que el usuario no tenga que escribirla cada vez
// ============================================================
if (state.apiKey) {
  el.apiKeyInput.value = state.apiKey;
  setApiStatus('ok', '✓ API key cargada');
}

// ============================================================
// GUARDAR API KEY
// CAMBIO: Gemini usa claves que empiezan con "AIza"
// en lugar de "sk-ant-" que usaba Anthropic
// ============================================================
el.saveApiBtn.addEventListener('click', () => {
  const key = el.apiKeyInput.value.trim();
  if (!key || !key.startsWith('AIza')) {
    setApiStatus('err', '✗ La clave debe empezar con AIza');
    return;
  }
  state.apiKey = key;
  localStorage.setItem('studyai_apikey', key);
  setApiStatus('ok', '✓ API key guardada correctamente');
});

function setApiStatus(type, msg) {
  el.apiStatus.textContent = msg;
  el.apiStatus.className = 'status-indicator ' + type;
}

// ============================================================
// DRAG & DROP
// Soportamos arrastrar archivos y hacer clic para seleccionar
// ============================================================
el.dropZone.addEventListener('click', () => el.fileInput.click());

el.fileInput.addEventListener('change', (e) => {
  if (e.target.files[0]) handleFile(e.target.files[0]);
});

el.dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  el.dropZone.classList.add('drag-over');
});

el.dropZone.addEventListener('dragleave', () => {
  el.dropZone.classList.remove('drag-over');
});

el.dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  el.dropZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file && file.type === 'application/pdf') {
    handleFile(file);
  } else {
    showError('Solo se aceptan archivos PDF');
  }
});

el.removeFile.addEventListener('click', () => {
  state.pdfText = '';
  state.pdfName = '';
  state.pdfPages = 0;
  el.fileInfo.classList.add('hidden');
  el.dropZone.classList.remove('hidden');
  el.fileInput.value = '';
  updateGenerateBtn();
});

// ============================================================
// PROCESAR PDF CON PDF.JS
// Lee el archivo en el navegador y extrae el texto página
// por página. No necesitamos servidor para esto.
// ============================================================
async function handleFile(file) {
  if (file.type !== 'application/pdf') {
    showError('El archivo debe ser un PDF');
    return;
  }

  state.pdfName = file.name;
  el.fileName.textContent = file.name;
  el.filePages.textContent = 'Leyendo...';
  el.fileInfo.classList.remove('hidden');
  el.dropZone.classList.add('hidden');

  try {
    const arrayBuffer = await readFileAsArrayBuffer(file);
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    state.pdfPages = pdf.numPages;
    el.filePages.textContent = `${pdf.numPages} páginas`;

    const pageTexts = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const pageText = textContent.items.map(item => item.str).join(' ');
      pageTexts.push(pageText);
    }

    state.pdfText = pageTexts.join('\n\n');

    if (state.pdfText.trim().length < 50) {
      showError('No se pudo extraer texto del PDF. Puede ser un PDF escaneado sin OCR.');
      el.fileInfo.classList.add('hidden');
      el.dropZone.classList.remove('hidden');
      state.pdfText = '';
      return;
    }

    updateGenerateBtn();

  } catch (err) {
    showError('Error al leer el PDF: ' + err.message);
    el.fileInfo.classList.add('hidden');
    el.dropZone.classList.remove('hidden');
  }
}

// Convierte File a ArrayBuffer — es lo que PDF.js necesita
function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = () => reject(new Error('Error al leer el archivo'));
    reader.readAsArrayBuffer(file);
  });
}

// ============================================================
// CONTROL NUMÉRICO DE PREGUNTAS
// Limitamos entre 1 y 20 preguntas
// ============================================================
el.numMinus.addEventListener('click', () => {
  if (state.numQuestions > 1) {
    state.numQuestions--;
    el.numDisplay.textContent = state.numQuestions;
  }
});

el.numPlus.addEventListener('click', () => {
  if (state.numQuestions < 20) {
    state.numQuestions++;
    el.numDisplay.textContent = state.numQuestions;
  }
});

// ============================================================
// BOTÓN GENERAR
// Solo se activa si hay PDF cargado Y API key guardada
// ============================================================
function updateGenerateBtn() {
  const ready = state.pdfText.length > 0 && state.apiKey.length > 0;
  el.generateBtn.disabled = !ready;
}

el.apiKeyInput.addEventListener('input', updateGenerateBtn);

// ============================================================
// GENERAR PREGUNTAS — EVENTO PRINCIPAL
// ============================================================
el.generateBtn.addEventListener('click', generateQuestions);

async function generateQuestions() {
  if (!state.apiKey) {
    showError('Primero guarda tu API key de Gemini');
    return;
  }
  if (!state.pdfText) {
    showError('Primero sube un PDF');
    return;
  }

  showLoading('Analizando el contenido del PDF...');

  try {
    const questions = await callGeminiAPI();
    state.questions = questions;
    state.answers = {};
    hideLoading();
    renderQuiz();
  } catch (err) {
    hideLoading();
    showError(err.message);
  }
}

// ============================================================
// LLAMADA A LA API DE GOOGLE GEMINI
//
// CAMBIOS RESPECTO A ANTHROPIC:
//
// 1. URL: Gemini usa https://generativelanguage.googleapis.com
//    La API key va como ?key=... en la URL (query param),
//    NO en los headers como hacía Anthropic.
//
// 2. Headers: Solo se necesita Content-Type.
//    Se eliminaron: x-api-key, anthropic-version y
//    anthropic-dangerous-direct-browser-access.
//
// 3. Body: Gemini usa:
//      { contents: [{ parts: [{ text: "..." }] }] }
//    Anthropic usaba:
//      { messages: [{ role: "user", content: "..." }] }
//
// 4. Respuesta: Gemini devuelve el texto en:
//      data.candidates[0].content.parts[0].text
//    Anthropic lo devolvía en:
//      data.content[0].text
//
// 5. Modelo: "gemini-2.0-flash" — rápido y económico
// ============================================================
async function callGeminiAPI() {
  const type = el.questionType.value;
  const diff = el.difficulty.value;
  const lang = el.langOutput.value;
  const num  = state.numQuestions;

  // Limitamos el texto a ~15,000 caracteres para no exceder
  // el límite del contexto y mantener costos bajos
  const textPreview = state.pdfText.slice(0, 15000);

  const langInstruction = {
    auto: 'Use the same language as the document.',
    es:   'Generate all questions and answers in Spanish.',
    en:   'Generate all questions and answers in English.',
  }[lang];

  const typeInstruction = {
    multiple:  `Generate ${num} multiple choice questions, each with 4 options (A, B, C, D), exactly one correct answer, and a brief explanation.`,
    open:      `Generate ${num} open-ended questions. For each, provide a model answer.`,
    truefalse: `Generate ${num} true/false questions. For each, indicate the correct answer and explain why.`,
    mixed:     `Generate a mix of question types: some multiple choice (4 options), some true/false, and some open-ended. Total: ${num} questions.`,
  }[type];

  const diffMap = {
    easy:   'easy and suitable for beginners — focus on basic recall and simple concepts',
    medium: 'intermediate — include some analysis and application of concepts',
    hard:   'challenging — require deep understanding, inference, and critical thinking',
  };

  const prompt = `
You are an expert educator. Analyze the following document and generate study questions.

Instructions:
- ${typeInstruction}
- Difficulty: ${diffMap[diff]}
- ${langInstruction}
- Base questions ONLY on the document content provided.
- Return ONLY a valid JSON array. No markdown, no explanation outside the JSON.

JSON format to use:
[
  {
    "type": "multiple" | "open" | "truefalse",
    "question": "Question text here",
    "options": ["A. ...", "B. ...", "C. ...", "D. ..."],
    "correctAnswer": "A" | "B" | "C" | "D" | "true" | "false" | "model answer text",
    "explanation": "Brief explanation of the correct answer"
  }
]

Document content:
---
${textPreview}
---

Generate the questions now:`;

  el.loadingText.textContent = 'Gemini está generando tus preguntas...';

  // CAMBIO: La API key va en la URL como ?key=...
  // Gemini no usa headers de autenticación como Anthropic
  const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${state.apiKey}`;

  const response = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: {
      // CAMBIO: Solo Content-Type. Eliminamos todos los headers
      // propietarios de Anthropic que ya no aplican aquí.
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      // CAMBIO: Estructura del body para Gemini.
      // "contents" con "parts" en lugar de "messages" con "role/content"
      contents: [
        {
          parts: [
            { text: prompt }
          ]
        }
      ],
      // CAMBIO: generationConfig reemplaza los parámetros de nivel
      // superior de Anthropic. max_tokens se llama maxOutputTokens.
      generationConfig: {
        maxOutputTokens: 4096,
        temperature: 0.7,
      }
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    if (response.status === 400) throw new Error('API key inválida o request incorrecto. Verifica tu clave de Gemini.');
    if (response.status === 403) throw new Error('Sin permisos. Verifica que Gemini API esté habilitada en tu proyecto de Google Cloud.');
    if (response.status === 429) throw new Error('Límite de peticiones alcanzado. Espera un momento.');
    throw new Error(errorData.error?.message || `Error de API: ${response.status}`);
  }

  const data = await response.json();

  // CAMBIO: Lectura de la respuesta de Gemini
  // Anthropic: data.content[0].text
  // Gemini:    data.candidates[0].content.parts[0].text
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!rawText) {
    throw new Error('Gemini no devolvió contenido. Intenta de nuevo.');
  }

  try {
    const jsonMatch = rawText.match(/\[[\s\S]*\]/);
    if (!jsonMatch) throw new Error('No se encontró JSON en la respuesta');
    const questions = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error('El JSON no contiene preguntas');
    }
    return questions;
  } catch (e) {
    console.error('Raw response:', rawText);
    throw new Error('Error al procesar la respuesta de Gemini. Intenta de nuevo.');
  }
}

// ============================================================
// RENDERIZAR EL QUIZ EN EL DOM
// Recorremos el array de preguntas y creamos el HTML dinámico
// ============================================================
function renderQuiz() {
  el.questionsContainer.innerHTML = '';
  state.answers = {};

  el.quizMeta.textContent = `${state.questions.length} preguntas · ${state.pdfName}`;

  state.questions.forEach((q, index) => {
    const card = document.createElement('div');
    card.className = 'question-card';
    card.style.animationDelay = `${index * 0.08}s`;

    const typeLabels = {
      multiple:  'Opción múltiple',
      open:      'Respuesta abierta',
      truefalse: 'Verdadero o Falso'
    };
    const typeLabel = typeLabels[q.type] || 'Pregunta';

    let inputHTML = '';

    if (q.type === 'multiple' && q.options) {
      const optionsHTML = q.options.map((opt, i) => {
        const letters = ['A', 'B', 'C', 'D'];
        const optText = opt.replace(/^[A-D]\.\s*/, '');
        return `
          <li>
            <button class="option-btn" data-index="${index}" data-value="${letters[i]}">
              <span class="option-letter">${letters[i]}</span>
              ${escapeHtml(optText)}
            </button>
          </li>`;
      }).join('');
      inputHTML = `<ul class="options-list">${optionsHTML}</ul>`;

    } else if (q.type === 'truefalse') {
      inputHTML = `
        <div class="tf-group">
          <button class="tf-btn" data-index="${index}" data-value="true">✓ Verdadero</button>
          <button class="tf-btn" data-index="${index}" data-value="false">✗ Falso</button>
        </div>`;

    } else {
      inputHTML = `<textarea
        class="open-answer"
        data-index="${index}"
        placeholder="Escribe tu respuesta aquí..."
        rows="3"
      ></textarea>`;
    }

    card.innerHTML = `
      <div class="question-number">Pregunta ${index + 1} · ${typeLabel}</div>
      <p class="question-text">${escapeHtml(q.question)}</p>
      ${inputHTML}
    `;

    el.questionsContainer.appendChild(card);
  });

  el.quizSection.classList.remove('hidden');
  el.resultsPanel.classList.add('hidden');
  el.checkAnswersBtn.textContent = 'Ver resultados';
  el.checkAnswersBtn.disabled = false;

  updateProgress();

  // Usamos event delegation — un solo listener en el contenedor
  // en lugar de uno por cada botón, más eficiente
  el.questionsContainer.addEventListener('click', handleAnswerClick);
  el.questionsContainer.addEventListener('input', handleTextInput);

  el.quizSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ============================================================
// MANEJADORES DE RESPUESTAS
// ============================================================
function handleAnswerClick(e) {
  const optBtn = e.target.closest('.option-btn');
  if (optBtn && !optBtn.disabled) {
    const index = parseInt(optBtn.dataset.index);
    const value = optBtn.dataset.value;
    const allOpts = el.questionsContainer.querySelectorAll(`.option-btn[data-index="${index}"]`);
    allOpts.forEach(b => b.classList.remove('selected'));
    optBtn.classList.add('selected');
    state.answers[index] = value;
    updateProgress();
  }

  const tfBtn = e.target.closest('.tf-btn');
  if (tfBtn && !tfBtn.disabled) {
    const index = parseInt(tfBtn.dataset.index);
    const value = tfBtn.dataset.value;
    const allTf = el.questionsContainer.querySelectorAll(`.tf-btn[data-index="${index}"]`);
    allTf.forEach(b => b.classList.remove('selected'));
    tfBtn.classList.add('selected');
    state.answers[index] = value;
    updateProgress();
  }
}

function handleTextInput(e) {
  if (e.target.classList.contains('open-answer')) {
    const index = parseInt(e.target.dataset.index);
    state.answers[index] = e.target.value.trim();
    updateProgress();
  }
}

// ============================================================
// BARRA DE PROGRESO
// Muestra cuántas preguntas ha respondido el usuario
// ============================================================
function updateProgress() {
  const answered = Object.keys(state.answers).filter(k => state.answers[k] !== '').length;
  const total = state.questions.length;
  const pct = total > 0 ? (answered / total) * 100 : 0;
  el.progressFill.style.width = pct + '%';
  el.progressText.textContent = `${answered} / ${total}`;
}

// ============================================================
// VER RESULTADOS
// Corregimos las respuestas y mostramos feedback visual
// ============================================================
el.checkAnswersBtn.addEventListener('click', checkAnswers);

function checkAnswers() {
  let score = 0;
  let gradeable = 0;

  state.questions.forEach((q, index) => {
    const userAnswer = state.answers[index];
    const card = el.questionsContainer.children[index];

    let explanationEl = card.querySelector('.answer-explanation');
    if (!explanationEl) {
      explanationEl = document.createElement('div');
      explanationEl.className = 'answer-explanation';
      card.appendChild(explanationEl);
    }

    if (q.type === 'multiple') {
      gradeable++;
      const allOpts = card.querySelectorAll('.option-btn');
      allOpts.forEach(btn => {
        btn.disabled = true;
        if (btn.dataset.value === q.correctAnswer) btn.classList.add('correct');
        if (btn.dataset.value === userAnswer && userAnswer !== q.correctAnswer) btn.classList.add('incorrect');
        btn.classList.remove('selected');
      });
      if (userAnswer === q.correctAnswer) score++;
      explanationEl.innerHTML = `<strong>Respuesta correcta: ${q.correctAnswer}</strong> — ${escapeHtml(q.explanation || '')}`;

    } else if (q.type === 'truefalse') {
      gradeable++;
      const correct = String(q.correctAnswer).toLowerCase();
      const allTf = card.querySelectorAll('.tf-btn');
      allTf.forEach(btn => {
        btn.disabled = true;
        if (btn.dataset.value === correct) btn.classList.add('correct');
        if (btn.dataset.value === userAnswer && userAnswer !== correct) btn.classList.add('incorrect');
        btn.classList.remove('selected');
      });
      if (userAnswer === correct) score++;
      explanationEl.innerHTML = `<strong>Respuesta: ${correct === 'true' ? 'Verdadero' : 'Falso'}</strong> — ${escapeHtml(q.explanation || '')}`;

    } else {
      const textarea = card.querySelector('.open-answer');
      if (textarea) textarea.disabled = true;
      explanationEl.innerHTML = `<strong>Respuesta modelo:</strong> ${escapeHtml(q.correctAnswer || '')}`;
    }
  });

  el.scoreNumber.textContent = score;
  el.scoreTotal.textContent = `/ ${gradeable}`;
  el.scoreLabel.textContent = getScoreLabel(score, gradeable);
  el.resultsPanel.classList.remove('hidden');
  el.checkAnswersBtn.disabled = true;
  el.resultsPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function getScoreLabel(score, total) {
  if (total === 0) return 'Completa las preguntas para ver tu resultado';
  const pct = score / total;
  if (pct === 1)  return '¡Perfecto! Dominaste el tema 🎉';
  if (pct >= 0.8) return '¡Excelente trabajo! Casi perfecto';
  if (pct >= 0.6) return 'Buen intento. Repasa los temas fallados';
  if (pct >= 0.4) return 'Sigue practicando. ¡Vas por buen camino!';
  return 'Necesitas repasar el material. ¡No te rindas!';
}

// ============================================================
// BOTONES: NUEVO QUIZ / REINTENTAR
// ============================================================
el.newQuizBtn.addEventListener('click', () => {
  el.quizSection.classList.add('hidden');
  state.questions = [];
  state.answers = {};
  document.querySelector('.header').scrollIntoView({ behavior: 'smooth' });
});

el.retryBtn.addEventListener('click', () => {
  el.resultsPanel.classList.add('hidden');

  const allBtns = el.questionsContainer.querySelectorAll('.option-btn, .tf-btn');
  allBtns.forEach(btn => {
    btn.disabled = false;
    btn.classList.remove('selected', 'correct', 'incorrect');
  });

  const textareas = el.questionsContainer.querySelectorAll('.open-answer');
  textareas.forEach(t => { t.disabled = false; t.value = ''; });

  const explanations = el.questionsContainer.querySelectorAll('.answer-explanation');
  explanations.forEach(e => e.remove());

  state.answers = {};
  el.checkAnswersBtn.disabled = false;
  updateProgress();
  el.quizSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

// ============================================================
// LOADING HELPERS
// ============================================================
function showLoading(msg) {
  el.loadingText.textContent = msg;
  el.loadingSection.classList.remove('hidden');
  el.quizSection.classList.add('hidden');
  el.loadingSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function hideLoading() {
  el.loadingSection.classList.add('hidden');
}

// ============================================================
// ERROR TOAST
// ============================================================
function showError(msg) {
  el.errorMsg.textContent = msg;
  el.errorToast.classList.remove('hidden');
  // Auto-ocultar después de 5 segundos
  setTimeout(() => el.errorToast.classList.add('hidden'), 5000);
}

el.closeToast.addEventListener('click', () => {
  el.errorToast.classList.add('hidden');
});

// ============================================================
// UTILIDAD: ESCAPAR HTML para evitar XSS
// Siempre escapamos texto de fuentes externas antes de
// insertarlo en el DOM con innerHTML
// ============================================================
function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}