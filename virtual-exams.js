/* Secure, server-backed PDF examinations. Answer keys never leave Supabase. */
const VIRTUAL_EXAM_BUCKET = "virtual-exam-pdfs";
const VIRTUAL_EXAM_SESSION_PREFIX = "masterfull_virtual_exam_session_";
const VIRTUAL_EXAM_PENDING_PREFIX = "masterfull_virtual_exam_pending_";
const VIRTUAL_EXAM_RESULT_REF_KEY = "masterfull_virtual_exam_last_result";
const VIRTUAL_EXAM_OPTIONS = "ABCDEFGH";
let virtualTeacherExams = [];
let virtualStudentExams = [];
let virtualStudentAttempts = [];
let virtualStudentExamFilter = "all";
let virtualStudentExamRefreshTimer = null;
let virtualStudentExamRefreshBusy = false;
let virtualExamEntryBusy = false;
let activeVirtualExam = null;
let virtualAnswerMap = {};
let virtualMarkedQuestions = new Set();
let virtualTimer = null;
let virtualExamTick = null;
let virtualHeartbeat = null;
let virtualSaveTimer = null;
let virtualServerOffset = 0;
let virtualSaveBusy = false;
let virtualSaveQueued = false;
let virtualFocusIgnoreUntil = 0;
let virtualPdf = null;
let virtualPdfScale = 1;
let virtualPdfRenderVersion = 0;
let virtualPdfObserver = null;
let virtualExamFinishBusy = false;
let virtualScreenWakeLock = null;
let virtualWakeLockRetryTimer = null;
let virtualWakeLockRequestPromise = null;
let virtualWakeLockRecoveryAttempts = 0;
let virtualWakeLockGeneration = 0;
let virtualPdfSignedUrl = "";
let virtualExamEditingId = "";
let virtualExamCurrentStep = 1;
let virtualSelectedResultsId = "";
let virtualExamDraftPdfPath = "";
let virtualExamPdfExists = false;
let virtualPreviewObjectUrl = "";
let virtualExamTeacherPage = "list";

function virtualSetStatus(target, message, state = "") {
  const node = typeof target === "string" ? document.querySelector(target) : target;
  if (!node) return;
  node.textContent = message;
  node.dataset.state = state;
}

function virtualWakeLockSupported(){return Boolean(navigator.wakeLock&&typeof navigator.wakeLock.request==="function");}

async function virtualRequestScreenWakeLock(){
  if(document.visibilityState!=="visible"||!virtualWakeLockSupported())return false;
  if(virtualScreenWakeLock&&!virtualScreenWakeLock.released)return true;
  if(virtualWakeLockRequestPromise)return virtualWakeLockRequestPromise;
  const requestAttemptId=activeVirtualExam?.attempt?.attempt_id||null;
  const requestGeneration=virtualWakeLockGeneration;
  virtualWakeLockRequestPromise=(async()=>{
    try{
      const lock=await navigator.wakeLock.request("screen");
      if(requestGeneration!==virtualWakeLockGeneration||(requestAttemptId&&(!activeVirtualExam||activeVirtualExam.attempt.attempt_id!==requestAttemptId||virtualExamFinishBusy))){await lock.release();return false;}
      virtualScreenWakeLock=lock;
      lock.addEventListener("release",()=>{
        if(virtualScreenWakeLock!==lock)return;
        virtualScreenWakeLock=null;
        if(activeVirtualExam&&!virtualExamFinishBusy&&document.visibilityState==="visible"&&virtualWakeLockRecoveryAttempts<1){
          virtualWakeLockRecoveryAttempts++;
          clearTimeout(virtualWakeLockRetryTimer);
          virtualWakeLockRetryTimer=setTimeout(()=>{if(activeVirtualExam&&!virtualExamFinishBusy)void virtualRequestScreenWakeLock();},500);
        }
      },{once:true});
      return true;
    }catch(error){console.warn("No se pudo activar Screen Wake Lock:",error);return false;}
  })();
  try{return await virtualWakeLockRequestPromise;}finally{virtualWakeLockRequestPromise=null;}
}

async function virtualPrepareScreenWakeLock(){
  virtualWakeLockRecoveryAttempts=0;
  return virtualRequestScreenWakeLock();
}

async function virtualReleaseScreenWakeLock(){
  virtualWakeLockGeneration++;clearTimeout(virtualWakeLockRetryTimer);virtualWakeLockRetryTimer=null;virtualWakeLockRecoveryAttempts=0;
  const lock=virtualScreenWakeLock;virtualScreenWakeLock=null;
  if(lock&&!lock.released){try{await lock.release();}catch(error){console.warn("No se pudo liberar Screen Wake Lock:",error);}}
}

function virtualExamOperationError(error) {
  const message=String(error?.message||"").trim();
  if(!message)return translateError(error);
  const normalized=message.toLowerCase();
  if(normalized.includes("row-level security")||normalized.includes("permission denied"))return "Supabase denegó el acceso al guardar. Revisa los permisos del profesor.";
  if(normalized.includes("failed to fetch")||normalized.includes("network"))return "No hay conexión con Supabase. Revisa internet e inténtalo de nuevo.";
  return message;
}

function virtualExamCourseName(courseId) {
  return (publishedCourses.find(course => course.id === courseId) || getTeacherCourses().find(course => course.id === courseId))?.name || courseId;
}

function renderVirtualExamTeacherPage() {
  const root = document.querySelector("#virtual-exams-panel");
  if (!root || currentUser?.role !== "teacher") return;
  root.innerHTML = `<section class="virtual-teacher-page">
    <div id="virtual-exam-list-page">
      <header class="virtual-list-heading"><div><span class="eyebrow">EVALUACIONES</span><h2>Exámenes</h2><p>Crea y administra tus exámenes.</p><p id="virtual-exam-list-status" role="status" aria-live="polite"></p></div><button id="virtual-create-exam-button" class="btn primary" type="button">+ Crear examen</button></header>
      <section class="virtual-exam-summary" aria-label="Resumen de exámenes"><article><span>Total de exámenes</span><strong data-exam-total>0</strong></article><article><span>Publicados</span><strong data-exam-published>0</strong></article><article><span>Borradores</span><strong data-exam-drafts>0</strong></article></section>
      <div class="virtual-independent-toolbar"><label><span class="sr-only">Buscar exámenes</span><input id="virtual-exam-search" type="search" placeholder="Buscar exámenes…"></label><label><span class="sr-only">Filtrar por estado</span><select id="virtual-exam-status-filter"><option value="all">Todos los estados</option><option value="published">Publicados</option><option value="draft">Borradores</option><option value="archived">Archivados</option></select></label></div>
      <div id="virtual-exam-directory" class="virtual-exam-directory" aria-live="polite"></div>
    </div>
    <div id="virtual-exam-editor-page" class="hidden"></div>
    <div id="virtual-exam-results-page" class="hidden"></div>
  </section>`;
  virtualLoadTeacherExams().catch(error => virtualSetStatus("#virtual-exam-list-status", `No se pudieron cargar los exámenes. ${translateError(error)}`, "error"));
  root.querySelector("#virtual-create-exam-button")?.addEventListener("click",virtualOpenCreateExam);
  root.querySelector("#virtual-exam-search")?.addEventListener("input",virtualFilterExamCards);
  root.querySelector("#virtual-exam-status-filter")?.addEventListener("change",virtualFilterExamCards);
}

async function virtualLoadTeacherExams() {
  if (!sb || currentUser?.role !== "teacher") return;
  const { data, error } = await sb.from("virtual_exams").select("id, title, description, pdf_path, question_count, option_count, duration_minutes, opens_at, closes_at, attempts_allowed, published, published_at, archived, publish_results, allow_download_before, allow_download_during, allow_download_after, created_at").is("course_id",null).order("created_at", { ascending:false });
  if (error) throw error;
  virtualTeacherExams = data || [];
  const root = document.querySelector("#virtual-exams-panel");
  if (!root) return;
  root.querySelector("[data-exam-total]").textContent=virtualTeacherExams.length;
  root.querySelector("[data-exam-published]").textContent=virtualTeacherExams.filter(exam=>exam.published&&!exam.archived).length;
  root.querySelector("[data-exam-drafts]").textContent=virtualTeacherExams.filter(exam=>!exam.published&&!exam.archived).length;
  const ids = virtualTeacherExams.map(exam => exam.id);
  const directory=root.querySelector("#virtual-exam-directory");
  if(!ids.length){directory.innerHTML=`<div class="virtual-empty virtual-exam-empty"><strong>Aún no has creado exámenes</strong><p>Crea tu primer examen para asignarlo directamente a tus estudiantes.</p><button class="btn primary" type="button" data-create-first-exam>Crear primer examen</button></div>`;directory.querySelector("[data-create-first-exam]")?.addEventListener("click",virtualOpenCreateExam);return;}
  const [attemptResponse,assignmentResponse]=await Promise.all([
    sb.from("teacher_virtual_exam_results").select("id, exam_id, student_id, attempt_number, status, started_at, finished_at, completion_reason, correct_count, incorrect_count, blank_count, points_earned, grade").in("exam_id",ids).order("started_at",{ascending:false}),
    sb.from("virtual_exam_assignments").select("exam_id").in("exam_id",ids)
  ]);
  if(attemptResponse.error)throw attemptResponse.error;if(assignmentResponse.error)throw assignmentResponse.error;
  const attempts=attemptResponse.data||[];virtualAppendTeacherGrades(attempts);renderCalendar("teacher");
  const assignmentCounts=new Map();(assignmentResponse.data||[]).forEach(row=>assignmentCounts.set(row.exam_id,(assignmentCounts.get(row.exam_id)||0)+1));
  const names=new Map(studentProfiles.map(profile=>[profile.id,profile.full_name||profile.email||"Estudiante"]));
  directory.innerHTML=`<div class="virtual-table-wrap"><table class="virtual-admin-table"><thead><tr><th>Examen</th><th>Preguntas</th><th>Duración</th><th>Participantes</th><th>Estado</th><th>Fecha</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>${virtualTeacherExams.map(exam=>{const state=exam.archived?"archived":exam.published?"published":"draft";const label=state==="archived"?"Archivado":state==="published"?"Publicado":"Borrador";const date=exam.published_at||exam.created_at;return `<tr data-exam-card data-state="${state}" data-search="${esc(exam.title.toLocaleLowerCase("es"))}"><td><strong>${esc(exam.title)}</strong><small>${esc(exam.opens_at?`Apertura ${new Date(exam.opens_at).toLocaleString("es-PE")}`:"Examen independiente")}</small></td><td>${exam.question_count}</td><td>${exam.duration_minutes} min</td><td>${assignmentCounts.get(exam.id)||0}</td><td><span class="virtual-status ${state}">${label}</span></td><td>${exam.published?esc(new Date(date).toLocaleDateString("es-PE")):"—"}</td><td><details class="virtual-action-menu"><summary aria-label="Acciones de ${esc(exam.title)}">•••</summary><div role="group" aria-label="Acciones del examen">${exam.published&&!exam.archived?`<button type="button" data-edit-independent-exam="${exam.id}">Editar</button><button type="button" data-view-results="${exam.id}">Resultados</button><button type="button" data-manage-students="${exam.id}">Administrar estudiantes</button><button type="button" data-duplicate-exam="${exam.id}">Duplicar</button><button type="button" data-archive-exam="${exam.id}">Archivar</button>`:exam.archived?`<button type="button" data-archive-exam="${exam.id}" data-restore="true">Restaurar</button>`:`<button type="button" data-edit-independent-exam="${exam.id}">Editar</button><button type="button" data-duplicate-exam="${exam.id}">Duplicar</button><button type="button" data-publish-draft="${exam.id}">Publicar</button>`}<button class="danger" type="button" data-delete-exam="${exam.id}">Eliminar</button></div></details></td></tr>`;}).join("")}</tbody></table></div>`;
  if(virtualExamTeacherPage==="results"&&virtualSelectedResultsId)await virtualLoadSelectedExamResults(root,virtualSelectedResultsId,attempts,names);
  root.querySelectorAll("[data-publish-draft]").forEach(button=>button.addEventListener("click",async()=>{await virtualEditExam(button.dataset.publishDraft);if(!document.querySelector("#virtual-exam-editor-page")?.classList.contains("hidden"))virtualRenderWizardStep(6);}));
  root.querySelectorAll("[data-archive-exam]").forEach(button=>button.addEventListener("click",()=>virtualArchiveExam(button.dataset.archiveExam,button.dataset.restore!=="true")));
  root.querySelectorAll("[data-authorize-retry]").forEach(button=>button.addEventListener("click",()=>virtualAuthorizeRetry(button.dataset.authorizeRetry,button.dataset.student)));
  root.querySelectorAll("[data-delete-exam]").forEach(button=>button.addEventListener("click",()=>virtualDeleteExam(button.dataset.deleteExam)));
  root.querySelectorAll("[data-duplicate-exam]").forEach(button=>button.addEventListener("click",()=>virtualDuplicateExam(button.dataset.duplicateExam)));
  root.querySelectorAll("[data-view-results]").forEach(button=>button.addEventListener("click",()=>virtualOpenExamResults(button.dataset.viewResults)));
  root.querySelectorAll("[data-manage-students]").forEach(button=>button.addEventListener("click",()=>virtualOpenStudentManager(button.dataset.manageStudents)));
  root.querySelectorAll("[data-edit-independent-exam]").forEach(button=>button.addEventListener("click",()=>virtualEditExam(button.dataset.editIndependentExam)));
  root.querySelector("#virtual-exam-search")?.addEventListener("input",virtualFilterExamCards);
  root.querySelector("#virtual-exam-status-filter")?.addEventListener("change",virtualFilterExamCards);
}

async function virtualLoadSelectedExamResults(root,examId,allAttempts,names){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam){virtualShowExamList();return;}
  const page=root.querySelector("#virtual-exam-results-page");page.classList.remove("hidden");root.querySelector("#virtual-exam-list-page").classList.add("hidden");root.querySelector("#virtual-exam-editor-page").classList.add("hidden");
  const attempts=allAttempts.filter(item=>item.exam_id===examId),attemptIds=attempts.map(item=>item.id);
  const [eventResponse,keyResponse,responseResponse,assignmentResponse]=await Promise.all([
    sb.from("virtual_exam_security_events").select("id,exam_id,student_id,attempt_id,event_type,remaining_seconds,answered_count,created_at").eq("exam_id",examId).order("created_at",{ascending:false}).limit(300),
    sb.from("virtual_exam_answer_keys").select("exam_id,answers").eq("exam_id",examId),
    attemptIds.length?sb.from("virtual_exam_responses").select("attempt_id,question_number,selected_option").in("attempt_id",attemptIds):Promise.resolve({data:[],error:null}),
    sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId)
  ]);
  for(const response of [eventResponse,keyResponse,responseResponse,assignmentResponse])if(response.error)throw response.error;
  page.innerHTML=`<header class="virtual-results-heading"><button type="button" class="virtual-back-link" data-back-exams>‹ Exámenes</button><div><h2>${esc(exam.title)}</h2><p>Resultados, participantes e incidencias de este examen.</p></div><button id="virtual-export-results" class="btn secondary" type="button">Exportar Excel</button></header><nav class="virtual-results-tabs" aria-label="Secciones del examen"><button class="active" data-results-tab="results" type="button">Resultados</button><button data-results-tab="participants" type="button">Participantes (${(assignmentResponse.data||[]).length})</button><button data-results-tab="incidents" type="button">Incidencias (${(eventResponse.data||[]).length})</button></nav><section data-results-panel="results"><div class="virtual-results-wrap"><table class="virtual-results-table"><thead><tr><th>Estudiante</th><th>Intento</th><th>Estado</th><th>Correctas</th><th>Incorrectas</th><th>En blanco</th><th>Nota</th><th>Motivo</th><th></th></tr></thead><tbody>${attempts.map(attempt=>`<tr><td>${esc(names.get(attempt.student_id)||"Estudiante")}</td><td>${attempt.attempt_number}</td><td>${esc(attempt.status)}</td><td>${attempt.correct_count??"—"}</td><td>${attempt.incorrect_count??"—"}</td><td>${attempt.blank_count??"—"}</td><td>${attempt.grade??"—"}</td><td>${esc(attempt.completion_reason||"—")}</td><td>${attempt.status==="active"?"—":`<button class="btn secondary" data-authorize-retry="${examId}" data-student="${attempt.student_id}" type="button">Autorizar intento</button>`}</td></tr>`).join("")||`<tr><td colspan="9">Aún no hay intentos.</td></tr>`}</tbody></table></div>${virtualQuestionStatistics([exam],attempts,responseResponse.data||[],keyResponse.data||[])}</section><section class="hidden" data-results-panel="participants"><div class="virtual-results-participants">${(assignmentResponse.data||[]).map(row=>`<p>${esc(names.get(row.student_id)||"Estudiante")}</p>`).join("")||"Sin participantes."}<button class="btn secondary" data-manage-students="${examId}" type="button">Administrar participantes</button></div></section><section class="hidden" data-results-panel="incidents"><div class="virtual-results-wrap"><table class="virtual-results-table"><thead><tr><th>Estudiante</th><th>Tipo</th><th>Tiempo restante</th><th>Respondidas</th><th>Fecha</th></tr></thead><tbody>${(eventResponse.data||[]).map(event=>`<tr><td>${esc(names.get(event.student_id)||"Estudiante")}</td><td>${esc(event.event_type)}</td><td>${Math.floor(event.remaining_seconds/60)}:${String(event.remaining_seconds%60).padStart(2,"0")}</td><td>${event.answered_count}</td><td>${esc(new Date(event.created_at).toLocaleString("es-PE"))}</td></tr>`).join("")||`<tr><td colspan="5">No hay incidencias registradas.</td></tr>`}</tbody></table></div></section>`;
  page.querySelector("[data-back-exams]").addEventListener("click",virtualShowExamList);page.querySelector("#virtual-export-results").addEventListener("click",()=>virtualExportTeacherResults(attempts));
  page.querySelectorAll("[data-results-tab]").forEach(button=>button.addEventListener("click",()=>{page.querySelectorAll("[data-results-tab]").forEach(tab=>tab.classList.toggle("active",tab===button));page.querySelectorAll("[data-results-panel]").forEach(panel=>panel.classList.toggle("hidden",panel.dataset.resultsPanel!==button.dataset.resultsTab));}));
  page.querySelectorAll("[data-authorize-retry]").forEach(button=>button.addEventListener("click",()=>virtualAuthorizeRetry(button.dataset.authorizeRetry,button.dataset.student)));
  page.querySelectorAll("[data-manage-students]").forEach(button=>button.addEventListener("click",()=>virtualOpenStudentManager(button.dataset.manageStudents)));
}

