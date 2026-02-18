/*
  app.js — StudyAI
  ================
  Lógica principal de la aplicación.
  Flujo:
  1. Usuario guarda su API Key de Anthropic
  2. Sube un PDF → PDF.js extrae el texto en el navegador
  3. Configura número/tipo/dificultad de preguntas
  4. Se envía el texto a la API de Anthropic y Claude genera las preguntas en JSON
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
  pdfText: '',         // Texto extraído del PDF
  pdfName: '',         // Nombre del archivo
  pdfPages: 0,         // Total de páginas
  questions: [],       // Array de preguntas generadas por Claude
  answers: {},         // Respuestas del usuario { questionIndex: valor }
  numQuestions: 5,     // Cuántas preguntas generar
};

// ============================================================
// REFERENCIAS A ELEMENTOS DEL DOM
// Las guardamos en variables para no tener que buscarlas
// cada vez con querySelector (más eficiente)
// ============================================================
const el = {
  apiKeyInput:      document.getElementById('apiKeyInput'),
  saveApiBtn:       document.getElementById('saveApiBtn'),
  apiStatus:        document.getElementById('apiStatus'),
  dropZone:         document.getElementById('dropZone'),
  fileInput:        document.getElementById('fileInput'),
  fileInfo:         document.getElementById('fileInfo'),
  fileName:         document.getElementById('fileName'),
  filePages:        document.getElementById('filePages'),
  removeFile:       document.getElementById('removeFile'),
  numMinus:         document.getElementById('numMinus'),
  numPlus:          document.getElementById('numPlus'),
  numDisplay:       document.getElementById('numDisplay'),
  questionType:     document.getElementById('questionType'),
  difficulty:       document.getElementById('difficulty'),
  langOutput:       document.getElementById('langOutput'),
  generateBtn:      document.getElementById('generateBtn'),
  loadingSection:   document.getElementById('loadingSection'),
  loadingText:      document.getElementById('loadingText'),
  quizSection:      document.getElementById('quizSection'),
  quizMeta:         document.getElementById('quizMeta'),
  newQuizBtn:       document.getElementById('newQuizBtn'),
  progressFill:     document.getElementById('progressFill'),
  progressText:     document.getElementById('progressText'),
  questionsContainer: document.getElementById('questionsContainer'),
  checkAnswersBtn:  document.getElementById('checkAnswersBtn'),
  resultsPanel:     document.getElementById('resultsPanel'),
  scoreNumber:      document.getElementById('scoreNumber'),
  scoreTotal:       document.getElementById('scoreTotal'),
  scoreLabel:       document.getElementById('scoreLabel'),
  retryBtn:         document.getElementById('retryBtn'),
  errorToast:       document.getElementById('errorToast'),
  errorMsg:         document.getElementById('errorMsg'),
  closeToast:       document.getElementById('closeToast'),
};

// ============================================================
// INICIALIZACIÓN: SI YA HABÍA API KEY GUARDADA, LA MOSTRAMOS
// localStorage persiste entre sesiones del navegador
// ============================================================
if (state.apiKey) {
  el.apiKeyInput.value = state.apiKey;
  setApiStatus('ok', '✓ API key cargada');
}

// ============================================================
// EVENTO: GUARDAR API KEY
// La guardamos en localStorage para que no tengan que
// escribirla cada vez que abran la app
// ============================================================
el.saveApiBtn.addEventListener('click', () => {
  const key = el.apiKeyInput.value.trim();
  if (!key || !key.startsWith('sk-ant-')) {
    setApiStatus('err', '✗ La clave debe empezar con sk-ant-');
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
// DRAG & DROP — ZONA DE CARGA DEL PDF
// Soportamos tanto arrastrar archivos como hacer clic
// ============================================================

// Click en la zona abre el selector de archivos nativo
el.dropZone.addEventListener('click', () => el.fileInput.click());

// Cuando el usuario selecciona un archivo con el diálogo
el.fileInput.addEventListener('change', (e) => {
  if (e.target.files[0]) handleFile(e.target.files[0]);
});

// Eventos de drag & drop para feedback visual
el.dropZone.addEventListener('dragover', (e) => {
  e.preventDefault(); // IMPORTANTE: prevenir comportamiento por defecto del navegador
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

// Botón para quitar el archivo cargado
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
// FUNCIÓN: PROCESAR EL PDF CON PDF.JS
// PDF.js lee el archivo en el navegador y extrae el texto
// página por página. No necesitamos servidor para esto.
// ============================================================
async function handleFile(file) {
  if (file.type !== 'application/pdf') {
    showError('El archivo debe ser un PDF');
    return;
  }

  // Mostramos info del archivo inmediatamente para feedback visual
  state.pdfName = file.name;
  el.fileName.textContent = file.name;
  el.filePages.textContent = 'Leyendo...';
  el.fileInfo.classList.remove('hidden');
  el.dropZone.classList.add('hidden');

  try {
    // FileReader convierte el archivo a ArrayBuffer (binario)
    // que es lo que PDF.js necesita para leerlo
    const arrayBuffer = await readFileAsArrayBuffer(file);

    // Cargamos el PDF con PDF.js
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    state.pdfPages = pdf.numPages;
    el.filePages.textContent = `${pdf.numPages} páginas`;

    // Extraemos el texto de TODAS las páginas
    // Usamos Promise.all para procesar páginas en paralelo (más rápido)
    const pageTexts = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      // Unimos todos los fragmentos de texto de la página
      const pageText = textContent.items.map(item => item.str).join(' ');
      pageTexts.push(pageText);
    }

    state.pdfText = pageTexts.join('\n\n');

    // Verificamos que haya contenido (algunos PDFs son solo imágenes)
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

// Utilidad: convierte File a ArrayBuffer usando Promise
function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = () => reject(new Error('Error al leer el archivo'));
    reader.readAsArrayBuffer(file);
  });
}

// ============================================================
// CONTROL NUMÉRICO: + y − para número de preguntas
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
// ACTUALIZAR ESTADO DEL BOTÓN GENERAR
// Solo se activa si hay PDF cargado Y API key guardada
// ============================================================
function updateGenerateBtn() {
  const ready = state.pdfText.length > 0 && state.apiKey.length > 0;
  el.generateBtn.disabled = !ready;
}

// Cuando el usuario escribe en el input de API key
el.apiKeyInput.addEventListener('input', updateGenerateBtn);

// ============================================================
// EVENTO PRINCIPAL: GENERAR PREGUNTAS
// Aquí llamamos a la API de Anthropic con el texto del PDF
// ============================================================
el.generateBtn.addEventListener('click', generateQuestions);

async function generateQuestions() {
  if (!state.apiKey) {
    showError('Primero guarda tu API key de Anthropic');
    return;
  }
  if (!state.pdfText) {
    showError('Primero sube un PDF');
    return;
  }

  // Mostramos la pantalla de carga y ocultamos las demás
  showLoading('Analizando el contenido del PDF...');

  try {
    const questions = await callClaudeAPI();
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
// FUNCIÓN: LLAMAR A LA API DE ANTHROPIC
// Enviamos el texto del PDF y le pedimos a Claude que genere
// preguntas en formato JSON estructurado
// ============================================================
async function callClaudeAPI() {
  const type    = el.questionType.value;
  const diff    = el.difficulty.value;
  const lang    = el.langOutput.value;
  const num     = state.numQuestions;

  // Limitamos el texto a ~15,000 caracteres para no exceder
  // el límite del contexto de la API y mantener costos bajos
  const textPreview = state.pdfText.slice(0, 15000);

  // Instrucciones de idioma para Claude
  const langInstruction = {
    auto: 'Use the same language as the document.',
    es:   'Generate all questions and answers in Spanish.',
    en:   'Generate all questions and answers in English.',
  }[lang];

  // Instrucciones de tipo de pregunta
  const typeInstruction = {
    multiple: `Generate ${num} multiple choice questions, each with 4 options (A, B, C, D), exactly one correct answer, and a brief explanation.`,
    open:     `Generate ${num} open-ended questions. For each, provide a model answer.`,
    truefalse:`Generate ${num} true/false questions. For each, indicate the correct answer and explain why.`,
    mixed:    `Generate a mix of question types: some multiple choice (4 options), some true/false, and some open-ended. Total: ${num} questions.`,
  }[type];

  // Instrucciones de dificultad
  const diffMap = {
    easy: 'easy and suitable for beginners — focus on basic recall and simple concepts',
    medium: 'intermediate — include some analysis and application of concepts',
    hard: 'challenging — require deep understanding, inference, and critical thinking',
  };

  // Construimos el prompt para Claude
  // El JSON schema le da estructura exacta a la respuesta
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
    "options": ["A. ...", "B. ...", "C. ...", "D. ..."],  // only for "multiple" type
    "correctAnswer": "A" | "B" | "C" | "D" | "true" | "false" | "model answer text",
    "explanation": "Brief explanation of the correct answer"
  }
]

Document content:
---
${textPreview}
---

Generate the questions now:`;

  el.loadingText.textContent = 'Claude está generando tus preguntas...';

  // Llamada a la API de Anthropic
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': state.apiKey,
      'anthropic-version': '2023-06-01',
      // Esta cabecera es necesaria para llamadas desde el navegador
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4096,
      messages: [
        { role: 'user', content: prompt }
      ],
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    if (response.status === 401) throw new Error('API key inválida. Verifica tu clave de Anthropic.');
    if (response.status === 429) throw new Error('Límite de peticiones alcanzado. Espera un momento.');
    throw new Error(errorData.error?.message || `Error de API: ${response.status}`);
  }

  const data = await response.json();
  const rawText = data.content[0].text;

  // Parseamos el JSON que devolvió Claude
  // A veces Claude incluye texto extra, así que buscamos el array
  try {
    // Extraemos solo la parte del JSON con regex
    const jsonMatch = rawText.match(/\[[\s\S]*\]/);
    if (!jsonMatch) throw new Error('No se encontró JSON en la respuesta');
    const questions = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error('El JSON no contiene preguntas');
    }
    return questions;
  } catch (e) {
    console.error('Raw response:', rawText);
    throw new Error('Error al procesar la respuesta de Claude. Intenta de nuevo.');
  }
}

// ============================================================
// FUNCIÓN: RENDERIZAR EL QUIZ EN EL DOM
// Recorremos el array de preguntas y creamos el HTML dinámico
// ============================================================
function renderQuiz() {
  el.questionsContainer.innerHTML = '';
  state.answers = {};

  // Metadatos del quiz
  el.quizMeta.textContent = `${state.questions.length} preguntas · ${state.pdfName}`;

  // Renderizamos cada pregunta
  state.questions.forEach((q, index) => {
    const card = document.createElement('div');
    card.className = 'question-card';
    card.style.animationDelay = `${index * 0.08}s`;

    const typeLabels = { multiple: 'Opción múltiple', open: 'Respuesta abierta', truefalse: 'Verdadero o Falso' };
    const typeLabel = typeLabels[q.type] || 'Pregunta';

    let inputHTML = '';

    if (q.type === 'multiple' && q.options) {
      // Renderizamos las opciones como botones
      const optionsHTML = q.options.map((opt, i) => {
        const letters = ['A', 'B', 'C', 'D'];
        const optText = opt.replace(/^[A-D]\.\s*/, ''); // Removemos el prefijo si ya existe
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
      // Botones de Verdadero / Falso
      inputHTML = `
        <div class="tf-group">
          <button class="tf-btn" data-index="${index}" data-value="true">✓ Verdadero</button>
          <button class="tf-btn" data-index="${index}" data-value="false">✗ Falso</button>
        </div>`;

    } else {
      // Textarea para respuesta abierta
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

  // Mostramos la sección del quiz
  el.quizSection.classList.remove('hidden');
  el.resultsPanel.classList.add('hidden');
  el.checkAnswersBtn.textContent = 'Ver resultados';
  el.checkAnswersBtn.disabled = false;

  // Iniciamos la barra de progreso
  updateProgress();

  // Delegación de eventos para las opciones de respuesta
  // Usamos event delegation (un solo listener en el contenedor)
  // en lugar de un listener por cada botón — más eficiente
  el.questionsContainer.addEventListener('click', handleAnswerClick);
  el.questionsContainer.addEventListener('input', handleTextInput);

  // Hacemos scroll suave hasta el quiz
  el.quizSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ============================================================
// MANEJADOR DE CLICKS EN OPCIONES DEL QUIZ
// ============================================================
function handleAnswerClick(e) {
  // Opción múltiple
  const optBtn = e.target.closest('.option-btn');
  if (optBtn && !optBtn.disabled) {
    const index = parseInt(optBtn.dataset.index);
    const value = optBtn.dataset.value;

    // Deseleccionamos todas las opciones de esta pregunta
    const allOpts = el.questionsContainer.querySelectorAll(`.option-btn[data-index="${index}"]`);
    allOpts.forEach(b => b.classList.remove('selected'));

    // Seleccionamos la elegida
    optBtn.classList.add('selected');
    state.answers[index] = value;
    updateProgress();
  }

  // Verdadero / Falso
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

// Capturamos cambios en los textareas de respuesta abierta
function handleTextInput(e) {
  if (e.target.classList.contains('open-answer')) {
    const index = parseInt(e.target.dataset.index);
    state.answers[index] = e.target.value.trim();
    updateProgress();
  }
}

// ============================================================
// ACTUALIZAR BARRA DE PROGRESO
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
// EVENTO: VER RESULTADOS
// Corregimos las respuestas y mostramos feedback visual
// ============================================================
el.checkAnswersBtn.addEventListener('click', checkAnswers);

function checkAnswers() {
  let score = 0;
  let gradeable = 0; // Solo contamos preguntas no abiertas en el score

  state.questions.forEach((q, index) => {
    const userAnswer = state.answers[index];
    const card = el.questionsContainer.children[index];

    // Creamos o actualizamos la explicación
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
        // Marcamos la respuesta correcta en verde
        if (btn.dataset.value === q.correctAnswer) btn.classList.add('correct');
        // Marcamos la incorrecta del usuario en rojo
        if (btn.dataset.value === userAnswer && userAnswer !== q.correctAnswer) {
          btn.classList.add('incorrect');
        }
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
        if (btn.dataset.value === userAnswer && userAnswer !== correct) {
          btn.classList.add('incorrect');
        }
        btn.classList.remove('selected');
      });

      if (userAnswer === correct) score++;
      explanationEl.innerHTML = `<strong>Respuesta: ${correct === 'true' ? 'Verdadero' : 'Falso'}</strong> — ${escapeHtml(q.explanation || '')}`;

    } else {
      // Preguntas abiertas: mostramos la respuesta modelo
      const textarea = card.querySelector('.open-answer');
      if (textarea) textarea.disabled = true;
      explanationEl.innerHTML = `<strong>Respuesta modelo:</strong> ${escapeHtml(q.correctAnswer || '')}`;
    }
  });

  // Mostramos el panel de resultados
  const scoreLabel = getScoreLabel(score, gradeable);
  el.scoreNumber.textContent = score;
  el.scoreTotal.textContent = `/ ${gradeable}`;
  el.scoreLabel.textContent = scoreLabel;

  el.resultsPanel.classList.remove('hidden');
  el.checkAnswersBtn.disabled = true;

  // Scroll hasta los resultados
  el.resultsPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function getScoreLabel(score, total) {
  if (total === 0) return 'Completa las preguntas para ver tu resultado';
  const pct = score / total;
  if (pct === 1) return '¡Perfecto! Dominaste el tema 🎉';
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
  // Hacemos scroll al inicio
  document.querySelector('.header').scrollIntoView({ behavior: 'smooth' });
});

el.retryBtn.addEventListener('click', () => {
  // Recargamos el quiz desde cero con las mismas preguntas
  el.resultsPanel.classList.add('hidden');

  // Re-habilitamos todas las opciones
  const allBtns = el.questionsContainer.querySelectorAll('.option-btn, .tf-btn');
  allBtns.forEach(btn => {
    btn.disabled = false;
    btn.classList.remove('selected', 'correct', 'incorrect');
  });

  const textareas = el.questionsContainer.querySelectorAll('.open-answer');
  textareas.forEach(t => {
    t.disabled = false;
    t.value = '';
  });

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
  // Scroll hasta el loading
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
// Siempre escapamos texto que viene de fuentes externas
// antes de insertarlo en el DOM con innerHTML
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