function virtualOpenExamResults(examId){virtualSelectedResultsId=examId;virtualExamTeacherPage="results";virtualLoadTeacherExams().catch(error=>alert(`No se pudieron cargar los resultados: ${translateError(error)}`));}
function virtualShowExamList(){virtualSelectedResultsId="";virtualExamTeacherPage="list";const root=document.querySelector("#virtual-exams-panel");root?.querySelector("#virtual-exam-results-page")?.classList.add("hidden");root?.querySelector("#virtual-exam-editor-page")?.classList.add("hidden");root?.querySelector("#virtual-exam-list-page")?.classList.remove("hidden");}

function virtualQuestionStatistics(exams,attempts,responses,keys){
  const keyMap=new Map(keys.map(row=>[row.exam_id,row.answers]));
  const completed=attempts.filter(attempt=>attempt.status!=="active");
  const grades=completed.map(attempt=>Number(attempt.grade)).filter(Number.isFinite);
  const summary=grades.length?`Promedio ${ (grades.reduce((sum,grade)=>sum+grade,0)/grades.length).toFixed(1)} · Mayor ${Math.max(...grades)} · Menor ${Math.min(...grades)}`:"Todavía no hay notas publicadas.";
  const details=exams.map(exam=>{
    const examAttempts=completed.filter(attempt=>attempt.exam_id===exam.id);if(!examAttempts.length)return "";
    const answers=keyMap.get(exam.id)||[];const examResponses=responses.filter(row=>examAttempts.some(attempt=>attempt.id===row.attempt_id));
    const questionRows=Array.from({length:exam.question_count},(_,index)=>{
      const q=index+1;const selected=examResponses.filter(row=>row.question_number===q&&row.selected_option!==null);const correct=selected.filter(row=>Number(row.selected_option)===Number(answers[index])).length;const blanks=Math.max(0,examAttempts.length-selected.length);const wrong=selected.length-correct;const distribution=Array.from({length:exam.option_count},(_,option)=>`${VIRTUAL_EXAM_OPTIONS[option]} ${selected.filter(row=>Number(row.selected_option)===option).length}`).join(" · ");
      return `<tr><td>${String(q).padStart(2,"0")}</td><td>${correct}</td><td>${wrong}</td><td>${blanks}</td><td>${esc(distribution)}</td></tr>`;
    }).join("");
    return `<details class="virtual-question-stat"><summary>${esc(exam.title)} · ${examAttempts.length} intentos completados</summary><div class="virtual-results-wrap"><table class="virtual-results-table"><thead><tr><th>Pregunta</th><th>Correctas</th><th>Incorrectas</th><th>En blanco</th><th>Alternativas</th></tr></thead><tbody>${questionRows}</tbody></table></div></details>`;
  }).join("");
  return `<section class="virtual-question-statistics"><header><div><span class="eyebrow">ANÁLISIS</span><h3>Resumen y estadísticas por pregunta</h3><p>${summary}</p></div></header>${details||`<p class="virtual-empty">Las estadísticas aparecerán después de cerrar intentos.</p>`}</section>`;
}

function virtualFilterTeacherResultRows(){
  const host=document.querySelector("#virtual-teacher-results-table");if(!host)return;const query=(host.querySelector("#virtual-result-search")?.value||"").toLocaleLowerCase("es");
  const tbody=host.querySelector(".virtual-results-table tbody");if(!tbody)return;const rows=[...tbody.rows];
  if(host.querySelector("#virtual-result-sort")?.value==="grade")rows.sort((a,b)=>(Number(b.cells[7]?.textContent)||-Infinity)-(Number(a.cells[7]?.textContent)||-Infinity));
  rows.forEach(row=>{row.hidden=query&&!row.textContent.toLocaleLowerCase("es").includes(query);tbody.append(row);});
}

async function virtualArchiveExam(examId,archived){
  try{const {error}=await sb.rpc("archive_virtual_exam",{target_exam_id:examId,target_archived:archived});if(error)throw error;await virtualLoadTeacherExams();}catch(error){alert(`No se pudo cambiar el estado: ${translateError(error)}`);}
}

async function virtualAuthorizeRetry(examId,studentId){
  const reason=prompt("Indica el motivo para autorizar un nuevo intento:");if(!reason)return;
  try{const {error}=await sb.rpc("authorize_virtual_exam_retry",{target_exam_id:examId,target_student_id:studentId,authorization_reason:reason});if(error)throw error;await virtualLoadTeacherExams();alert("Se autorizó un intento adicional.");}catch(error){alert(`No se pudo autorizar: ${translateError(error)}`);}
}

async function virtualRetryPublish(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;const file=document.querySelector(`[data-draft-pdf="${examId}"]`)?.files?.[0];
  if(file&&(file.type!=="application/pdf"||file.size>50*1024*1024)){alert("Selecciona un PDF válido de hasta 50 MB.");return;}
  try{
    if(file){const {error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).upload(exam.pdf_path,file,{contentType:"application/pdf",upsert:true});if(error)throw error;}
    const {error}=await sb.rpc("publish_virtual_exam",{target_exam_id:examId});if(error)throw error;
    await virtualLoadTeacherExams();
  }catch(error){alert(`No se pudo publicar: ${translateError(error)}`);}
}

const VIRTUAL_EXAM_STEPS=["Información general","Documentos y claves","Calificación","Participantes","Seguridad","Revisión y publicación"];
function virtualRenderExamEditorPage(root){
  const page=root.querySelector("#virtual-exam-editor-page");page.innerHTML=`<section class="virtual-editor-shell">
    <header class="virtual-editor-header"><button type="button" class="virtual-back-link" data-back-exams>← Volver a exámenes</button><div class="virtual-editor-title"><h2 id="virtual-editor-title">Crear examen</h2><span id="virtual-step-counter">Paso 1 de 6</span></div><div class="virtual-progress-track"><i id="virtual-step-progress"></i></div></header>
    <form id="virtual-exam-create-form" novalidate>
      <div class="virtual-wizard-layout"><nav class="virtual-step-nav" aria-label="Etapas del examen">${VIRTUAL_EXAM_STEPS.map((title,index)=>`<button type="button" data-go-step="${index+1}" class="${index===0?"active":""}"><span>${index+1}</span>${title}</button>`).join("")}</nav>
      <div class="virtual-step-content">
       <section class="virtual-step-panel" data-step-panel="1"><h3>Información general</h3><div class="virtual-general-identity"><label>Nombre del examen<input name="title" maxlength="180" placeholder="Ej. Simulacro de admisión" autocomplete="off"></label><label>Descripción (opcional)<textarea name="description" rows="2" maxlength="1200" placeholder="Indicaciones generales"></textarea></label></div><fieldset class="virtual-general-group"><legend>Configuración del examen</legend><div class="virtual-field-row virtual-settings-row"><label>Preguntas<input name="question_count" type="number" min="1" max="500" value="20"></label><label>Alternativas<select name="option_count">${[2,3,4,5,6,7,8].map(count=>`<option value="${count}" ${count===5?"selected":""}>${count} alternativas</option>`).join("")}</select></label><label>Duración (min)<input name="duration_minutes" type="number" min="1" max="600" value="60"></label><label>Intentos<input name="attempts_allowed" type="number" min="1" max="20" value="1"></label></div></fieldset><fieldset class="virtual-general-group"><legend>Disponibilidad del examen</legend><div class="virtual-field-row virtual-dates-row"><label>Fecha y hora de apertura<input name="opens_at" type="datetime-local"></label><label>Fecha y hora de cierre<input name="closes_at" type="datetime-local"></label></div></fieldset></section>
       <section class="virtual-step-panel hidden" data-step-panel="2"><h3>Documentos y claves</h3><div class="virtual-document-section"><div class="virtual-section-heading"><div><h4>Documento del examen</h4><p>Sube el PDF que verán tus estudiantes. Máximo 50 MB.</p></div></div><label class="virtual-file-drop" for="virtual-exam-pdf"><span class="virtual-file-symbol" aria-hidden="true">PDF</span><strong id="virtual-pdf-file-name">Arrastra el PDF aquí o selecciona un archivo</strong><span>PDF · hasta 50 MB</span><input id="virtual-exam-pdf" name="pdf" type="file" accept="application/pdf,.pdf"></label><div class="virtual-file-actions"><button id="virtual-pdf-preview" class="btn secondary" type="button">Vista previa</button><button id="virtual-pdf-remove" class="btn secondary" type="button">Quitar archivo</button><small id="virtual-exam-upload-status" role="status"></small></div><div id="virtual-pdf-preview-host" class="virtual-pdf-preview-host hidden"></div></div><div class="virtual-key-editor"><div class="virtual-section-heading"><div><h4>Claves de respuestas</h4><p>Registra, pega o importa una clave. Revisa cada respuesta antes de publicar.</p></div></div><div class="virtual-key-mode-bar"><button type="button" data-key-mode="manual">Registro manual</button><button type="button" data-key-mode="paste">Pegar claves</button><label class="virtual-key-import">Importar PDF o imagen<input id="virtual-key-file" type="file" accept="application/pdf,image/png,image/jpeg,image/webp"></label></div><textarea id="virtual-answer-key" rows="2" placeholder="1. A&#10;2. C&#10;3. D"></textarea><p id="virtual-key-validation" role="status" aria-live="polite">Se requiere una respuesta válida para cada pregunta.</p><div id="virtual-key-summary" class="virtual-key-summary"></div><div id="virtual-key-table-host" class="virtual-key-table-host"></div></div></section>
       <section class="virtual-step-panel hidden" data-step-panel="3"><h3>Calificación</h3><p class="virtual-step-intro">Define cómo se calcula la nota y cuándo se mostrarán los resultados.</p><div class="virtual-form-grid virtual-score-grid"><label>Puntaje por respuesta correcta<input name="points_correct" type="number" step="0.001" value="1"></label><label>Puntaje por respuesta incorrecta<input name="points_incorrect" type="number" step="0.001" value="0"></label><label>Puntaje por respuesta en blanco<input name="points_blank" type="number" step="0.001" value="0"></label><label>Escala de nota<input name="grade_scale" type="number" min="0.001" step="0.001" value="20"></label><label>Decimales<select name="grade_decimals">${[0,1,2,3,4].map(n=>`<option value="${n}" ${n===1?"selected":""}>${n}</option>`).join("")}</select></label></div><div class="virtual-setting-group"><h4>Publicación y revisión</h4>${virtualToggleRow("publish_results","Mostrar resultados al finalizar","La nota se publica al cerrar el intento.")}${virtualToggleRow("show_answer_key","Permitir revisar las claves","Disponible después de publicar los resultados.")}</div></section>
       <section class="virtual-step-panel hidden" data-step-panel="4"><h3>Participantes</h3><p class="virtual-step-intro">Selecciona directamente los estudiantes que rendirán este examen.</p><fieldset class="virtual-assignees"><div class="virtual-assignee-tools"><input id="virtual-student-search" type="search" placeholder="Buscar por nombre o correo" aria-label="Buscar estudiante"><label class="virtual-select-all-row"><input id="virtual-select-all-students" type="checkbox"> Seleccionar todos los estudiantes autorizados</label><span id="virtual-selected-student-count">0 seleccionados</span></div><div id="virtual-assignee-list" class="virtual-assignee-list"></div></fieldset></section>
       <section class="virtual-step-panel hidden" data-step-panel="5"><h3>Seguridad y permisos</h3><p class="virtual-step-intro">El navegador registra eventos compatibles; no puede detectar todas las aplicaciones externas.</p><div class="virtual-setting-group"><h4>Seguridad del examen</h4>${virtualToggleRow("require_fullscreen","Exigir pantalla completa","Solicita pantalla completa al iniciar.")}${virtualToggleRow("end_on_tab_change","Finalizar por cambio de pestaña","Cierra y califica el intento si la página se oculta.",true)}${virtualToggleRow("end_on_focus_loss","Finalizar por pérdida de foco","Cierra el intento cuando la ventana pierde el foco.")}${virtualToggleRow("end_on_fullscreen_exit","Finalizar al salir de pantalla completa","Registra la salida y cierra el intento.")}</div><div class="virtual-setting-group"><h4>Permisos de descarga del PDF</h4>${virtualToggleRow("allow_download_before","Permitir descarga antes","El PDF estará disponible antes de la apertura.")}${virtualToggleRow("allow_download_during","Permitir descarga durante","El PDF se podrá descargar durante el intento.")}${virtualToggleRow("allow_download_after","Permitir descarga después","El PDF estará disponible al terminar.",true)}</div></section>
       <section class="virtual-step-panel hidden" data-step-panel="6"><h3>Revisión y publicación</h3><p class="virtual-step-intro">Revisa el examen antes de publicarlo. Puedes volver a cualquier etapa para cambiar la configuración.</p><div id="virtual-exam-review-summary" class="virtual-exam-review-summary"></div><p id="virtual-exam-create-status" class="virtual-form-status" role="status" aria-live="polite"></p></section>
      </div></div>
      <footer class="virtual-wizard-footer"><button id="virtual-step-prev" class="btn secondary" type="button" disabled>Anterior</button><div class="virtual-wizard-footer-actions"><button id="virtual-save-draft" class="btn secondary" type="button">Guardar borrador</button><button id="virtual-step-next" class="btn primary" type="button">Continuar ›</button><button id="virtual-publish-exam" class="btn primary hidden" type="button">Publicar examen</button></div></footer>
    </form></section>`;
  virtualBindTeacherForm(page);virtualRenderAssignees();virtualRenderWizardStep(1);
}

function virtualToggleRow(name,title,description,checked=false){return `<label class="virtual-setting-row"><span class="virtual-setting-copy"><strong>${title}</strong><small>${description}</small></span><input name="${name}" type="checkbox" role="switch" ${checked?"checked":""}><span class="virtual-switch" aria-hidden="true"></span></label>`;}

function virtualOpenCreateExam(){const root=document.querySelector("#virtual-exams-panel");if(!root)return null;virtualExamEditingId="";virtualExamDraftPdfPath=`${currentUser.id}/${crypto.randomUUID()}.pdf`;virtualExamPdfExists=false;virtualExamCurrentStep=1;virtualExamTeacherPage="editor";root.querySelector("#virtual-exam-list-page").classList.add("hidden");root.querySelector("#virtual-exam-results-page").classList.add("hidden");const page=root.querySelector("#virtual-exam-editor-page");page.classList.remove("hidden");virtualRenderExamEditorPage(root);virtualResetExamForm();virtualValidateAndPreviewKey(page);return page.querySelector("#virtual-exam-create-form");}

function virtualRenderWizardStep(step){virtualExamCurrentStep=Math.max(1,Math.min(6,step));const page=document.querySelector("#virtual-exam-editor-page"),form=page?.querySelector("#virtual-exam-create-form");if(!form)return;form.querySelectorAll("[data-step-panel]").forEach(panel=>panel.classList.toggle("hidden",Number(panel.dataset.stepPanel)!==virtualExamCurrentStep));form.querySelectorAll("[data-go-step]").forEach(button=>{const current=Number(button.dataset.goStep);button.classList.toggle("active",current===virtualExamCurrentStep);button.classList.toggle("complete",current<virtualExamCurrentStep);});page.querySelector("#virtual-step-counter").textContent=`Paso ${virtualExamCurrentStep} de 6`;page.querySelector("#virtual-step-progress").style.width=`${(virtualExamCurrentStep/6)*100}%`;page.querySelector("#virtual-step-prev").disabled=virtualExamCurrentStep===1;page.querySelector("#virtual-step-next").classList.toggle("hidden",virtualExamCurrentStep===6);page.querySelector("#virtual-publish-exam").classList.toggle("hidden",virtualExamCurrentStep!==6);if(virtualExamCurrentStep===6)virtualRenderExamReview();}

function virtualBindTeacherForm(page){
  const form=page.querySelector("#virtual-exam-create-form"),root=document.querySelector("#virtual-exams-panel");form.addEventListener("submit",event=>event.preventDefault());
  page.querySelector("[data-back-exams]").addEventListener("click",virtualShowExamList);
  page.querySelectorAll("[data-go-step]").forEach(button=>button.addEventListener("click",()=>virtualRenderWizardStep(Number(button.dataset.goStep))));
  page.querySelector("#virtual-step-prev").addEventListener("click",()=>virtualRenderWizardStep(virtualExamCurrentStep-1));
  page.querySelector("#virtual-step-next").addEventListener("click",()=>{if(virtualExamCurrentStep===1&&!virtualValidateGeneral(form))return;virtualRenderWizardStep(virtualExamCurrentStep+1);});
  page.querySelector("#virtual-save-draft").addEventListener("click",()=>virtualSaveExam(false));
  page.querySelector("#virtual-publish-exam").addEventListener("click",()=>virtualSaveExam(true));
  page.querySelector("#virtual-select-all-students").addEventListener("change",event=>{page.querySelectorAll('[name="assigned_student_ids"]').forEach(input=>input.checked=event.target.checked);virtualUpdateStudentCount(page);});
  page.querySelector("#virtual-student-search").addEventListener("input",event=>{const query=event.target.value.toLocaleLowerCase("es");page.querySelectorAll("#virtual-assignee-list label").forEach(label=>label.hidden=!label.textContent.toLocaleLowerCase("es").includes(query));});
  page.querySelector("#virtual-assignee-list").addEventListener("change",()=>virtualUpdateStudentCount(page));
  page.querySelector("#virtual-answer-key").addEventListener("input",()=>virtualValidateAndPreviewKey(page));
  form.elements.question_count.addEventListener("change",()=>virtualValidateAndPreviewKey(page));form.elements.option_count.addEventListener("change",()=>virtualValidateAndPreviewKey(page));
  page.querySelector("#virtual-key-file").addEventListener("change",event=>virtualImportAnswerKey(event.target.files?.[0],page.querySelector("#virtual-answer-key"),Number(form.elements.question_count.value),Number(form.elements.option_count.value)).then(()=>virtualValidateAndPreviewKey(page)));
  page.querySelectorAll("[data-key-mode]").forEach(button=>button.addEventListener("click",()=>{page.querySelectorAll("[data-key-mode]").forEach(item=>item.classList.toggle("active",item===button));if(button.dataset.keyMode==="manual"||button.dataset.keyMode==="paste")page.querySelector("#virtual-answer-key").focus();}));
  const fileInput=page.querySelector("#virtual-exam-pdf");fileInput.addEventListener("change",()=>virtualUpdatePdfFileLabel(page));
  const drop=page.querySelector(".virtual-file-drop");["dragenter","dragover"].forEach(type=>drop.addEventListener(type,event=>{event.preventDefault();drop.classList.add("dragging");}));["dragleave","drop"].forEach(type=>drop.addEventListener(type,event=>{event.preventDefault();drop.classList.remove("dragging");if(type==="drop"&&event.dataTransfer?.files?.length){fileInput.files=event.dataTransfer.files;virtualUpdatePdfFileLabel(page);}}));
  page.querySelector("#virtual-pdf-preview").addEventListener("click",()=>virtualPreviewPdf(page));page.querySelector("#virtual-pdf-remove").addEventListener("click",()=>{fileInput.value="";virtualExamDraftPdfPath=virtualExamEditingId?virtualTeacherExams.find(item=>item.id===virtualExamEditingId)?.pdf_path:"";virtualUpdatePdfFileLabel(page);page.querySelector("#virtual-pdf-preview-host").classList.add("hidden");});
  root.querySelector("#virtual-cancel-edit")?.addEventListener("click",virtualShowExamList);
}

function virtualValidateGeneral(form){const title=form.elements.title.value.trim(),questions=Number(form.elements.question_count.value),duration=Number(form.elements.duration_minutes.value),attempts=Number(form.elements.attempts_allowed.value);if(!title){form.elements.title.focus();form.elements.title.setCustomValidity("Ingresa el nombre del examen.");form.elements.title.reportValidity();form.elements.title.setCustomValidity("");return false;}if(!Number.isInteger(questions)||questions<1||questions>500){form.elements.question_count.focus();return false;}if(!Number.isInteger(duration)||duration<1||duration>600||!Number.isInteger(attempts)||attempts<1||attempts>20){alert("Revisa la duración y la cantidad de intentos.");return false;}const opens=form.elements.opens_at.value,closes=form.elements.closes_at.value;if(opens&&closes&&new Date(closes)<=new Date(opens)){alert("La fecha de cierre debe ser posterior a la apertura.");return false;}return true;}

function virtualRenderAssignees(selectedIds=[]){const host=document.querySelector("#virtual-exam-editor-page #virtual-assignee-list");if(!host)return;const selected=new Set(selectedIds),students=studentProfiles.filter(profile=>profile.role==="student");host.innerHTML=students.length?students.map(profile=>`<label><input type="checkbox" name="assigned_student_ids" value="${esc(profile.id)}" ${selected.has(profile.id)?"checked":""}><span>${esc(profile.full_name||profile.email||"Estudiante")}</span><small>${esc(profile.email||"")}</small></label>`).join(""):`<p class="virtual-assignee-empty">No hay estudiantes disponibles para asignar.</p>`;virtualUpdateStudentCount(host.closest("#virtual-exam-editor-page"));}

function virtualUpdateStudentCount(page){const count=page.querySelectorAll('[name="assigned_student_ids"]:checked').length;page.querySelector("#virtual-selected-student-count").textContent=`${count} seleccionado${count===1?"":"s"}`;}

function virtualLooseKeyMap(text,questionCount,optionCount){const map=new Map(),pattern=/(?:^|[^\w])(\d{1,3})\s*(?:[-).:=]|\s)\s*([A-H])\b/gi;for(const match of String(text).matchAll(pattern)){const q=Number(match[1]),answer=match[2].toUpperCase().charCodeAt(0)-65;if(q>=1&&q<=questionCount&&answer<optionCount&&!map.has(q))map.set(q,answer);}return map;}
function virtualLooseKeyArray(text,questionCount,optionCount){const map=virtualLooseKeyMap(text,questionCount,optionCount);return Array.from({length:questionCount},(_,index)=>map.has(index+1)?map.get(index+1):null);}
function virtualValidateAndPreviewKey(page){const form=page.querySelector("#virtual-exam-create-form"),qCount=Number(form.elements.question_count.value),oCount=Number(form.elements.option_count.value),input=page.querySelector("#virtual-answer-key"),parsed=virtualParseKey(input.value,qCount,oCount),loose=virtualLooseKeyMap(input.value,qCount,oCount),valid=parsed.error==="";virtualSetStatus(page.querySelector("#virtual-key-validation"),valid?`Clave completa: ${parsed.answers.length} respuestas. Confirma su exactitud antes de publicar.`:parsed.error,""+(valid?"success":"error"));page.querySelector("#virtual-key-summary").innerHTML=`<span>${qCount} preguntas</span><span>${loose.size} claves detectadas</span><span>${Math.max(0,qCount-loose.size)} pendientes</span><span>${valid?"0 requieren revisión":"Revisar clave"}</span>`;page.querySelector("#virtual-key-table-host").innerHTML=`<div class="virtual-key-table-scroll"><table class="virtual-key-table"><thead><tr><th>Pregunta</th><th>Alternativa correcta</th><th>Estado</th></tr></thead><tbody>${Array.from({length:qCount},(_,index)=>{const value=loose.get(index+1),state=value===undefined?"Pendiente":valid?"Válida":"Revisar";return `<tr><td>${String(index+1).padStart(2,"0")}</td><td><select data-key-answer="${index+1}" aria-label="Respuesta para la pregunta ${index+1}"><option value="">Seleccionar</option>${Array.from({length:oCount},(_,option)=>`<option value="${option}" ${value===option?"selected":""}>${String.fromCharCode(65+option)}</option>`).join("")}</select></td><td><span class="virtual-key-state ${state.toLowerCase()}">${state}</span></td></tr>`;}).join("")}</tbody></table></div>`;page.querySelectorAll("[data-key-answer]").forEach(select=>select.addEventListener("change",()=>{const values=[...page.querySelectorAll("[data-key-answer]")].map((item,index)=>item.value?`${index+1}. ${String.fromCharCode(65+Number(item.value))}`:"").filter(Boolean);input.value=values.join("\n");virtualValidateAndPreviewKey(page);}));}

async function virtualCheckPdfExists(path){if(!path||!sb)return false;const slash=path.lastIndexOf("/"),folder=slash<0?"":path.slice(0,slash),fileName=slash<0?path:path.slice(slash+1);try{const {data,error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).list(folder,{search:fileName,limit:100});if(error)throw error;return (data||[]).some(item=>item.name===fileName);}catch(error){console.warn("No se pudo verificar el PDF del examen:",error);return false;}}

function virtualUpdatePdfFileLabel(page){const file=page.querySelector("#virtual-exam-pdf").files?.[0],name=page.querySelector("#virtual-pdf-file-name");if(file){virtualExamDraftPdfPath=virtualExamDraftPdfPath||`${currentUser.id}/${crypto.randomUUID()}.pdf`;name.textContent=`${file.name} · ${(file.size/1024/1024).toFixed(1)} MB`;page.querySelector("#virtual-exam-upload-status").textContent="PDF listo para guardar";}else{name.textContent=virtualExamPdfExists?"Documento PDF guardado":"Arrastra el PDF aquí o selecciona un archivo";}}

async function virtualPreviewPdf(page){try{let blob=page.querySelector("#virtual-exam-pdf").files?.[0];if(!blob&&virtualExamDraftPdfPath){const {data,error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).download(virtualExamDraftPdfPath);if(error)throw error;blob=data;virtualExamPdfExists=true;}if(!blob){virtualSetStatus(page.querySelector("#virtual-exam-upload-status"),"Primero selecciona un PDF.","error");return;}if(virtualPreviewObjectUrl)URL.revokeObjectURL(virtualPreviewObjectUrl);virtualPreviewObjectUrl=URL.createObjectURL(blob);const host=page.querySelector("#virtual-pdf-preview-host");host.innerHTML=`<iframe title="Vista previa del PDF" src="${virtualPreviewObjectUrl}"></iframe>`;host.classList.remove("hidden");}catch(error){if(!page.querySelector("#virtual-exam-pdf").files?.[0])virtualExamPdfExists=false;virtualSetStatus(page.querySelector("#virtual-exam-upload-status"),translateError(error),"error");virtualUpdatePdfFileLabel(page);}}

function virtualRenderExamReview(){const page=document.querySelector("#virtual-exam-editor-page"),form=page?.querySelector("#virtual-exam-create-form");if(!form)return;const key=virtualParseKey(page.querySelector("#virtual-answer-key").value,Number(form.elements.question_count.value),Number(form.elements.option_count.value)),pdf=form.elements.pdf.files?.[0],students=[...form.querySelectorAll('[name="assigned_student_ids"]:checked')].map(item=>item.closest("label")?.querySelector("span")?.textContent||"Estudiante"),rows=[["Información general",`${form.elements.title.value||"Sin nombre"} · ${form.elements.question_count.value} preguntas · ${form.elements.option_count.value} alternativas · ${form.elements.duration_minutes.value} min · ${form.elements.attempts_allowed.value} intento(s)`],["Programación",`${form.elements.opens_at.value||"Sin apertura"} – ${form.elements.closes_at.value||"Sin cierre"}`],["Documento",pdf?.name||(virtualExamPdfExists?"PDF existente guardado":"PDF pendiente de cargar")],["Claves",key.error||`${key.answers.length} respuestas completas`],["Calificación",`${form.elements.points_correct.value} / ${form.elements.points_incorrect.value} / ${form.elements.points_blank.value} · escala ${form.elements.grade_scale.value}`],["Participantes",`${students.length} seleccionados${students.length?`: ${students.slice(0,4).join(", ")}${students.length>4?"…":""}`:""}`],["Resultados",form.elements.publish_results.checked?"Se publican al finalizar":"Se publican manualmente"],["Seguridad",[form.elements.require_fullscreen.checked?"Pantalla completa":"",form.elements.end_on_tab_change.checked?"Cambio de pestaña":"",form.elements.end_on_focus_loss.checked?"Pérdida de foco":"",form.elements.end_on_fullscreen_exit.checked?"Salida de pantalla completa":""].filter(Boolean).join(", ")||"Sin reglas de finalización"]];page.querySelector("#virtual-exam-review-summary").innerHTML=rows.map(([label,value])=>`<article><strong>${label}</strong><span>${esc(value)}</span><button type="button" data-edit-review-step="${label==="Información general"||label==="Programación"?1:label==="Documento"||label==="Claves"?2:label==="Calificación"||label==="Resultados"?3:label==="Participantes"?4:5}">Editar</button></article>`).join("");page.querySelectorAll("[data-edit-review-step]").forEach(button=>button.addEventListener("click",()=>virtualRenderWizardStep(Number(button.dataset.editReviewStep))));}

function virtualFilterExamCards(){const host=document.querySelector("#virtual-exam-directory");if(!host)return;const query=(document.querySelector("#virtual-exam-search")?.value||"").toLocaleLowerCase("es"),state=document.querySelector("#virtual-exam-status-filter")?.value||"all";host.querySelectorAll("[data-exam-card]").forEach(card=>card.hidden=(state!=="all"&&card.dataset.state!==state)||!card.dataset.search.includes(query));}

async function virtualEditExam(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  if(exam.published&&virtualTeacherExams.some(item=>item.id===examId)){
    const {data:attempts,error:attemptError}=await sb.from("teacher_virtual_exam_results").select("id").eq("exam_id",examId).limit(1);if(attemptError){alert(translateError(attemptError));return;}if(attempts?.length){alert("Este examen ya tiene intentos y sus respuestas no se pueden reemplazar. Administra los participantes con una copia nueva.");return;}
  }
  try{
    const [{data:key,error:keyError},{data:assigned,error:assignedError}]=await Promise.all([sb.from("virtual_exam_answer_keys").select("answers").eq("exam_id",examId).single(),sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId)]);if(keyError)throw keyError;if(assignedError)throw assignedError;
    const {data:detail,error:detailError}=await sb.from("virtual_exams").select("*").eq("id",examId).single();if(detailError)throw detailError;
    virtualOpenCreateExam();const page=document.querySelector("#virtual-exam-editor-page"),form=page.querySelector("#virtual-exam-create-form");virtualExamEditingId=examId;virtualExamDraftPdfPath=detail.pdf_path;page.querySelector("#virtual-editor-title").textContent="Editar examen";
    for(const name of ["title","description","question_count","option_count","duration_minutes","attempts_allowed","points_correct","points_incorrect","points_blank","grade_scale","grade_decimals"])form.elements[name].value=detail[name]??"";
    for(const name of ["opens_at","closes_at"])form.elements[name].value=detail[name]?new Date(new Date(detail[name]).getTime()-new Date(detail[name]).getTimezoneOffset()*60000).toISOString().slice(0,16):"";
    for(const name of ["publish_results","show_answer_key","allow_download_before","allow_download_during","allow_download_after","require_fullscreen","end_on_tab_change","end_on_focus_loss","end_on_fullscreen_exit"])form.elements[name].checked=Boolean(detail[name]);
    virtualExamPdfExists=await virtualCheckPdfExists(detail.pdf_path);page.querySelector("#virtual-pdf-file-name").textContent=virtualExamPdfExists?"Documento PDF guardado":"El PDF no está en almacenamiento; vuelve a cargarlo";page.querySelector("#virtual-answer-key").value=(key.answers||[]).map((answer,index)=>answer===null?"":`${index+1}. ${String.fromCharCode(65+answer)}`).filter(Boolean).join("\n");virtualRenderAssignees((assigned||[]).map(row=>row.student_id));virtualValidateAndPreviewKey(page);
  }catch(error){alert(`No se pudo abrir el examen: ${translateError(error)}`);}
}

function virtualResetExamForm(){const form=document.querySelector("#virtual-exam-editor-page #virtual-exam-create-form");if(!form)return;form.reset();form.elements.question_count.value=20;form.elements.duration_minutes.value=60;form.elements.attempts_allowed.value=1;form.elements.points_correct.value=1;form.elements.grade_scale.value=20;form.elements.allow_download_after.checked=true;form.elements.end_on_tab_change.checked=true;form.querySelector("#virtual-answer-key").value="";virtualRenderAssignees();}

async function virtualDuplicateExam(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  try{const [{data:key,error:keyError},{data:assigned,error:assignedError},{data:blob,error:pdfError},{data:detail,error:detailError}]=await Promise.all([sb.from("virtual_exam_answer_keys").select("answers").eq("exam_id",examId).single(),sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId),sb.storage.from(VIRTUAL_EXAM_BUCKET).download(exam.pdf_path),sb.from("virtual_exams").select("*").eq("id",examId).single()]);if(keyError)throw keyError;if(assignedError)throw assignedError;if(pdfError)throw pdfError;if(detailError)throw detailError;
    const file=new File([blob],`${exam.title}.pdf`,{type:"application/pdf"}),form=virtualOpenCreateExam(),page=document.querySelector("#virtual-exam-editor-page");for(const name of ["title","description","question_count","option_count","duration_minutes","attempts_allowed"])form.elements[name].value=name==="title"?`${exam.title} (copia)`:exam[name]??"";for(const name of ["points_correct","points_incorrect","points_blank","grade_scale","grade_decimals"])form.elements[name].value=detail[name];for(const name of ["publish_results","show_answer_key","allow_download_before","allow_download_during","allow_download_after","require_fullscreen","end_on_tab_change","end_on_focus_loss","end_on_fullscreen_exit"])form.elements[name].checked=Boolean(detail[name]);const transfer=new DataTransfer();transfer.items.add(file);form.elements.pdf.files=transfer.files;page.querySelector("#virtual-pdf-file-name").textContent=`${file.name} · ${(file.size/1024/1024).toFixed(1)} MB`;page.querySelector("#virtual-answer-key").value=(key.answers||[]).map((answer,index)=>`${index+1}. ${String.fromCharCode(65+answer)}`).join("\n");virtualRenderAssignees((assigned||[]).map(row=>row.student_id));virtualValidateAndPreviewKey(page);
  }catch(error){alert(`No se pudo duplicar: ${translateError(error)}`);}
}

async function virtualDeleteExam(examId){if(!confirm("¿Eliminar este examen? Solo se permite si todavía no tiene intentos."))return;try{const {error}=await sb.rpc("delete_virtual_exam",{target_exam_id:examId});if(error)throw error;await virtualLoadTeacherExams();}catch(error){alert(`No se pudo eliminar: ${translateError(error)}`);}}

async function virtualOpenStudentManager(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  try{const {data:assigned,error}=await sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId);if(error)throw error;document.querySelector("#virtual-assignment-dialog")?.remove();
    const dialog=document.createElement("dialog");dialog.id="virtual-assignment-dialog";dialog.className="virtual-assignment-dialog";const selected=new Set((assigned||[]).map(row=>row.student_id));
    dialog.innerHTML=`<form method="dialog" id="virtual-assignment-form"><header><div><span class="eyebrow">PARTICIPANTES</span><h2>Administrar estudiantes</h2><p>${esc(exam.title)}</p></div><button class="icon-btn" value="cancel" aria-label="Cerrar">×</button></header><label class="virtual-assignee-all"><input type="checkbox" id="virtual-assignment-all"> Seleccionar todos</label><div class="virtual-assignment-list">${studentProfiles.filter(profile=>profile.role==="student").map(profile=>`<label><input type="checkbox" name="student" value="${esc(profile.id)}" ${selected.has(profile.id)?"checked":""}><span>${esc(profile.full_name||profile.email||"Estudiante")}</span><small>${esc(profile.email||"")}</small></label>`).join("")}</div><p class="virtual-form-status" id="virtual-assignment-status" role="status"></p><footer><button class="btn secondary" value="cancel">Cancelar</button><button class="btn primary" id="virtual-assignment-save" type="button">Guardar participantes</button></footer></form>`;
    document.body.append(dialog);dialog.showModal();dialog.querySelector("#virtual-assignment-all").addEventListener("change",event=>dialog.querySelectorAll('[name="student"]').forEach(input=>input.checked=event.target.checked));
    dialog.querySelector("#virtual-assignment-save").addEventListener("click",async()=>{const button=dialog.querySelector("#virtual-assignment-save"),ids=[...dialog.querySelectorAll('[name="student"]:checked')].map(input=>input.value);if(!ids.length){virtualSetStatus("#virtual-assignment-status","Selecciona al menos un estudiante.","error");return;}button.disabled=true;try{const {error:saveError}=await sb.rpc("set_independent_virtual_exam_assignments",{target_exam_id:examId,assigned_students:ids});if(saveError)throw saveError;dialog.close();await virtualLoadTeacherExams();}catch(saveError){virtualSetStatus("#virtual-assignment-status",translateError(saveError),"error");button.disabled=false;}});
  }catch(error){alert(`No se pudieron cargar los participantes: ${translateError(error)}`);}
}

function virtualParseKey(text, questionCount, optionCount) {
  const answers = new Map();
  const invalid = [];
  const pattern = /(?:^|[^\w])(\d{1,3})\s*(?:[-).:=]|\s)\s*([A-H])\b/gi;
  for (const match of String(text).matchAll(pattern)) {
    const number = Number(match[1]);
    const option = match[2].toUpperCase().charCodeAt(0) - 65;
    if (number < 1 || number > questionCount) { invalid.push(`pregunta fuera de rango: ${number}`); continue; }
    if (option >= optionCount) { invalid.push(`alternativa ${String.fromCharCode(65 + option)} inválida en ${number}`); continue; }
    if (answers.has(number)) { invalid.push(`pregunta duplicada: ${number}`); continue; }
    answers.set(number, option);
  }
  const missing = Array.from({length:Math.max(0,questionCount)}, (_,index)=>index+1).filter(number=>!answers.has(number));
  if (!Number.isInteger(questionCount) || questionCount < 1) return {answers:[],error:"Indica una cantidad de preguntas válida."};
  if (invalid.length) return {answers:[],error:invalid.slice(0,4).join("; ")};
  if (missing.length) return {answers:[],error:`Faltan respuestas para: ${missing.slice(0,8).join(", ")}${missing.length>8?"…":""}.`};
  return {answers:Array.from({length:questionCount},(_,index)=>answers.get(index+1)),error:""};
}

function virtualLoadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  const existing = document.querySelector(`script[data-virtual-lib="${globalName}"]`);
  if (existing) return new Promise((resolve,reject)=>{ existing.addEventListener("load",()=>resolve(window[globalName]),{once:true}); existing.addEventListener("error",reject,{once:true}); });
  return new Promise((resolve,reject)=>{
    const script=document.createElement("script"); script.src=src; script.async=true; script.dataset.virtualLib=globalName;
    script.onload=()=>window[globalName]?resolve(window[globalName]):reject(new Error(`No se pudo iniciar ${globalName}.`));
    script.onerror=()=>reject(new Error(`No se pudo cargar ${globalName}; revisa tu conexión.`));
    document.head.append(script);
  });
}

async function virtualImportAnswerKey(file, target, questionCount, optionCount) {
  if (!file || !target) return;
  const status = document.querySelector("#virtual-key-validation");
  virtualSetStatus(status,"Leyendo el documento…","loading");
  try {
    let text = "";
    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      const pdfjs = await virtualLoadScript("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js","pdfjsLib");
      pdfjs.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
      const documentPdf=await pdfjs.getDocument({data:await file.arrayBuffer()}).promise;
      const pages=[];
      for(let pageNumber=1;pageNumber<=Math.min(documentPdf.numPages,30);pageNumber++){
        const page=await documentPdf.getPage(pageNumber); const content=await page.getTextContent();
        pages.push(content.items.map(item=>item.str).join(" "));
      }
      text=pages.join("\n");
      if(!text.replace(/\s/g,"")){
        const page=await documentPdf.getPage(1); const viewport=page.getViewport({scale:1.5}); const canvas=document.createElement("canvas"); canvas.width=viewport.width; canvas.height=viewport.height;
        await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
        const tesseract=await virtualLoadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js","Tesseract");
        const recognized=await tesseract.recognize(canvas,"eng"); text=recognized.data.text || "";
      }
    } else if (/image\/(png|jpeg|webp)/.test(file.type)) {
      const tesseract=await virtualLoadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js","Tesseract");
      const recognized=await tesseract.recognize(file,"eng"); text=recognized.data.text || "";
    } else throw new Error("Selecciona un PDF, PNG, JPG o WebP.");
    const parsed=virtualParseKey(text,questionCount,optionCount);
    if(!parsed.error){ target.value=parsed.answers.map((answer,index)=>`${index+1}. ${String.fromCharCode(65+answer)}`).join("\n"); target.dispatchEvent(new Event("input",{bubbles:true})); }
    else virtualSetStatus(status,`No se pudo validar toda la clave: ${parsed.error} Corrige el texto manualmente.`,"error");
  }catch(error){virtualSetStatus(status,error.message,"error");}
  finally { document.querySelector("#virtual-key-file").value=""; }
}

async function virtualSaveExam(publish){
  const page=document.querySelector("#virtual-exam-editor-page"),form=page?.querySelector("#virtual-exam-create-form"),status=page?.querySelector("#virtual-exam-create-status");if(!form)return;
  if(!virtualValidateGeneral(form))return;
  const qCount=Number(form.elements.question_count.value),oCount=Number(form.elements.option_count.value),key=virtualParseKey(page.querySelector("#virtual-answer-key").value,qCount,oCount),file=form.elements.pdf.files?.[0],studentIds=[...form.querySelectorAll('[name="assigned_student_ids"]:checked')].map(input=>input.value);
  if(file&&(file.type!=="application/pdf"||file.size>50*1024*1024)){virtualSetStatus(status,"Carga un PDF válido de hasta 50 MB.","error");virtualRenderWizardStep(2);return;}
  if(publish&&!virtualExamPdfExists&&!file){virtualSetStatus(status,"El PDF no está disponible en almacenamiento. Vuelve a cargarlo antes de publicar.","error");virtualRenderWizardStep(2);return;}
  if(publish&&key.error){virtualSetStatus(status,`Completa y revisa la clave antes de publicar. ${key.error}`,"error");virtualRenderWizardStep(2);return;}
  if(publish&&!studentIds.length){virtualSetStatus(status,"Asigna el examen al menos a un estudiante.","error");virtualRenderWizardStep(4);return;}
  const opens=form.elements.opens_at.value?new Date(form.elements.opens_at.value).toISOString():null,closes=form.elements.closes_at.value?new Date(form.elements.closes_at.value).toISOString():null;
  if(opens&&closes&&new Date(closes)<=new Date(opens)){virtualSetStatus(status,"La fecha de cierre debe ser posterior a la apertura.","error");virtualRenderWizardStep(1);return;}
  const val=name=>form.elements[name].value,checked=name=>form.elements[name].checked;
  const settings={title:val("title").trim(),description:val("description").trim(),question_count:qCount,option_count:oCount,duration_minutes:Number(val("duration_minutes")),opens_at:opens,closes_at:closes,attempts_allowed:Number(val("attempts_allowed")),points_correct:Number(val("points_correct")),points_incorrect:Number(val("points_incorrect")),points_blank:Number(val("points_blank")),grade_scale:Number(val("grade_scale")),grade_decimals:Number(val("grade_decimals")),publish_results:checked("publish_results"),show_answer_key:checked("show_answer_key"),allow_download_before:checked("allow_download_before"),allow_download_during:checked("allow_download_during"),allow_download_after:checked("allow_download_after"),require_fullscreen:checked("require_fullscreen"),end_on_tab_change:checked("end_on_tab_change"),end_on_focus_loss:checked("end_on_focus_loss"),end_on_fullscreen_exit:checked("end_on_fullscreen_exit")};
  const buttons=[page.querySelector("#virtual-save-draft"),page.querySelector("#virtual-publish-exam")];buttons.forEach(button=>button.disabled=true);
  try{
    if(publish&&!confirm("¿Publicar este examen para los estudiantes seleccionados?"))return;
    virtualSetStatus(status,publish?"Guardando y preparando la publicación…":"Guardando borrador…","loading");
    const parsedAnswers=key.error?virtualLooseKeyArray(page.querySelector("#virtual-answer-key").value,qCount,oCount):key.answers;
    const {data,error}=await sb.rpc("save_independent_virtual_exam_draft",{target_exam_id:virtualExamEditingId||null,exam_changes:settings,pdf_path:virtualExamDraftPdfPath||null,assigned_students:studentIds,answer_key:parsedAnswers,verify_for_publish:Boolean(publish)});if(error)throw error;
    const examId=data;
    if(file){virtualSetStatus(page.querySelector("#virtual-exam-upload-status"),"Subiendo el PDF…","loading");const {error:uploadError}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).upload(virtualExamDraftPdfPath,file,{contentType:"application/pdf",upsert:Boolean(virtualExamEditingId)});if(uploadError)throw uploadError;virtualExamPdfExists=true;}
    if(publish){const {error:publishError}=await sb.rpc("publish_virtual_exam",{target_exam_id:examId});if(publishError)throw publishError;}
    virtualSetStatus("#virtual-exam-list-status",publish?"Examen publicado y asignado correctamente.":"Borrador guardado correctamente.","success");virtualExamEditingId="";virtualExamTeacherPage="list";virtualShowExamList();await virtualLoadTeacherExams();
  }catch(error){console.error("Guardar examen virtual:",error);virtualSetStatus(status,`No se pudo ${publish?"publicar":"guardar"} el examen. ${virtualExamOperationError(error)}`,"error");}
  finally{buttons.forEach(button=>button.disabled=false);}
}

async function virtualExportTeacherResults(attempts) {
  const rows=[["Estudiante","Examen","Intento","Estado","Correctas","Incorrectas","En blanco","Puntaje","Nota","Motivo","Inicio","Finalización"],...attempts.map(a=>[studentProfiles.find(p=>p.id===a.student_id)?.full_name || "Alumno",virtualTeacherExams.find(e=>e.id===a.exam_id)?.title || "",a.attempt_number,a.status,a.correct_count??"",a.incorrect_count??"",a.blank_count??"",a.points_earned??"",a.grade??"",a.completion_reason||"",a.started_at||"",a.finished_at||""] )];
  try{const xlsx=await virtualLoadScript("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js","XLSX");const book=xlsx.utils.book_new();xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet(rows),"Resultados");xlsx.writeFile(book,"resultados-examenes.xlsx");return;}catch(error){console.warn("Excel no disponible, se exportará CSV.",error);}
  const csv="\uFEFF"+rows.map(row=>row.map(value=>`"${String(value).replaceAll('"','""')}"`).join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8"}); const url=URL.createObjectURL(blob); const a=document.createElement("a");a.href=url;a.download="resultados-examenes.csv";a.click();URL.revokeObjectURL(url);
}

async function renderVirtualExamStudentPage() {
  const root=document.querySelector("#student-virtual-exams");
  if(!root||currentUser?.role!=="student"||!sb)return;
  if(virtualStudentExamRefreshTimer){clearInterval(virtualStudentExamRefreshTimer);virtualStudentExamRefreshTimer=null;}
  const search=root.querySelector("[data-virtual-exam-search]")?.value||"";
  if(!root.querySelector(".virtual-student-exam-page"))root.innerHTML=`<div class="virtual-student-exam-page"><header class="virtual-student-heading"><div><span class="eyebrow">EVALUACIONES</span><h2>Mis exámenes</h2><p>Consulta tus evaluaciones y resultados.</p></div></header><p class="virtual-loading">Cargando tus exámenes…</p></div>`;
  try{
    const [{data:exams,error:examError},{data:attempts,error:attemptError}]=await Promise.all([
      sb.from("student_virtual_exam_catalog").select("id,title,description,question_count,option_count,duration_minutes,opens_at,closes_at,attempts_allowed,allowed_attempts,grade_scale,grade_decimals,points_correct,points_incorrect,points_blank,publish_results,allow_download_before,allow_download_during,allow_download_after,require_fullscreen,end_on_tab_change,end_on_focus_loss,end_on_fullscreen_exit,pdf_path,published").order("opens_at",{ascending:true,nullsFirst:true}),
      virtualFetchStudentExamHistory()
    ]);
    if(examError)throw examError;if(attemptError)throw attemptError;
    virtualStudentExams=exams||[];virtualStudentAttempts=attempts||[];
    virtualAppendStudentGrades(virtualStudentAttempts);
    if(virtualRestoreLastExamResult())return;
    renderCalendar("student");
    const now=Date.now();
    const grouped={available:[],scheduled:[],progress:[],finished:[]};
    virtualStudentExams.forEach(exam=>{
      const mine=virtualStudentAttempts.filter(a=>a.exam_id===exam.id);const active=mine.find(a=>a.status==="active"&&(!a.expires_at||new Date(a.expires_at).getTime()>now));const done=mine.filter(a=>a.status!=="active");const expired=mine.find(a=>a.status==="active"&&a.expires_at&&new Date(a.expires_at).getTime()<=now);
      if(active)grouped.progress.push({exam,attempt:active});
      else if(expired)grouped.finished.push({exam,attempt:expired,expired:true});
      else if(done.length>=Number(exam.allowed_attempts||exam.attempts_allowed))grouped.finished.push({exam,attempt:done[0]});
      else if(exam.opens_at&&new Date(exam.opens_at).getTime()>now)grouped.scheduled.push({exam});
      else if(exam.closes_at&&new Date(exam.closes_at).getTime()<=now)grouped.finished.push({exam,attempt:done[0]||null});
      else grouped.available.push({exam});
    });
    const page=root.querySelector(".virtual-student-exam-page")||root;const counts={all:virtualStudentExams.length,available:grouped.available.length,scheduled:grouped.scheduled.length,progress:grouped.progress.length,finished:grouped.finished.length};
    page.innerHTML=`<header class="virtual-student-heading"><div><span class="eyebrow">EVALUACIONES</span><h2>Mis exámenes</h2><p>Consulta tus evaluaciones y resultados.</p></div><label class="virtual-student-search"><span aria-hidden="true">⌕</span><input data-virtual-exam-search type="search" placeholder="Buscar examen" aria-label="Buscar examen" value="${esc(search)}"></label></header><section class="virtual-student-metrics" aria-label="Resumen de exámenes"><article><span>Disponibles</span><strong>${counts.available}</strong></article><article><span>En progreso</span><strong>${counts.progress}</strong></article><article><span>Finalizados</span><strong>${counts.finished}</strong></article></section><nav class="virtual-student-filters" role="group" aria-label="Filtrar exámenes">${[["all","Todos"],["available","Disponibles"],["scheduled","Programados"],["progress","En progreso"],["finished","Finalizados"]].map(([key,label])=>`<button type="button" aria-pressed="${virtualStudentExamFilter===key}" class="${virtualStudentExamFilter===key?"active":""}" data-exam-filter="${key}">${label}<span>${counts[key]}</span></button>`).join("")}</nav>${virtualStudentExams.length?`<div class="virtual-student-exam-grid">${[...grouped.available.map(item=>({...item,key:"available"})),...grouped.scheduled.map(item=>({...item,key:"scheduled"})),...grouped.progress.map(item=>({...item,key:"progress"})),...grouped.finished.map(item=>({...item,key:"finished"}))].map(item=>virtualStudentCard(item.exam,item.attempt,item.key,item.expired)).join("")}</div>`:`<div class="virtual-student-empty"><span aria-hidden="true">▤</span><h3>Aún no tienes exámenes asignados</h3><p>Cuando un profesor te asigne una evaluación, aparecerá aquí.</p></div>`}<p class="virtual-student-sync" role="status">Se actualiza automáticamente</p>`;
    root.querySelectorAll("[data-virtual-info]").forEach(button=>button.addEventListener("click",()=>{
      const examId=button.dataset.virtualInfo;
      const resultAttempt=button.closest(".virtual-student-exam-card")?.dataset.status==="finished"?virtualStudentAttempts.find(item=>item.exam_id===examId&&item.status!=="active"):null;
      const exam=virtualStudentExams.find(item=>item.id===examId);
      if(resultAttempt&&exam){virtualPersistLastExamResult(resultAttempt);virtualRenderStandaloneExamResult(exam,resultAttempt);return;}
      void renderVirtualExamInfoPage(examId);
    }));
    root.querySelectorAll("[data-virtual-pdf]").forEach(button=>button.addEventListener("click",()=>virtualDownloadExamPdf(button.dataset.virtualPdf,button.dataset.phase)));
    root.querySelectorAll("[data-virtual-review]").forEach(button=>button.addEventListener("click",()=>virtualShowStudentReview(button.dataset.virtualReview,button)));
    root.querySelectorAll("[data-virtual-exam-search]").forEach(input=>input.addEventListener("input",virtualApplyStudentExamFilters));
    root.querySelectorAll("[data-exam-filter]").forEach(button=>button.addEventListener("click",()=>{virtualStudentExamFilter=button.dataset.examFilter;root.querySelectorAll("[data-exam-filter]").forEach(tab=>{const selected=tab===button;tab.classList.toggle("active",selected);tab.setAttribute("aria-pressed",String(selected));});virtualApplyStudentExamFilters();}));
    virtualApplyStudentExamFilters();
    virtualStudentExamRefreshTimer=setInterval(()=>{if(!document.hidden&&!activeVirtualExam&&!virtualStudentExamRefreshBusy&&document.querySelector("#student-exams.active")){virtualStudentExamRefreshBusy=true;renderVirtualExamStudentPage().finally(()=>{virtualStudentExamRefreshBusy=false;});}},45000);
  }catch(error){console.error("Exámenes asignados:",error);const page=root.querySelector(".virtual-student-exam-page")||root;page.innerHTML=`<div class="virtual-empty virtual-error"><strong>No se pudieron cargar tus exámenes</strong><p>${esc(translateError(error))}</p><button class="btn secondary" type="button" onclick="renderVirtualExamStudentPage()">Reintentar</button></div>`;}
}

async function virtualFetchStudentExamHistory(){
  const columns="id,exam_id,attempt_number,status,started_at,expires_at,finished_at,completion_reason,correct_count,incorrect_count,blank_count,grade,publish_results,show_answer_key";
  const query=select=>sb.from("student_virtual_exam_history").select(select).order("started_at",{ascending:false});
  let response=await query(`${columns},elapsed_seconds`);
  if(response.error&&/elapsed_seconds/i.test(String(response.error.message||"")))response=await query(columns);
  return response;
}

function virtualApplyStudentExamFilters(){
  const root=document.querySelector("#student-virtual-exams");if(!root)return;const query=(root.querySelector("[data-virtual-exam-search]")?.value||"").trim().toLocaleLowerCase("es");let visible=0;
  root.querySelectorAll(".virtual-student-exam-card").forEach(card=>{const show=(virtualStudentExamFilter==="all"||card.dataset.status===virtualStudentExamFilter)&&(!query||card.dataset.search.includes(query));card.hidden=!show;if(show)visible++;});
  const grid=root.querySelector(".virtual-student-exam-grid");if(grid){let empty=grid.querySelector(".virtual-student-filter-empty");if(!visible&&!empty){empty=document.createElement("div");empty.className="virtual-student-filter-empty";empty.innerHTML="<strong>No hay exámenes en esta vista</strong><span>Prueba con otro filtro o término de búsqueda.</span>";grid.append(empty);}else if(visible&&empty)empty.remove();}
}

function virtualStudentSessionState(examId){
  try{return JSON.parse(sessionStorage.getItem(VIRTUAL_EXAM_SESSION_PREFIX+examId)||"null");}catch{return null;}
}

function virtualPersistLastExamResult(attempt){
  try{sessionStorage.setItem(VIRTUAL_EXAM_RESULT_REF_KEY,JSON.stringify({studentId:currentUser?.id,examId:attempt.exam_id,attemptId:attempt.attempt_id||attempt.id,title:attempt.exam_title,gradeScale:attempt.grade_scale}));}catch(error){console.warn("No se pudo conservar la referencia del resultado:",error);}
}

function virtualClearLastExamResult(){try{sessionStorage.removeItem(VIRTUAL_EXAM_RESULT_REF_KEY);}catch{}}

function virtualExamElapsedSeconds(startedAt,finishedAt){
  const start=Date.parse(startedAt),finish=Date.parse(finishedAt);
  return Number.isFinite(start)&&Number.isFinite(finish)?Math.max(0,Math.floor((finish-start)/1000)):null;
}

function virtualFormatExamElapsedTime(seconds){
  if(seconds===null||seconds===undefined||seconds===""||!Number.isFinite(Number(seconds)))return "--:--:--";
  const total=Math.max(0,Math.floor(Number(seconds))),hours=Math.floor(total/3600),minutes=Math.floor(total%3600/60),remaining=total%60;
  return [hours,minutes,remaining].map(value=>String(value).padStart(2,"0")).join(":");
}

function virtualRestoreLastExamResult(){
  let reference;
  try{reference=JSON.parse(sessionStorage.getItem(VIRTUAL_EXAM_RESULT_REF_KEY)||"null");}catch{return false;}
  if(!reference)return false;
  if(reference.studentId!==currentUser?.id){virtualClearLastExamResult();return false;}
  const attempt=virtualStudentAttempts.find(item=>item.id===reference.attemptId&&item.exam_id===reference.examId);
  if(!attempt||attempt.status==="active"){virtualClearLastExamResult();return false;}
  const exam=virtualStudentExams.find(item=>item.id===reference.examId)||{id:reference.examId,title:attempt.exam_title||reference.title||"Examen",grade_scale:reference.gradeScale};
  virtualRenderStandaloneExamResult(exam,attempt);
  return true;
}

function virtualStudentAttemptId(attempt){return String(attempt?.attempt_id||attempt?.id||"");}

function virtualStudentAttemptHasPublishedScore(attempt){return attempt?.publish_results===true&&attempt.grade!==null&&attempt.grade!==undefined&&Number.isFinite(Number(attempt.grade));}

function virtualStudentAttemptElapsed(attempt){
  const stored=attempt?.elapsed_seconds;
  if(stored!==null&&stored!==undefined&&stored!==""&&Number.isFinite(Number(stored)))return Math.max(0,Number(stored));
  return virtualExamElapsedSeconds(attempt?.started_at,attempt?.finished_at);
}

function virtualCompareStudentAttempts(left,right){
  const scoreDifference=Number(right.grade)-Number(left.grade);if(scoreDifference)return scoreDifference;
  const leftElapsed=virtualStudentAttemptElapsed(left),rightElapsed=virtualStudentAttemptElapsed(right);
  const timeDifference=(leftElapsed===null?Number.MAX_SAFE_INTEGER:leftElapsed)-(rightElapsed===null?Number.MAX_SAFE_INTEGER:rightElapsed);if(timeDifference)return timeDifference;
  const leftFinished=Date.parse(left.finished_at)||Number.MAX_SAFE_INTEGER,rightFinished=Date.parse(right.finished_at)||Number.MAX_SAFE_INTEGER;
  return leftFinished-rightFinished||Number(left.attempt_number||0)-Number(right.attempt_number||0)||virtualStudentAttemptId(left).localeCompare(virtualStudentAttemptId(right));
}

function virtualStudentAttemptRank(attempts){
  const finalized=(attempts||[]).filter(attempt=>attempt&&attempt.status!=="active");
  const graded=finalized.filter(virtualStudentAttemptHasPublishedScore).sort(virtualCompareStudentAttempts);
  const pending=finalized.filter(attempt=>!virtualStudentAttemptHasPublishedScore(attempt)).sort((a,b)=>Number(a.attempt_number||0)-Number(b.attempt_number||0)||virtualStudentAttemptId(a).localeCompare(virtualStudentAttemptId(b)));
  return {finalized,graded,ordered:[...graded,...pending]};
}

function virtualStudentExamCurrentStatus(exam,attempts){
  const now=Date.now(),allowed=Number(exam?.allowed_attempts??exam?.attempts_allowed??0);
  if((attempts||[]).some(attempt=>attempt.status==="active"&&(!attempt.expires_at||Date.parse(attempt.expires_at)>now)))return "En progreso";
  if(exam?.opens_at&&Date.parse(exam.opens_at)>now)return "Programado";
  if(exam?.closes_at&&Date.parse(exam.closes_at)<=now||allowed>0&&(attempts||[]).length>=allowed)return "Finalizado";
  return "Disponible";
}

function virtualRenderAttemptRanking(attempts,selectedId,gradeScale){
  const ranking=virtualStudentAttemptRank(attempts),positionById=new Map(ranking.graded.map((attempt,index)=>[virtualStudentAttemptId(attempt),index+1]));
  if(!ranking.ordered.length)return `<tr><td class="virtual-attempt-empty" colspan="5">Todavía no hay intentos finalizados.</td></tr>`;
  return ranking.ordered.map(attempt=>{
    const id=virtualStudentAttemptId(attempt),position=positionById.get(id),selected=id===String(selectedId),published=virtualStudentAttemptHasPublishedScore(attempt),elapsed=virtualStudentAttemptElapsed(attempt);
    const medal=position===1?`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8l-1 6 4 3-2 8H7l-2-8 4-3-1-6Z"/><path d="M9 3 8 9m7-6 1 6M9 16h6"/></svg>`:position&&position<=3?`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="14" r="7"/><path d="m8 8-2-5 5 2m5 3 2-5-5 2M10 14l1.4 1.4L14.5 12"/></svg>`:"";
    const medalClass=position===1?"gold":position===2?"silver":position===3?"bronze":"";
    const score=published?`${esc(attempt.grade)}${gradeScale!==null&&gradeScale!==undefined?` / ${esc(gradeScale)}`:""}`:"Pendiente";
    return `<tr class="virtual-attempt-ranking-row${selected?" is-selected":""}" data-attempt-id="${esc(id)}"><td data-label="Posición"><span class="virtual-attempt-position ${medalClass}">${position?`${medal}<strong>${position}</strong>`:"—"}</span></td><td data-label="Intento"><strong>${esc(attempt.attempt_number??"—")}</strong></td><td data-label="Puntaje"><span class="virtual-attempt-score${published?"":" is-pending"}">${score}</span>${position===1?`<small class="virtual-attempt-best">Mejor intento</small>`:""}</td><td data-label="Tiempo">${virtualFormatExamElapsedTime(elapsed)}</td><td data-label="Acción"><button class="btn secondary virtual-attempt-select" type="button" data-select-attempt="${esc(id)}" aria-pressed="${selected}">Ver resultado</button></td></tr>`;
  }).join("");
}

function virtualRenderAttemptDetail(exam,result){
  const published=virtualStudentAttemptHasPublishedScore(result),gradeScale=exam?.grade_scale,elapsed=virtualFormatExamElapsedTime(virtualStudentAttemptElapsed(result));
  const grade=published?`${esc(result.grade)}${gradeScale!==null&&gradeScale!==undefined?`<span> / ${esc(gradeScale)}</span>`:""}`:"Pendiente";
  const answerValue=(key,alias)=>{const value=result[key]??result[alias];return published&&value!==null&&value!==undefined?esc(value):"—";};
  const completion=result.completion_reason?virtualExamCompletionLabel(result.completion_reason):"No disponible";
  const attemptId=virtualStudentAttemptId(result),showAnswerKey=(result.show_answer_key??exam?.show_answer_key)===true;
  return `<article class="virtual-attempt-detail" aria-labelledby="virtual-attempt-detail-title"><header><div><span class="eyebrow">RESULTADO INDIVIDUAL</span><h2 id="virtual-attempt-detail-title">Intento ${esc(result.attempt_number??"—")}</h2></div><span class="virtual-attempt-publish-state${published?" is-published":""}">${published?"Resultado publicado":"Pendiente de publicación"}</span></header><section class="virtual-attempt-detail-score"><small>Puntaje final</small><strong>${grade}</strong></section>${published?"":`<p class="virtual-attempt-detail-pending" role="status">El profesor aún no ha publicado el puntaje ni el detalle de respuestas.</p>`}<section class="virtual-attempt-answer-counts" aria-label="Resumen de respuestas"><div class="correct"><span>Correctas</span><strong>${answerValue("correct_count","correct")}</strong></div><div class="incorrect"><span>Incorrectas</span><strong>${answerValue("incorrect_count","incorrect")}</strong></div><div class="blank"><span>En blanco</span><strong>${answerValue("blank_count","blank")}</strong></div></section><dl class="virtual-attempt-detail-meta"><div><dt>Tiempo empleado</dt><dd>${elapsed}</dd></div><div><dt>Finalizado</dt><dd>${esc(result.finished_at?virtualInfoDate(result.finished_at):"No disponible")}</dd></div><div><dt>Motivo</dt><dd>${esc(completion)}</dd></div></dl><div class="virtual-attempt-detail-actions">${published&&showAnswerKey?`<div data-review-container><button class="btn secondary" data-virtual-review="${esc(attemptId)}" type="button">Ver respuestas</button></div>`:""}${exam?.allow_download_after===true?`<button class="btn secondary" data-virtual-pdf="${esc(exam.id)}" data-phase="after" type="button">Descargar PDF</button>`:""}</div></article>`;
}

function virtualRenderAttemptEvolutionChart(exam,attempts,selectedId){
  const ranking=virtualStudentAttemptRank(attempts),points=ranking.graded.slice().sort((a,b)=>Number(a.attempt_number||0)-Number(b.attempt_number||0)||Date.parse(a.started_at||0)-Date.parse(b.started_at||0));
  if(!points.length)return `<section class="virtual-exam-evolution" aria-labelledby="virtual-exam-evolution-title"><header><div><span class="eyebrow">PROGRESO</span><h2 id="virtual-exam-evolution-title">Evolución del puntaje</h2></div></header><p class="virtual-exam-evolution-empty">El gráfico estará disponible cuando se publiquen puntajes de intentos finalizados.</p></section>`;
  const width=640,height=220,left=48,right=18,top=24,bottom=38,plotWidth=width-left-right,plotHeight=height-top-bottom;
  const maxAttempt=Math.max(1,...points.map(item=>Number(item.attempt_number)||1)),configuredScale=Number(exam?.grade_scale)||0,scale=Math.max(configuredScale,...points.map(item=>Number(item.grade)||0),1);
  const x=item=>left+(maxAttempt===1?plotWidth/2:((Math.max(1,Number(item.attempt_number)||1)-1)/(maxAttempt-1))*plotWidth);
  const y=item=>top+plotHeight-(Number(item.grade)/scale)*plotHeight;
  const bestId=virtualStudentAttemptId(ranking.graded[0]),pointLabel=item=>`Intento ${item.attempt_number} · ${Number(item.grade).toLocaleString("es-PE")}${configuredScale>0?` / ${configuredScale.toLocaleString("es-PE")}`:""}`;
  const tickValues=[0,scale/2,scale];
  const grid=tickValues.map(value=>{const py=top+plotHeight-(value/scale)*plotHeight;return `<g class="virtual-evolution-tick"><line x1="${left}" y1="${py}" x2="${width-right}" y2="${py}"/><text x="${left-8}" y="${py+4}" text-anchor="end">${Number(value).toLocaleString("es-PE",{maximumFractionDigits:1})}</text></g>`;}).join("");
  const step=Math.max(1,Math.ceil(maxAttempt/7));
  const xTicks=Array.from({length:maxAttempt},(_,index)=>index+1).filter(value=>value===1||value===maxAttempt||value%step===0).map(value=>`<text class="virtual-evolution-x-tick" x="${left+(maxAttempt===1?plotWidth/2:(value-1)/(maxAttempt-1)*plotWidth)}" y="${height-12}" text-anchor="middle">${value}</text>`).join("");
  const line=points.length>1?`<polyline class="virtual-evolution-line" points="${points.map(item=>`${x(item)},${y(item)}`).join(" ")}"/>`:"";
  const marks=points.map(item=>{const id=virtualStudentAttemptId(item),best=id===bestId,selected=id===String(selectedId);return `<circle class="virtual-evolution-point${best?" is-best":""}${selected?" is-selected":""}" cx="${x(item)}" cy="${y(item)}" r="${selected?7:best?6:5}" tabindex="0" role="button" data-select-attempt="${esc(id)}" aria-label="Ver ${esc(pointLabel(item))}" aria-pressed="${selected}"><title>${esc(pointLabel(item))}${best?" · Mejor puntaje":""}</title></circle>`;}).join("");
  const selected=points.find(item=>virtualStudentAttemptId(item)===String(selectedId))||points[0];
  return `<section class="virtual-exam-evolution" aria-labelledby="virtual-exam-evolution-title"><header><div><span class="eyebrow">PROGRESO</span><h2 id="virtual-exam-evolution-title">Evolución del puntaje</h2></div><output id="virtual-evolution-readout" aria-live="polite">${esc(pointLabel(selected))}</output></header><svg class="virtual-exam-evolution-chart" viewBox="0 0 ${width} ${height}" role="group" aria-label="Puntaje de cada intento en orden cronológico"><text class="virtual-evolution-axis-title" transform="translate(14 ${height/2}) rotate(-90)" text-anchor="middle">Puntaje</text>${grid}<line class="virtual-evolution-axis" x1="${left}" y1="${top+plotHeight}" x2="${width-right}" y2="${top+plotHeight}"/>${line}${xTicks}${marks}<text class="virtual-evolution-axis-title" x="${width-right}" y="${height-1}" text-anchor="end">Intento</text></svg><div class="virtual-evolution-legend"><span><i aria-hidden="true"></i> Puntaje</span><span class="best"><i aria-hidden="true"></i> Mejor puntaje</span></div></section>`;
}

function virtualRenderStandaloneExamResult(exam,result){
  const content=document.querySelector("#virtual-exam-result-content");if(!content)return;
  const resultId=virtualStudentAttemptId(result);
  const index=virtualStudentAttempts.findIndex(attempt=>attempt.exam_id===result.exam_id&&virtualStudentAttemptId(attempt)===resultId);
  const normalized={...result,id:resultId,attempt_id:resultId,exam_id:result.exam_id||exam?.id};
  if(index<0)virtualStudentAttempts=[...virtualStudentAttempts,normalized];else virtualStudentAttempts=virtualStudentAttempts.map((attempt,position)=>position===index?{...attempt,...normalized}:attempt);
  const attempts=virtualStudentAttempts.filter(attempt=>attempt.exam_id===exam.id),ranking=virtualStudentAttemptRank(attempts);
  const selected=attempts.find(attempt=>virtualStudentAttemptId(attempt)===resultId&&attempt.status!=="active")||ranking.finalized.slice().sort((a,b)=>(Date.parse(b.finished_at)||Date.parse(b.started_at)||0)-(Date.parse(a.finished_at)||Date.parse(a.started_at)||0))[0]||normalized;
  const allowed=Number(exam.allowed_attempts??exam.attempts_allowed??0),attemptsUsed=attempts.length;
  const best=ranking.graded[0],average=ranking.graded.length?ranking.graded.reduce((sum,attempt)=>sum+Number(attempt.grade),0)/ranking.graded.length:null;
  const showScore=attempt=>virtualStudentAttemptHasPublishedScore(attempt)?`${esc(attempt.grade)}${exam.grade_scale!==null&&exam.grade_scale!==undefined?` / ${esc(exam.grade_scale)}`:""}`:"Pendiente";
  const status=virtualStudentExamCurrentStatus(exam,attempts);
  content.innerHTML=`<section class="virtual-exam-performance-page" aria-label="Resultados y rendimiento del examen"><header class="virtual-exam-performance-heading"><div><span class="eyebrow">ANÁLISIS DE RENDIMIENTO</span><h1>${esc(exam.title||result.exam_title||"Examen")}</h1><p>Compara tus intentos y consulta cada resultado.</p></div><div class="virtual-performance-heading-actions"><span class="virtual-performance-state" data-state="${status==="Finalizado"?"finished":status==="En progreso"?"progress":status==="Programado"?"scheduled":"available"}">${esc(status)}</span><button class="btn secondary" id="virtual-exam-final-return" type="button">Volver a exámenes</button></div></header><section class="virtual-performance-summary" aria-label="Resumen del rendimiento"><article><span>Mejor puntaje</span><strong>${best?showScore(best):"Pendiente"}</strong></article><article><span>Promedio de intentos finalizados</span><strong>${average===null?"Pendiente":`${average.toLocaleString("es-PE",{maximumFractionDigits:2})}${exam.grade_scale!==null&&exam.grade_scale!==undefined?` / ${esc(exam.grade_scale)}`:""}`}</strong></article><article><span>Intentos realizados</span><strong>${attemptsUsed}${allowed>0?` / ${allowed}`:" / —"}</strong></article></section>${ranking.graded.length?"":`<p class="virtual-performance-publication-note" role="status">Los puntajes aparecerán aquí cuando el profesor publique los resultados.</p>`}<div class="virtual-performance-main"><section class="virtual-attempt-ranking" aria-labelledby="virtual-attempt-ranking-title"><header><div><span class="eyebrow">HISTORIAL PERSONAL</span><h2 id="virtual-attempt-ranking-title">Ranking de intentos</h2></div><span>${ranking.finalized.length} ${ranking.finalized.length===1?"intento":"intentos"}</span></header><div class="virtual-attempt-table-wrap"><table><thead><tr><th>Posición</th><th>Intento</th><th>Puntaje</th><th>Tiempo</th><th>Acción</th></tr></thead><tbody>${virtualRenderAttemptRanking(attempts,virtualStudentAttemptId(selected),exam.grade_scale)}</tbody></table></div></section><div id="virtual-attempt-detail" aria-live="polite">${virtualRenderAttemptDetail(exam,selected)}</div></div>${virtualRenderAttemptEvolutionChart(exam,attempts,virtualStudentAttemptId(selected))}</section>`;
  const bindDetailActions=()=>{
    content.querySelectorAll("#virtual-attempt-detail [data-virtual-pdf]").forEach(button=>button.addEventListener("click",()=>virtualDownloadExamPdf(button.dataset.virtualPdf,button.dataset.phase)));
    content.querySelectorAll("#virtual-attempt-detail [data-virtual-review]").forEach(button=>button.addEventListener("click",()=>virtualShowStudentReview(button.dataset.virtualReview,button)));
  };
  const selectAttempt=attemptId=>{
    const chosen=attempts.find(attempt=>virtualStudentAttemptId(attempt)===String(attemptId)&&attempt.status!=="active");if(!chosen)return;
    content.querySelector("#virtual-attempt-detail").innerHTML=virtualRenderAttemptDetail(exam,chosen);
    content.querySelectorAll("[data-select-attempt]").forEach(control=>{const selectedControl=control.dataset.selectAttempt===String(attemptId);control.classList.toggle("is-selected",selectedControl);control.setAttribute("aria-pressed",String(selectedControl));});
    content.querySelectorAll(".virtual-attempt-ranking-row").forEach(row=>row.classList.toggle("is-selected",row.dataset.attemptId===String(attemptId)));
    const readout=content.querySelector("#virtual-evolution-readout");if(readout)readout.textContent=virtualStudentAttemptHasPublishedScore(chosen)?`Intento ${chosen.attempt_number} · ${Number(chosen.grade).toLocaleString("es-PE")}${Number(exam.grade_scale)>0?` / ${Number(exam.grade_scale).toLocaleString("es-PE")}`:""}`:`Intento ${chosen.attempt_number} · puntaje pendiente`;
    virtualPersistLastExamResult(chosen);bindDetailActions();
  };
  content.querySelectorAll("[data-select-attempt]").forEach(control=>{
    control.addEventListener("click",()=>selectAttempt(control.dataset.selectAttempt));
    if(control.tagName?.toLowerCase()==="circle")control.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();selectAttempt(control.dataset.selectAttempt);}});
  });
  bindDetailActions();
  document.body.classList.remove("exam-in-progress");
  show("virtual-exam-result-view");document.body.classList.add("virtual-exam-result-mode");
  content.querySelector("#virtual-exam-final-return")?.addEventListener("click",()=>{
    virtualClearLastExamResult();document.body.classList.remove("virtual-exam-result-mode");show("student-view");
    document.querySelectorAll("#student-view .tab-content").forEach(tab=>tab.classList.toggle("active",tab.id==="student-exams"));
    document.querySelectorAll("#session-area [data-student-tab]").forEach(tab=>{const selectedTab=tab.dataset.studentTab==="student-exams";tab.classList.toggle("active",selectedTab);tab.setAttribute("aria-current",selectedTab?"page":"false");});
    renderVirtualExamStudentPage();
  });
}

function virtualInfoDate(value){return value?new Date(value).toLocaleString("es-PE",{dateStyle:"long",timeStyle:"short"}):"No especificada";}

function virtualExamInstructionItems(value){
  const lines=String(value||"").split(/\r?\n+/).map(line=>line.trim()).filter(Boolean);
  const items=lines.flatMap(line=>{
    const cleaned=line.replace(/^(?:[•·*-]\s*)+/,"");
    if(lines.length>1)return [cleaned];
    return (cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g)||[cleaned]).map(sentence=>sentence.trim()).filter(Boolean);
  });
  return items;
}

function virtualStudentExamState(exam,attempt,eligibility){
  const now=Date.now();
  if(eligibility?.active_attempt&&eligibility.allowed)return {key:"progress",label:"En progreso"};
  if(eligibility?.allowed===true)return {key:"available",label:"Disponible"};
  if(eligibility?.reason==="scheduled")return {key:"scheduled",label:"Programado"};
  if(eligibility?.reason==="closed")return {key:"finished",label:"Finalizado"};
  if(eligibility?.reason==="attempts_exhausted")return {key:"exhausted",label:"Intentos agotados"};
  if(eligibility?.reason==="concurrent_session"||eligibility?.reason==="session_required")return {key:"progress",label:"Intento activo"};
  if(exam.opens_at&&new Date(exam.opens_at).getTime()>now)return {key:"scheduled",label:"Programado"};
  if(exam.closes_at&&new Date(exam.closes_at).getTime()<=now)return {key:"finished",label:"Finalizado"};
  if(attempt&&attempt.status!=="active")return {key:"finished",label:"Finalizado"};
  return {key:"available",label:"Disponible"};
}

function virtualExamSecurityRules(exam){
  const rules=[];
  if(exam.end_on_tab_change)rules.push("Cambiar de pestaña finalizará automáticamente tu examen.");
  if(exam.end_on_focus_loss)rules.push("Cambiar de ventana o abrir otra aplicación, cuando lo detecte el navegador, finalizará automáticamente tu examen.");
  if(exam.require_fullscreen)rules.push("Debes permanecer en modo de pantalla completa durante toda la evaluación.");
  if(exam.end_on_fullscreen_exit)rules.push("Salir del modo de pantalla completa finalizará automáticamente tu examen.");
  rules.push("No está permitido rendir el examen simultáneamente desde otros dispositivos o sesiones.");
  return rules;
}

function virtualExamPoints(value,kind){
  const number=Number(value||0);const formatted=Math.abs(number).toLocaleString("es-PE",{minimumFractionDigits:2,maximumFractionDigits:4});
  if(kind==="positive")return `+${formatted}`;
  if(kind==="negative"&&number<0)return `−${formatted}`;
  if(kind==="negative"&&number>0)return `+${formatted}`;
  return `${number<0?"−":""}${formatted}`;
}

async function renderVirtualExamInfoPage(examId){
  const root=document.querySelector("#student-virtual-exams");if(!root||currentUser?.role!=="student"||!sb)return;
  if(virtualStudentExamRefreshTimer){clearInterval(virtualStudentExamRefreshTimer);virtualStudentExamRefreshTimer=null;}
  const exam=virtualStudentExams.find(item=>item.id===examId);
  if(!exam){root.innerHTML=`<div class="virtual-student-info-error"><strong>No se pudo abrir este examen</strong><p>No aparece entre los exámenes asignados a tu cuenta.</p><button class="btn secondary" type="button" data-back-to-exams>Volver a Mis exámenes</button></div>`;root.querySelector("[data-back-to-exams]")?.addEventListener("click",renderVirtualExamStudentPage);return;}
  root.innerHTML=`<section class="virtual-exam-info-page"><div class="virtual-exam-info-loading" role="status">Verificando disponibilidad del examen…</div></section>`;
  try{
    const session=virtualStudentSessionState(examId);
    const {data:eligibility,error}=await sb.rpc("check_virtual_exam_start",{target_exam_id:examId,target_session_token:session?.sessionToken||null});if(error)throw error;
    const attempt=virtualStudentAttempts.find(item=>item.exam_id===exam.id&&item.status==="active")||virtualStudentAttempts.find(item=>item.exam_id===exam.id);
    const state=virtualStudentExamState(exam,attempt,eligibility||{});
    const security=virtualExamSecurityRules(exam);
    const instructions=String(exam.description||"").trim();
    const pointsCorrect=virtualExamPoints(exam.points_correct,"positive");
    const pointsIncorrect=virtualExamPoints(exam.points_incorrect,"negative");
    const pointsBlank=virtualExamPoints(exam.points_blank,"neutral");
    const attemptsAllowed=Number(eligibility?.attempts_allowed??exam.allowed_attempts??exam.attempts_allowed??0);
    const attemptsUsed=Number(eligibility?.attempts_used??0);
    const attemptSummary=eligibility?.active_attempt?`Intento ${eligibility.attempt_number||attempt?.attempt_number||"en curso"} de ${attemptsAllowed}`:`${Number(eligibility?.attempts_remaining??Math.max(0,attemptsAllowed-attemptsUsed))} de ${attemptsAllowed} disponibles`;
    const attemptsLabel=eligibility?.active_attempt?"Intento actual":"Intentos disponibles";
    const canStart=eligibility?.allowed===true;
    const startLabel=eligibility?.active_attempt?"Continuar examen":"Iniciar examen";
    const activeSecurity=security;
    const scoreMax=virtualExamPoints(Number(exam.question_count)*Number(exam.points_correct),"positive");
    const instructionItems=virtualExamInstructionItems(instructions||"Lee cada pregunta y selecciona una alternativa. Tus respuestas se guardan automáticamente. El intento finalizará cuando se agote el tiempo.");
    const icons={questions:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2"/></svg>',duration:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></svg>',attempts:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 11.9-3"/></svg>',score:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v18l-7-4-7 4z"/><path d="m9 11 2 2 4-4"/></svg>',play:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z"/></svg>',shield:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 6v5c0 5-3.4 8.3-8 10-4.6-1.7-8-5-8-10V6z"/><path d="m9 12 2 2 4-4"/></svg>'};
    const scoreScale=`0 – ${esc(exam.grade_scale)}`;
    root.innerHTML=`<section class="virtual-exam-info-page"><header class="virtual-exam-info-hero"><button type="button" class="virtual-info-back" data-back-to-exams><span aria-hidden="true">←</span> Volver a mis exámenes</button><div class="virtual-exam-info-heading"><div><span class="eyebrow">INFORMACIÓN DEL EXAMEN</span><h1>${esc(exam.title)}</h1></div><span class="virtual-info-state ${state.key}"><i aria-hidden="true"></i>${state.label}</span></div></header><section class="virtual-exam-info-facts" aria-label="Datos principales del examen"><article class="questions">${icons.questions}<span>Preguntas</span><strong>${exam.question_count}</strong></article><article class="duration">${icons.duration}<span>Duración</span><strong>${exam.duration_minutes} <small>minutos</small></strong></article><article class="attempts">${icons.attempts}<span>${attemptsLabel}</span><strong>${esc(attemptSummary)}</strong></article><article class="score">${icons.score}<span>Puntaje bruto máximo</span><strong>${scoreMax} <small>puntos</small></strong></article></section><div class="virtual-exam-info-content"><div class="virtual-exam-info-main"><section class="virtual-info-section virtual-info-dates"><h2>Fechas</h2><div><p><span>Apertura</span><strong>${esc(virtualInfoDate(exam.opens_at))}</strong></p><p><span>Cierre</span><strong>${esc(virtualInfoDate(exam.closes_at))}</strong></p></div></section><section class="virtual-info-section virtual-info-instructions"><h2>Instrucciones</h2><ul>${instructionItems.map(item=>`<li>${esc(item)}</li>`).join("")}</ul></section>${activeSecurity.length?`<section class="virtual-info-security"><h2>${icons.shield} Normas de seguridad activadas</h2><ul>${activeSecurity.map(rule=>`<li>${esc(rule)}</li>`).join("")}</ul></section>`:""}</div><aside class="virtual-info-scoring"><h2>Sistema de puntuación</h2><div class="virtual-info-score-row correct"><span><i aria-hidden="true">✓</i> Correcta</span><strong>${pointsCorrect}</strong></div><div class="virtual-info-score-row incorrect"><span><i aria-hidden="true">×</i> Incorrecta</span><strong>${pointsIncorrect}</strong></div><div class="virtual-info-score-row blank"><span><i aria-hidden="true">○</i> En blanco</span><strong>${pointsBlank}</strong></div><div class="virtual-info-grade-scale"><small>Escala de calificación</small><strong>${scoreScale}</strong><span>El puntaje bruto se convierte a esta escala.</span></div></aside><form class="virtual-info-start-form"><p id="virtual-exam-info-message" class="virtual-exam-info-message" role="status" aria-live="polite">${canStart?"El cronómetro comenzará cuando el servidor confirme el inicio del examen.":esc(eligibility?.message||"No se puede iniciar este examen en este momento.")}</p><button class="btn virtual-info-start-button" id="virtual-info-start" data-can-start="${canStart}" type="submit" ${canStart?"":"disabled"} aria-disabled="${!canStart}">${icons.play}<span>${startLabel}</span></button></form></div></section>`;
    root.querySelector("[data-back-to-exams]")?.addEventListener("click",renderVirtualExamStudentPage);
    const form=root.querySelector(".virtual-info-start-form");
    form.addEventListener("submit",event=>{event.preventDefault();void virtualStartStudentExam(exam.id);});
  }catch(error){console.error("Validación previa de examen:",error);root.innerHTML=`<section class="virtual-exam-info-page"><div class="virtual-exam-info-error" role="alert"><strong>No se pudo verificar el examen</strong><p>${esc(virtualExamOperationError(error))}</p><button class="btn secondary" type="button" data-back-to-exams>Volver a Mis exámenes</button><button class="btn primary" type="button" data-retry-preflight>Reintentar verificación</button></div></section>`;root.querySelector("[data-back-to-exams]")?.addEventListener("click",renderVirtualExamStudentPage);root.querySelector("[data-retry-preflight]")?.addEventListener("click",()=>renderVirtualExamInfoPage(examId));}
}

function virtualAppendStudentGrades(attempts){
  const body=document.querySelector("#student-grades-body");if(!body)return;body.querySelectorAll(".virtual-grade-row").forEach(row=>row.remove());
  const released=(attempts||[]).filter(attempt=>attempt.status!=="active"&&attempt.publish_results&&attempt.grade!==null);
  if(!released.length)return;body.querySelector(".empty-row")?.remove();
  released.forEach(attempt=>{
    const exam=virtualStudentExams.find(item=>item.id===attempt.exam_id);const row=document.createElement("tr");row.className="virtual-grade-row";
    row.innerHTML=`<td>Examen independiente</td><td>${esc(attempt.exam_title||exam?.title||"Examen virtual")}</td><td>${attempt.attempt_number}</td><td>${attempt.grade} / ${exam?.grade_scale||20}</td><td>${attempt.correct_count??"—"} / ${exam?.question_count||"—"}</td><td>${attempt.finished_at?`${formatDateOnly(attempt.finished_at)} ${formatTimeOnly(attempt.finished_at)}`:"—"}</td><td>${attempt.show_answer_key?`<button class="icon-btn" data-virtual-review="${attempt.id}" type="button">Ver respuestas</button>`:"—"}</td>`;
    body.append(row);
  });
  body.querySelectorAll("[data-virtual-review]").forEach(button=>button.onclick=()=>virtualShowStudentReview(button.dataset.virtualReview,button));
}

async function virtualShowStudentReview(attemptId,button){
  const cell=button.closest("[data-review-container]")||button.closest("td");if(!cell)return;const existing=cell.querySelector(".virtual-review-list");if(existing){existing.remove();button.textContent="Ver respuestas";return;}
  try{const {data,error}=await sb.rpc("get_virtual_exam_review",{target_attempt_id:attemptId});if(error)throw error;const list=document.createElement("div");list.className="virtual-review-list";list.innerHTML=Object.entries(data||{}).map(([number,item])=>`<p>${String(number).padStart(2,"0")}: ${item.selected===null?"En blanco":VIRTUAL_EXAM_OPTIONS[item.selected]} · Clave ${VIRTUAL_EXAM_OPTIONS[item.correct]}</p>`).join("");cell.append(list);button.textContent="Ocultar respuestas";}catch(error){alert(translateError(error));}
}

function virtualAppendTeacherGrades(attempts){
  const host=document.querySelector("#teacher-grades-body");if(!host)return;host.querySelector(".virtual-grade-group")?.remove();
  const released=(attempts||[]).filter(attempt=>attempt.status!=="active");if(!released.length)return;
  const grouped=new Map();released.forEach(attempt=>{const list=grouped.get(attempt.student_id)||[];list.push(attempt);grouped.set(attempt.student_id,list);});
  const group=document.createElement("details");group.className="student-result-group virtual-grade-group";
  group.innerHTML=`<summary><span class="student-result-avatar" aria-hidden="true">E</span><span class="student-result-name"><strong>Exámenes PDF</strong><small>${released.length} ${released.length===1?"intento":"intentos"}</small></span><span class="student-best-score"><small>Promedio</small><strong>${released.filter(a=>a.grade!==null).length?(released.reduce((sum,a)=>sum+(Number(a.grade)||0),0)/released.filter(a=>a.grade!==null).length).toFixed(1):"—"}</strong></span><span class="student-result-toggle" aria-hidden="true"></span></summary><div class="student-grade-list">${[...grouped].flatMap(([studentId,rows])=>rows.map(attempt=>`<article class="student-grade-row"><div class="grade-exam"><small>${esc(studentProfiles.find(p=>p.id===studentId)?.full_name||"Alumno")}</small><strong>${esc(virtualTeacherExams.find(exam=>exam.id===attempt.exam_id)?.title||"Examen virtual")}</strong><span>Examen independiente · Intento ${attempt.attempt_number}</span></div><div><small>Nota</small><strong class="grade">${attempt.grade??"No publicada"}</strong><span>${attempt.correct_count??"—"} correctas · ${attempt.incorrect_count??"—"} incorrectas · ${attempt.blank_count??"—"} en blanco</span></div><div><small>Estado</small><strong>${esc(attempt.completion_reason||attempt.status)}</strong></div></article>`)).join("")}</div>`;
  host.append(group);
}

function virtualExamCompletionLabel(reason,expired=false){
  if(expired)return "El tiempo del intento venció";
  const labels={submitted:"Entregado por ti",timed_out:"Tiempo agotado",terminated:"Intento cerrado",manual_submit:"Entregado por ti",timeout:"Tiempo agotado",time_expired:"Tiempo agotado",teacher_terminated:"Intento cerrado",tab_change:"Cerrado por cambio de pestaña",focus_loss:"Cerrado por pérdida de foco",fullscreen_exit:"Cerrado por salir de pantalla completa",page_exit:"Cerrado al salir de la página",concurrent_session:"Cerrado por otra sesión",heartbeat_timeout:"Cerrado tras una interrupción de conexión",manual_report:"Cerrado por una incidencia de seguridad"};
  const key=String(reason||"").trim().toLowerCase();return labels[key]||(/tiempo agotado|time.*out|timeout/i.test(key)?"Tiempo agotado":/entregad|submitted/i.test(key)?"Entregado por ti":/pestañ|tab.change/i.test(key)?"Cerrado por cambio de pestaña":/perdid[ao] de foco|focus.loss/i.test(key)?"Cerrado por pérdida de foco":/pantalla completa|fullscreen/i.test(key)?"Cerrado por salir de pantalla completa":/terminad|closed|incidencia|security/i.test(key)?"Intento cerrado":"Finalizado");
}

function virtualStudentCard(exam,attempt,key,expired=false){
  const date=value=>value?new Date(value).toLocaleString("es-PE",{dateStyle:"medium",timeStyle:"short"}):"";
  const state=key==="progress"?"En progreso":key==="scheduled"?"Programado":key==="finished"?"Finalizado":"Disponible";
  const detail=key==="scheduled"?`Apertura · ${date(exam.opens_at)}`:key==="finished"?attempt?.finished_at?`Finalizado · ${date(attempt.finished_at)}`:expired?"Cierre pendiente de confirmación":exam.closes_at?`Periodo finalizado · ${date(exam.closes_at)}`:"Periodo finalizado":key==="progress"?`Cierre · ${date(attempt?.expires_at||exam.closes_at)||"Sin fecha"}`:exam.closes_at?`Cierre · ${date(exam.closes_at)}`:"Sin fecha de cierre";
  const actionLabel=key==="available"?"Ingresar al examen":key==="progress"?"Continuar examen":"Ver resultado";
  const action=key==="scheduled"?"":`<div class="virtual-student-card-actions"><button class="btn primary" data-virtual-info="${exam.id}" type="button">${actionLabel}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></button></div>`;
  const searchable=`${exam.title||""} ${exam.description||""}`.toLocaleLowerCase("es");
  return `<article class="virtual-student-exam-card" data-status="${key}" data-search="${esc(searchable)}"><div class="virtual-student-card-head"><span class="virtual-status ${key}">${state}</span></div><h3>${esc(exam.title)}</h3><div class="virtual-student-meta"><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h11a2 2 0 0 1 2 2v13H8a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3h10v3M9 10h8M9 14h8M9 18h5"/></svg>${exam.question_count} preguntas</span><span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${exam.duration_minutes} min</span></div><p class="virtual-student-date"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg><span>${esc(detail)}</span></p>${action}</article>`;
}

async function virtualStartStudentExam(examId,{wakeLockAcknowledged=false}={}){
  const exam=virtualStudentExams.find(item=>item.id===examId);const root=document.querySelector("#student-virtual-exams");const button=root?.querySelector("#virtual-info-start");const message=root?.querySelector("#virtual-exam-info-message");
  if(!exam||!root||virtualExamEntryBusy||button?.dataset.canStart!=="true")return;
  virtualExamEntryBusy=true;if(button){button.disabled=true;button.setAttribute("aria-disabled","true");button.setAttribute("aria-busy","true");button.textContent="Verificando e iniciando…";}
  let enteredFullscreenForExam=false;let state=virtualStudentSessionState(examId);const sessionStorageKey=VIRTUAL_EXAM_SESSION_PREFIX+examId;const sessionToken=state?.sessionToken||crypto.randomUUID();
  if(!state?.sessionToken){state={sessionToken};sessionStorage.setItem(sessionStorageKey,JSON.stringify(state));}
  const showMessage=(text,stateName="")=>{const target=document.querySelector("#virtual-exam-info-message");if(target){target.textContent=text;target.dataset.state=stateName;}};
  try{
    showMessage("Confirmando con el servidor que puedes iniciar…","loading");
    const {data:eligibility,error:checkError}=await sb.rpc("check_virtual_exam_start",{target_exam_id:examId,target_session_token:sessionToken});if(checkError)throw checkError;
    if(eligibility?.allowed!==true){await renderVirtualExamInfoPage(examId);return;}
    if(!wakeLockAcknowledged&&!await virtualPrepareScreenWakeLock()){
      const explanation=virtualWakeLockSupported()?"El navegador no permitió mantener la pantalla encendida. Puedes continuar; que el Wake Lock se libere no cuenta por sí solo como una infracción.":"Este navegador no admite mantener la pantalla encendida. Puedes continuar; la inactividad del teclado o del ratón no es una infracción.";
      const target=document.querySelector("#virtual-exam-info-message");
      if(target){target.dataset.state="warning";target.innerHTML=`<span>${esc(explanation)}</span><div class="virtual-wake-choice"><button class="btn primary" type="button" data-wake-continue>Continuar sin bloqueo</button><button class="btn secondary" type="button" data-wake-cancel>Volver</button></div>`;target.querySelector("[data-wake-continue]").addEventListener("click",()=>{target.textContent="Continuando sin bloqueo de pantalla…";void virtualStartStudentExam(examId,{wakeLockAcknowledged:true});});target.querySelector("[data-wake-cancel]").addEventListener("click",()=>{target.textContent="El cronómetro comenzará solo cuando el servidor confirme el inicio.";target.dataset.state="";if(button){button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z"/></svg><span>Iniciar examen</span>';button.disabled=false;button.setAttribute("aria-disabled","false");}});}
      await virtualReleaseScreenWakeLock();return;
    }
    if(exam.require_fullscreen&&!document.fullscreenElement){try{await document.documentElement.requestFullscreen();enteredFullscreenForExam=true;}catch{showMessage("Este examen requiere pantalla completa. Permítela desde el aviso del navegador y vuelve a intentarlo.","error");await virtualReleaseScreenWakeLock();return;}}
    showMessage("Iniciando tu intento seguro…","loading");
    const {data,error}=await sb.rpc("start_virtual_exam",{target_exam_id:examId,target_session_token:sessionToken});if(error)throw error;
    if(data?.error==="concurrent_session")throw new Error("Este examen ya tiene un intento activo en otra sesión.");
    if(data.status!=="active")throw new Error("El intento ya finalizó.");
    state={sessionToken,attemptId:data.attempt_id};sessionStorage.setItem(sessionStorageKey,JSON.stringify(state));
    virtualServerOffset=Date.parse(data.server_now)-Date.now();
    await virtualOpenStudentExam(exam,data,state);
  }catch(error){if(!activeVirtualExam)await virtualReleaseScreenWakeLock();if(enteredFullscreenForExam&&document.fullscreenElement)await document.exitFullscreen().catch(()=>{});showMessage(virtualExamOperationError(error),"error");}
  finally{virtualExamEntryBusy=false;const startButton=document.querySelector("#virtual-info-start");if(startButton){startButton.removeAttribute("aria-busy");if(!document.querySelector("[data-wake-continue]")){const actionLabel=state?.attemptId?"Continuar examen":"Iniciar examen";startButton.innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z"/></svg><span>${actionLabel}</span>`;const enabled=startButton.dataset.canStart==="true";startButton.disabled=!enabled;startButton.setAttribute("aria-disabled",String(!enabled));}}}
}

async function virtualOpenStudentExam(exam,attempt,state){
  activeVirtualExam={exam:{...exam,pdf_path:attempt.pdf_path,allow_download_during:attempt.allow_download_during,require_fullscreen:attempt.require_fullscreen,end_on_tab_change:attempt.end_on_tab_change,end_on_focus_loss:attempt.end_on_focus_loss,end_on_fullscreen_exit:attempt.end_on_fullscreen_exit},attempt,state};virtualExamFinishBusy=false;virtualAnswerMap={};virtualMarkedQuestions=new Set();
  void virtualRequestScreenWakeLock();
  const {data:responses,error}=await sb.from("virtual_exam_responses").select("question_number,selected_option,marked_for_review").eq("attempt_id",attempt.attempt_id);
  if(error)throw error;
  (responses||[]).forEach(row=>{if(row.selected_option!==null)virtualAnswerMap[row.question_number]=row.selected_option;if(row.marked_for_review)virtualMarkedQuestions.add(row.question_number);});
  document.body.classList.add("exam-in-progress");show("virtual-exam-view");
  document.querySelector("#virtual-exam-title").textContent=exam.title;
  virtualRenderAnswerSheet();virtualUpdateAnswerProgress();
  document.querySelector("#virtual-exam-submit").onclick=()=>{if(confirm("¿Finalizar y enviar tus respuestas? Esta acción es definitiva."))void virtualFinishStudentExam("submitted","Entregado por el alumno");};
  document.querySelector("#virtual-exam-pending").onclick=()=>document.querySelector(".virtual-answer-row[data-pending='true']")?.scrollIntoView({block:"center",behavior:"smooth"});
  document.querySelector("#virtual-exam-answer-list").onclick=virtualAnswerClick;
  virtualBindSplitter();virtualBindPdfToolbar();
  const {data:signed,error:signedError}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).createSignedUrl(attempt.pdf_path,300);
  if(signedError)throw signedError;virtualPdfSignedUrl=signed.signedUrl;
  document.querySelector("#virtual-pdf-download").disabled=!attempt.allow_download_during;
  await virtualRenderPdf(virtualPdfSignedUrl);
  const remaining=()=>Math.max(0,Math.ceil((Date.parse(attempt.expires_at)-(Date.now()+virtualServerOffset))/1000));
  virtualExamTick=async()=>{const seconds=remaining();const minutes=Math.floor(seconds/60);document.querySelector("#virtual-exam-clock").textContent=`${String(Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;document.querySelector("#virtual-exam-clock").classList.toggle("danger",seconds<=60);if(seconds===0)await virtualFinishStudentExam("timed_out","Tiempo agotado");};
  clearInterval(virtualTimer);virtualTimer=setInterval(virtualExamTick,1000);virtualExamTick();
  clearInterval(virtualHeartbeat);virtualHeartbeat=setInterval(virtualTouchAttempt,15000);
  virtualBindSecurity(attempt);
  const existingPending=JSON.parse(localStorage.getItem(VIRTUAL_EXAM_PENDING_PREFIX+attempt.attempt_id)||"[]");
  if(existingPending.length)virtualFlushPending();
}

function virtualRenderAnswerSheet(){
  const host=document.querySelector("#virtual-exam-answer-list");const {exam}=activeVirtualExam;const letters=VIRTUAL_EXAM_OPTIONS.slice(0,exam.option_count).split("");
  host.innerHTML=Array.from({length:exam.question_count},(_,index)=>{const q=index+1;const value=virtualAnswerMap[q],marked=virtualMarkedQuestions.has(q);return `<div class="virtual-answer-row ${value!==undefined?"answered":""} ${marked?"marked":""}" data-question="${q}" data-pending="${value===undefined}"><span class="virtual-answer-number">${String(q).padStart(2,"0")}</span><div class="virtual-answer-options" role="group" aria-label="Pregunta ${q}">${letters.map((letter,option)=>`<button type="button" class="virtual-option ${value===option?"selected":""}" data-question="${q}" data-option="${option}" aria-pressed="${value===option}" aria-label="Pregunta ${q}, alternativa ${letter}">${letter}</button>`).join("")}</div><button type="button" class="virtual-review-toggle ${marked?"active":""}" data-review-question="${q}" aria-pressed="${marked}" aria-label="${marked?"Quitar marca para revisar":"Marcar para revisar"} pregunta ${q}" title="${marked?"Quitar marca de revisión":"Marcar pregunta para revisar después"}">⚑</button></div>`;}).join("");
}

function virtualAnswerClick(event){
  const option=event.target.closest(".virtual-option");const mark=event.target.closest(".virtual-review-toggle");
  if(mark){const q=Number(mark.dataset.reviewQuestion);virtualMarkedQuestions.has(q)?virtualMarkedQuestions.delete(q):virtualMarkedQuestions.add(q);mark.classList.toggle("active",virtualMarkedQuestions.has(q));mark.setAttribute("aria-pressed",String(virtualMarkedQuestions.has(q)));virtualQueueAnswer(q);return;}
  if(!option||virtualExamFinishBusy)return;const q=Number(option.dataset.question);const selected=Number(option.dataset.option);
  if(virtualAnswerMap[q]===selected)delete virtualAnswerMap[q];else virtualAnswerMap[q]=selected;
  const row=document.querySelector(`.virtual-answer-row[data-question="${q}"]`);row?.classList.toggle("answered",virtualAnswerMap[q]!==undefined);row?.setAttribute("data-pending",String(virtualAnswerMap[q]===undefined));
  row?.querySelectorAll(".virtual-option").forEach(button=>{const active=virtualAnswerMap[q]===Number(button.dataset.option);button.classList.toggle("selected",active);button.setAttribute("aria-pressed",String(active));});
  virtualUpdateAnswerProgress();virtualQueueAnswer(q);
}

function virtualUpdateAnswerProgress(){
  if(!activeVirtualExam)return;const total=activeVirtualExam.exam.question_count;const answered=Object.keys(virtualAnswerMap).length;
  document.querySelector("#virtual-exam-answered").textContent=`${answered} de ${total} respondidas`;
  document.querySelector("#virtual-exam-progress-bar").style.width=`${Math.round(answered/total*100)}%`;
}

function virtualQueueAnswer(question){
  if(!activeVirtualExam)return;const id=activeVirtualExam.attempt.attempt_id;const pending=JSON.parse(localStorage.getItem(VIRTUAL_EXAM_PENDING_PREFIX+id)||"[]");
  const answer={question,option:virtualAnswerMap[question]??null,marked:virtualMarkedQuestions.has(question)};const rest=pending.filter(item=>item.question!==question);rest.push(answer);localStorage.setItem(VIRTUAL_EXAM_PENDING_PREFIX+id,JSON.stringify(rest));if(virtualSaveBusy)virtualSaveQueued=true;
  virtualSetStatus("#virtual-exam-save-status",navigator.onLine?"Guardando…":"Sin conexión; respuesta en cola",navigator.onLine?"loading":"offline");
  clearTimeout(virtualSaveTimer);virtualSaveTimer=setTimeout(virtualFlushPending,220);
}

async function virtualFlushPending(){
  if(!activeVirtualExam||!navigator.onLine||virtualSaveBusy)return;const id=activeVirtualExam.attempt.attempt_id;const key=VIRTUAL_EXAM_PENDING_PREFIX+id;const pending=JSON.parse(localStorage.getItem(key)||"[]");if(!pending.length){virtualSetStatus("#virtual-exam-save-status","Todas las respuestas guardadas","saved");return;}
  virtualSaveBusy=true;
  try{for(const answer of pending){const {error}=await sb.rpc("save_virtual_exam_response",{target_attempt_id:id,target_question:answer.question,target_option:answer.option,target_marked:answer.marked});if(error)throw error;const latest=JSON.parse(localStorage.getItem(key)||"[]");localStorage.setItem(key,JSON.stringify(latest.filter(item=>item.question!==answer.question||item.option!==answer.option||item.marked!==answer.marked)));}if(JSON.parse(localStorage.getItem(key)||"[]").length)virtualSaveQueued=true;else virtualSetStatus("#virtual-exam-save-status","Todas las respuestas guardadas","saved");}
  catch(error){virtualSetStatus("#virtual-exam-save-status",navigator.onLine?`No se guardó: ${translateError(error)}`:"Sin conexión; respuesta en cola","error");}
  finally{virtualSaveBusy=false;if(virtualSaveQueued){virtualSaveQueued=false;virtualFlushPending();}}
}

async function virtualTouchAttempt(){
  if(!activeVirtualExam||!navigator.onLine||virtualExamFinishBusy)return;
  const {data,error}=await sb.rpc("touch_virtual_exam_attempt",{target_attempt_id:activeVirtualExam.attempt.attempt_id,target_session_token:activeVirtualExam.state.sessionToken});
  if(error){console.error("Heartbeat del examen:",error);return;}if(data.server_now)virtualServerOffset=Date.parse(data.server_now)-Date.now();if(data.status!=="active")await virtualFinishStudentExam(data.status,data.status==="timed_out"?"Tiempo agotado":"El intento se cerró en el servidor.",true);
}

function virtualBindSecurity(attempt){
  document.onvisibilitychange=()=>{if(document.visibilityState==="visible"&&activeVirtualExam&&!virtualExamFinishBusy){virtualWakeLockRecoveryAttempts=0;void virtualRequestScreenWakeLock();}if(document.visibilityState==="hidden"&&activeVirtualExam?.exam.end_on_tab_change)virtualViolation("tab_change","Cambio de pestaña detectado.");};
  window.onblur=()=>{if(activeVirtualExam?.exam.end_on_focus_loss&&Date.now()>virtualFocusIgnoreUntil)setTimeout(()=>{if(activeVirtualExam&&document.visibilityState==="visible"&&!document.hasFocus()&&Date.now()>virtualFocusIgnoreUntil)virtualViolation("focus_loss","Pérdida de foco detectada.");},800);};
  document.onfullscreenchange=()=>{if(activeVirtualExam?.exam.end_on_fullscreen_exit&&document.fullscreenElement===null)virtualViolation("fullscreen_exit","Se salió del modo de pantalla completa.");};
  window.onpagehide=()=>{if(activeVirtualExam)virtualViolation("page_exit","Se abandonó la página del examen.",true);};
  window.ononline=()=>virtualFlushPending();
}

function virtualUnbindSecurity(){document.onvisibilitychange=null;document.onfullscreenchange=null;window.onblur=null;window.onpagehide=null;window.ononline=null;}

function virtualViolation(reason,message,quiet=false){if(!activeVirtualExam||virtualExamFinishBusy)return;virtualExamFinishBusy=true;virtualDisableAnswers();void virtualFinishStudentExam("terminated",reason,quiet);}

function virtualDisableAnswers(){document.querySelectorAll("#virtual-exam-answer-list button").forEach(button=>button.disabled=true);document.querySelector("#virtual-exam-submit").disabled=true;}

function virtualEnableFinishButton(){const button=document.querySelector("#virtual-exam-submit");if(button&&activeVirtualExam&&!virtualExamFinishBusy)button.disabled=false;}

function virtualEnableAnswers(){if(!activeVirtualExam||virtualExamFinishBusy)return;document.querySelectorAll("#virtual-exam-answer-list button").forEach(button=>button.disabled=false);virtualEnableFinishButton();}

async function virtualFlushPendingBeforeFinish(){
  const key=VIRTUAL_EXAM_PENDING_PREFIX+activeVirtualExam.attempt.attempt_id,deadline=Date.now()+10000;
  while(virtualSaveBusy&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,50));
  if(virtualSaveBusy)throw new Error("Una respuesta sigue guardándose. Espera un momento y vuelve a finalizar.");
  await virtualFlushPending();
  const pending=JSON.parse(localStorage.getItem(key)||"[]");
  if(pending.length)throw new Error(navigator.onLine?"Hay respuestas pendientes de guardar. Revisa la conexión y vuelve a intentar.":"Sin conexión: conecta internet para finalizar el examen.");
}

async function virtualRequestExamFinish(attemptId,status,reason){
  let timeout;
  try{
    return await Promise.race([
      sb.rpc("finish_virtual_exam",{target_attempt_id:attemptId,target_status:status,target_reason:reason}),
      new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error("El servidor está tardando. Tus respuestas se conservan; vuelve a intentar finalizar.")),20000);})
    ]);
  }finally{clearTimeout(timeout);}
}

async function virtualFinishStudentExam(status,reason,silent=false){
  if(!activeVirtualExam||virtualExamFinishBusy&&status!=="terminated")return false;virtualExamFinishBusy=true;virtualDisableAnswers();clearInterval(virtualTimer);clearInterval(virtualHeartbeat);clearTimeout(virtualSaveTimer);
  virtualSetStatus("#virtual-exam-save-status",status==="submitted"?"Enviando respuestas para calificar…":"Finalizando examen…","loading");
  try{
    await virtualFlushPendingBeforeFinish();
    virtualSetStatus("#virtual-exam-save-status","Confirmando el cierre con el servidor…","loading");
    const {data,error}=await virtualRequestExamFinish(activeVirtualExam.attempt.attempt_id,status,reason);if(error)throw error;if(!data||!["submitted","timed_out","terminated"].includes(data.status))throw new Error("El servidor todavía no confirma que el examen haya finalizado.");status=data.status;
    await virtualReleaseScreenWakeLock();
    const finishedExam=activeVirtualExam.exam;const finishedAttempt={...data,attempt_id:activeVirtualExam.attempt.attempt_id,attempt_number:data.attempt_number??activeVirtualExam.attempt.attempt_number,exam_id:finishedExam.id,exam_title:finishedExam.title,grade_scale:finishedExam.grade_scale,show_answer_key:finishedExam.show_answer_key,completion_reason:data.completion_reason||reason,started_at:activeVirtualExam.attempt.started_at,elapsed_seconds:data.elapsed_seconds??virtualExamElapsedSeconds(activeVirtualExam.attempt.started_at,data.finished_at),publish_results:data.grade!==null&&data.grade!==undefined||finishedExam.publish_results===true};
    virtualPersistLastExamResult(finishedAttempt);localStorage.removeItem(VIRTUAL_EXAM_PENDING_PREFIX+activeVirtualExam.attempt.attempt_id);sessionStorage.removeItem(VIRTUAL_EXAM_SESSION_PREFIX+finishedExam.id);
    virtualUnbindSecurity();clearInterval(virtualTimer);clearInterval(virtualHeartbeat);clearTimeout(virtualSaveTimer);virtualTimer=null;virtualHeartbeat=null;virtualSaveTimer=null;virtualExamTick=null;virtualSaveQueued=false;
    virtualPdfObserver?.disconnect();virtualPdfObserver=null;virtualPdfRenderVersion++;virtualPdf=null;virtualPdfSignedUrl="";
    const pdfPages=document.querySelector("#virtual-pdf-pages");if(pdfPages)pdfPages.innerHTML="";const pdfDownload=document.querySelector("#virtual-pdf-download");if(pdfDownload)pdfDownload.disabled=true;
    const saveStatus=document.querySelector("#virtual-exam-save-status");if(saveStatus)saveStatus.textContent="";
    activeVirtualExam=null;virtualExamFinishBusy=true;virtualAnswerMap={};virtualMarkedQuestions.clear();virtualRenderStandaloneExamResult(finishedExam,finishedAttempt);return true;
  }catch(error){console.error("Cerrar examen:",error);const detail=error?.message||translateError(error);virtualSetStatus("#virtual-exam-save-status",`No se confirmó el cierre: ${detail} Puedes volver a intentarlo.`,"error");virtualExamFinishBusy=false;if(status==="submitted"){virtualEnableAnswers();if(virtualExamTick){virtualTimer=setInterval(virtualExamTick,1000);virtualHeartbeat=setInterval(virtualTouchAttempt,15000);}}else virtualEnableFinishButton();if(!silent)alert(`No se pudo finalizar el examen. ${detail} Vuelve a intentarlo; las respuestas guardadas se conservarán.`);return false;}
}

function virtualBindPdfToolbar(){
  document.querySelectorAll("[data-pdf-action]").forEach(button=>button.onclick=()=>{
    const action=button.dataset.pdfAction,current=Number(document.querySelector("#virtual-pdf-page").value)||1;
    if(action==="prev")virtualGoToPdfPage(current-1);
    if(action==="next")virtualGoToPdfPage(current+1);
    if(action==="zoom-in"){virtualPdfScale=Math.min(2.5,Math.round((virtualPdfScale+.15)*100)/100);void virtualRenderPdfPages(false,current);}
    if(action==="zoom-out"){virtualPdfScale=Math.max(.5,Math.round((virtualPdfScale-.15)*100)/100);void virtualRenderPdfPages(false,current);}
    if(action==="fit"){virtualPdfScale=1;void virtualRenderPdfPages(true,current);}
  });
  document.querySelector("#virtual-pdf-page").onchange=event=>virtualGoToPdfPage(Number(event.target.value));
  document.querySelector("#virtual-pdf-download").onclick=()=>{if(activeVirtualExam?.exam.allow_download_during)virtualDownloadExamPdf(activeVirtualExam.exam.id,"during");};
  virtualUpdatePdfZoomDisplay();
}

function virtualUpdatePdfZoomDisplay(){
  const display=document.querySelector("#virtual-pdf-zoom");if(!display)return;
  const currentPage=Number(document.querySelector("#virtual-pdf-page")?.value)||1;
  const page=document.querySelector(`.virtual-pdf-page[data-page="${currentPage}"]`);
  const renderedScale=Number(page?.dataset.scale);
  const percentage=Number.isFinite(renderedScale)&&renderedScale>0?renderedScale*100:virtualPdfScale*100;
  display.textContent=`${Math.round(percentage)}%`;
}

async function virtualRenderPdf(url){
  virtualSetStatus("#virtual-exam-save-status","Cargando examen…","loading");
  const pdfjs=await virtualLoadScript("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js","pdfjsLib");pdfjs.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  virtualPdf=await pdfjs.getDocument({url}).promise;document.querySelector("#virtual-pdf-page-count").textContent=String(virtualPdf.numPages);document.querySelector("#virtual-pdf-page").max=virtualPdf.numPages;
  await virtualRenderPdfPages(true);virtualSetStatus("#virtual-exam-save-status","Todas las respuestas guardadas","saved");
}

async function virtualRenderPdfPages(fit=false,preservePage=null){
  if(!virtualPdf)return;const renderVersion=++virtualPdfRenderVersion,host=document.querySelector("#virtual-pdf-pages"),scroll=document.querySelector("#virtual-pdf-scroll"),pageInput=document.querySelector("#virtual-pdf-page");
  const scrollTop=scroll.scrollTop,scrollLeft=scroll.scrollLeft,currentPage=preservePage===null?(Number(pageInput.value)||1):preservePage;
  host.innerHTML="";virtualPdfObserver?.disconnect();
  for(let pageNumber=1;pageNumber<=virtualPdf.numPages;pageNumber++){
    const page=await virtualPdf.getPage(pageNumber);if(renderVersion!==virtualPdfRenderVersion)return;const scale=fit?1:Math.min(2.5,Math.max(.5,virtualPdfScale));const viewport=page.getViewport({scale});
    const wrapper=document.createElement("article");wrapper.className="virtual-pdf-page";wrapper.dataset.page=pageNumber;wrapper.style.width=`${viewport.width.toFixed(2)}px`;wrapper.style.maxWidth="none";wrapper.style.marginInline=virtualPdfScale<1?"auto":"0";wrapper.style.aspectRatio=`${viewport.width}/${viewport.height}`;wrapper.innerHTML=`<span> Página ${pageNumber}</span>`;host.append(wrapper);
    wrapper.dataset.width=viewport.width;wrapper.dataset.height=viewport.height;wrapper.dataset.scale=scale;
  }
  if(renderVersion!==virtualPdfRenderVersion)return;
  virtualPdfScale=fit?1:virtualPdfScale;
  virtualPdfObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting&&!entry.target.dataset.rendered)virtualDrawPdfPage(entry.target);}),{root:scroll,rootMargin:"900px 0px"});
  host.querySelectorAll(".virtual-pdf-page").forEach(page=>virtualPdfObserver.observe(page));
  pageInput.value=Math.max(1,Math.min(virtualPdf.numPages,currentPage));scroll.scrollTop=scrollTop;scroll.scrollLeft=scrollLeft;virtualUpdatePdfZoomDisplay();
  scroll.onscroll=()=>{const pages=[...host.querySelectorAll(".virtual-pdf-page")];const visible=pages.find(p=>p.getBoundingClientRect().bottom>scroll.getBoundingClientRect().top);if(visible){document.querySelector("#virtual-pdf-page").value=visible.dataset.page;virtualUpdatePdfZoomDisplay();}};
}

async function virtualDrawPdfPage(wrapper){
  if(!virtualPdf)return;const page=await virtualPdf.getPage(Number(wrapper.dataset.page));const scale=Number(wrapper.dataset.scale);const viewport=page.getViewport({scale});const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);canvas.setAttribute("aria-label",`Página ${wrapper.dataset.page}`);wrapper.innerHTML="";wrapper.append(canvas);wrapper.style.aspectRatio="auto";wrapper.dataset.rendered="true";await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
}

function virtualGoToPdfPage(page){if(!virtualPdf)return;const bounded=Math.max(1,Math.min(virtualPdf.numPages,page));document.querySelector("#virtual-pdf-page").value=bounded;virtualUpdatePdfZoomDisplay();document.querySelector(`.virtual-pdf-page[data-page="${bounded}"]`)?.scrollIntoView({block:"start",behavior:"smooth"});}

function virtualBindSplitter(){
  const splitter=document.querySelector("#virtual-exam-splitter");const workspace=document.querySelector(".virtual-exam-workspace");if(!splitter||!workspace)return;
  const set=(ratio)=>{const clamped=Math.max(.42,Math.min(.78,ratio));if(matchMedia("(max-width: 900px)").matches)workspace.style.gridTemplateRows=`${clamped*100}% 8px 1fr`;else workspace.style.setProperty("--virtual-pdf-ratio",`${clamped*100}%`);};
  splitter.onpointerdown=event=>{splitter.setPointerCapture(event.pointerId);const move=e=>{const rect=workspace.getBoundingClientRect();set(matchMedia("(max-width: 900px)").matches?(e.clientY-rect.top)/rect.height:(e.clientX-rect.left)/rect.width);};splitter.onpointermove=move;splitter.onpointerup=()=>{splitter.onpointermove=null;splitter.onpointerup=null;};};
  splitter.onkeydown=event=>{if(event.key==="ArrowLeft"||event.key==="ArrowRight"){event.preventDefault();const current=parseFloat(getComputedStyle(workspace).getPropertyValue("--virtual-pdf-ratio"))/100||.7;set(current+(event.key==="ArrowRight"?.03:-.03));}};
}

async function virtualDownloadExamPdf(examId,phase){
  const exam=virtualStudentExams.find(item=>item.id===examId)||activeVirtualExam?.exam;if(!exam)return;
  if(phase==="during"&&!exam.allow_download_during||phase==="after"&&!exam.allow_download_after)return;
  if(phase==="before"&&!exam.allow_download_before)return;
  try{virtualFocusIgnoreUntil=Date.now()+4000;const path=activeVirtualExam?.exam.id===examId?activeVirtualExam.attempt.pdf_path:exam.pdf_path;const {data,error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).createSignedUrl(path,120,{download:`${exam.title}.pdf`});if(error)throw error;const response=await fetch(data.signedUrl);if(!response.ok)throw new Error("No se pudo descargar el documento.");const blob=await response.blob();const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=`${exam.title}.pdf`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);}catch(error){alert(translateError(error));}
}

window.addEventListener("online",()=>virtualFlushPending());
