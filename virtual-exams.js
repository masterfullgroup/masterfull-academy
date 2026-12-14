/* Secure, server-backed PDF examinations. Answer keys never leave Supabase. */
const VIRTUAL_EXAM_BUCKET = "virtual-exam-pdfs";
const VIRTUAL_EXAM_SESSION_PREFIX = "masterfull_virtual_exam_session_";
const VIRTUAL_EXAM_PENDING_PREFIX = "masterfull_virtual_exam_pending_";
const VIRTUAL_EXAM_OPTIONS = "ABCDEFGH";
let virtualTeacherExams = [];
let virtualStudentExams = [];
let virtualStudentAttempts = [];
let activeVirtualExam = null;
let virtualAnswerMap = {};
let virtualMarkedQuestions = new Set();
let virtualTimer = null;
let virtualHeartbeat = null;
let virtualSaveTimer = null;
let virtualServerOffset = 0;
let virtualSaveBusy = false;
let virtualSaveQueued = false;
let virtualFocusIgnoreUntil = 0;
let virtualPdf = null;
let virtualPdfScale = 1;
let virtualPdfObserver = null;
let virtualExamFinishBusy = false;
let virtualPdfSignedUrl = "";
let virtualExamEditingId = "";

function virtualSetStatus(target, message, state = "") {
  const node = typeof target === "string" ? document.querySelector(target) : target;
  if (!node) return;
  node.textContent = message;
  node.dataset.state = state;
}

function virtualExamCourseName(courseId) {
  return (publishedCourses.find(course => course.id === courseId) || getTeacherCourses().find(course => course.id === courseId))?.name || courseId;
}

function renderVirtualExamTeacherPage() {
  const root = document.querySelector("#virtual-exams-panel");
  if (!root || currentUser?.role !== "teacher") return;
  const students = studentProfiles.filter(profile => profile.role === "student");
  root.innerHTML = `<section class="virtual-teacher-page">
    <section class="virtual-exam-summary" aria-label="Resumen de exámenes"><article><span>Total de exámenes</span><strong data-exam-total>0</strong></article><article><span>Publicados</span><strong data-exam-published>0</strong></article><article><span>Borradores</span><strong data-exam-drafts>0</strong></article></section>
    <div class="virtual-independent-toolbar"><label><span class="sr-only">Buscar exámenes</span><input id="virtual-exam-search" type="search" placeholder="Buscar exámenes…"></label><label><span class="sr-only">Filtrar por estado</span><select id="virtual-exam-status-filter"><option value="all">Todos los estados</option><option value="published">Publicados</option><option value="draft">Borradores</option><option value="archived">Archivados</option></select></label></div>
    <div id="virtual-exam-directory" class="virtual-exam-directory" aria-live="polite"></div>
    <form id="virtual-exam-create-form" class="virtual-exam-create-form hidden">
      <div class="virtual-form-heading"><div><span class="eyebrow">CONFIGURACIÓN</span><h3>Crear examen</h3></div><button id="virtual-cancel-edit" class="btn secondary hidden" type="button">Cancelar edición</button></div>
      <div class="virtual-form-grid">
        <label>Nombre del examen<input name="title" required maxlength="180" placeholder="Evaluación de unidad"></label>
        <label class="virtual-wide">Descripción<textarea name="description" rows="2" maxlength="1200" placeholder="Indicaciones para el grupo"></textarea></label>
        <label>Preguntas<input name="question_count" type="number" required min="1" max="500" value="20"></label>
        <label>Alternativas<select name="option_count">${[2,3,4,5,6,7,8].map(count => `<option value="${count}" ${count === 5 ? "selected" : ""}>${count}</option>`).join("")}</select></label>
        <label>Duración (minutos)<input name="duration_minutes" type="number" required min="1" max="600" value="60"></label>
        <label>Intentos permitidos<input name="attempts_allowed" type="number" required min="1" max="20" value="1"></label>
        <label>Apertura<input name="opens_at" type="datetime-local"></label><label>Cierre<input name="closes_at" type="datetime-local"></label>
        <label>Puntaje correcto<input name="points_correct" type="number" step="0.001" value="1" required></label>
        <label>Puntaje incorrecto<input name="points_incorrect" type="number" step="0.001" value="0" required></label>
        <label>Puntaje en blanco<input name="points_blank" type="number" step="0.001" value="0" required></label>
        <label>Escala de nota<input name="grade_scale" type="number" min="0.001" step="0.001" value="20" required></label>
        <label>Decimales<select name="grade_decimals">${[0,1,2,3,4].map(n => `<option value="${n}" ${n===1?"selected":""}>${n}</option>`).join("")}</select></label>
      </div>
      <div class="virtual-upload-row"><label class="virtual-file-drop" for="virtual-exam-pdf"><strong>PDF del examen</strong><span>Arrastra un PDF o selecciónalo (máximo 50 MB).</span><input id="virtual-exam-pdf" name="pdf" type="file" accept="application/pdf,.pdf" required></label><p id="virtual-exam-upload-status" role="status" aria-live="polite"></p></div>
      <section class="virtual-key-editor"><header><div><h4>Clave de respuestas</h4><p>Escribe o importa respuestas. Revisa cada número antes de confirmar.</p></div><label class="virtual-key-import">Importar PDF o imagen<input id="virtual-key-file" type="file" accept="application/pdf,image/png,image/jpeg,image/webp"></label></header><textarea id="virtual-answer-key" rows="7" placeholder="1. A&#10;2. C&#10;3. D" required></textarea><p id="virtual-key-validation" role="status" aria-live="polite">Se requiere una respuesta válida para cada pregunta.</p></section>
      <fieldset class="virtual-assignees"><legend>Estudiantes participantes</legend><div class="virtual-assignee-tools"><label><input id="virtual-select-all-students" type="checkbox"> Seleccionar todos los estudiantes autorizados</label><input id="virtual-student-search" type="search" placeholder="Buscar estudiante…" aria-label="Buscar estudiante"></div><div id="virtual-assignee-list" class="virtual-assignee-list"></div></fieldset>
      <div class="virtual-settings-grid">
        <fieldset><legend>Resultados y descarga</legend><label><input name="publish_results" type="checkbox"> Publicar resultados al finalizar</label><label><input name="show_answer_key" type="checkbox"> Permitir revisar claves tras publicar resultados</label><label><input name="allow_download_before" type="checkbox"> Permitir descarga antes del examen</label><label><input name="allow_download_during" type="checkbox"> Permitir descarga durante el examen</label><label><input name="allow_download_after" type="checkbox" checked> Permitir descarga después de finalizar</label></fieldset>
        <fieldset><legend>Supervisión del navegador</legend><label><input name="require_fullscreen" type="checkbox"> Solicitar pantalla completa</label><label><input name="end_on_tab_change" type="checkbox" checked> Finalizar si se oculta la pestaña</label><label><input name="end_on_focus_loss" type="checkbox"> Finalizar si se pierde el foco</label><label><input name="end_on_fullscreen_exit" type="checkbox"> Finalizar al salir de pantalla completa</label><small>El navegador solo informa eventos observables; no puede detectar todas las aplicaciones externas.</small></fieldset>
      </div>
      <p id="virtual-exam-create-status" class="virtual-form-status" role="status" aria-live="polite"></p><button class="btn primary" type="submit">Guardar y publicar examen</button>
    </form>
    <section class="virtual-teacher-results"><header><div><span class="eyebrow">SEGUIMIENTO</span><h3>Intentos e incidencias</h3></div><button id="virtual-export-results" class="btn secondary" type="button">Exportar a Excel</button></header><div id="virtual-teacher-results-table"></div></section>
  </section>`;
  virtualLoadTeacherExams().catch(error => virtualSetStatus("#virtual-exam-create-status", error.message, "error"));
  virtualBindTeacherForm(root);
  virtualRenderAssignees();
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
  const table = root.querySelector("#virtual-teacher-results-table");
  if (!virtualTeacherExams.length) { root.querySelector("#virtual-exam-directory").innerHTML=`<div class="virtual-empty virtual-exam-empty"><strong>Aún no has creado exámenes</strong><p>Crea tu primer examen para asignarlo directamente a tus estudiantes.</p><button class="btn primary" type="button" data-create-first-exam>Crear primer examen</button></div>`;root.querySelector("[data-create-first-exam]")?.addEventListener("click",virtualOpenCreateExam);table.innerHTML="";root.querySelector("#virtual-exam-search")?.addEventListener("input",virtualFilterExamCards);root.querySelector("#virtual-exam-status-filter")?.addEventListener("change",virtualFilterExamCards);return; }
  const ids = virtualTeacherExams.map(exam => exam.id);
  const [attemptResponse, eventResponse, keyResponse] = await Promise.all([
    sb.from("teacher_virtual_exam_results").select("id, exam_id, student_id, attempt_number, status, started_at, finished_at, completion_reason, correct_count, incorrect_count, blank_count, points_earned, grade").in("exam_id", ids).order("started_at", { ascending:false }),
    sb.from("virtual_exam_security_events").select("id, exam_id, student_id, attempt_id, event_type, remaining_seconds, answered_count, created_at").in("exam_id", ids).order("created_at", { ascending:false }).limit(300),
    sb.from("virtual_exam_answer_keys").select("exam_id,answers").in("exam_id",ids)
  ]);
  if (attemptResponse.error) throw attemptResponse.error;
  if (eventResponse.error) throw eventResponse.error;
  if (keyResponse.error) throw keyResponse.error;
  const assignmentResponse=await sb.from("virtual_exam_assignments").select("exam_id").in("exam_id",ids);
  if(assignmentResponse.error)throw assignmentResponse.error;
  const attemptIds=(attemptResponse.data||[]).map(attempt=>attempt.id);
  const responseResponse=attemptIds.length?await sb.from("virtual_exam_responses").select("attempt_id,question_number,selected_option").in("attempt_id",attemptIds):{data:[],error:null};
  if(responseResponse.error)throw responseResponse.error;
  virtualAppendTeacherGrades(attemptResponse.data || []);
  renderCalendar("teacher");
  const names = new Map(studentProfiles.map(profile => [profile.id, profile.full_name || profile.email || "Alumno"]));
  const assignmentCounts=new Map();(assignmentResponse.data||[]).forEach(row=>assignmentCounts.set(row.exam_id,(assignmentCounts.get(row.exam_id)||0)+1));
  const directory=root.querySelector("#virtual-exam-directory");
  directory.innerHTML=`<div class="virtual-exams-list">${virtualTeacherExams.map(exam=>{const state=exam.archived?"archived":exam.published?"published":"draft";const label=state==="archived"?"Archivado":state==="published"?"Publicado":"Borrador";const pubDate=exam.published_at||exam.created_at;return `<article class="virtual-exam-teacher-card virtual-independent-card" data-exam-card data-state="${state}" data-search="${esc(exam.title.toLocaleLowerCase("es"))}"><div class="virtual-exam-card-main"><span class="virtual-status ${state}">${label}</span><h3>${esc(exam.title)}</h3><p>${exam.question_count} preguntas <span>·</span> ${exam.duration_minutes} min <span>·</span> ${assignmentCounts.get(exam.id)||0} estudiantes</p><small>${exam.published?`Publicado ${esc(new Date(pubDate).toLocaleDateString("es-PE"))}`:exam.opens_at?`Programado para ${esc(new Date(exam.opens_at).toLocaleString("es-PE"))}`:"Sin publicar"}</small></div><div class="virtual-independent-actions">${exam.published&&!exam.archived?`<button class="btn secondary" type="button" data-edit-independent-exam="${exam.id}">Editar</button><button class="btn secondary" type="button" data-view-results="${exam.id}">Resultados</button><button class="btn secondary" type="button" data-manage-students="${exam.id}">Estudiantes</button><button class="btn secondary" type="button" data-duplicate-exam="${exam.id}">Duplicar</button><button class="btn secondary" type="button" data-archive-exam="${exam.id}">Archivar</button>`:exam.archived?`<button class="btn secondary" type="button" data-archive-exam="${exam.id}" data-restore="true">Restaurar</button>`:`<button class="btn secondary" type="button" data-edit-independent-exam="${exam.id}">Editar</button><button class="btn secondary" type="button" data-duplicate-exam="${exam.id}">Duplicar</button><label class="virtual-key-import">Elegir PDF<input type="file" accept="application/pdf,.pdf" data-draft-pdf="${exam.id}"></label><button class="btn primary" type="button" data-publish-draft="${exam.id}">Publicar</button>`}<button class="btn danger" type="button" data-delete-exam="${exam.id}">Eliminar</button></div></article>`;}).join("")}</div>`;
  table.innerHTML = `<div class="virtual-results-wrap"><table class="virtual-results-table"><thead><tr><th>Alumno</th><th>Examen</th><th>Intento</th><th>Estado</th><th>Correctas</th><th>Incorrectas</th><th>Blanco</th><th>Nota</th><th>Motivo</th><th>Acción</th></tr></thead><tbody>${(attemptResponse.data || []).map(attempt => `<tr><td>${esc(names.get(attempt.student_id) || "Alumno")}</td><td>${esc(virtualTeacherExams.find(exam=>exam.id===attempt.exam_id)?.title || "")}</td><td>${attempt.attempt_number}</td><td>${esc(attempt.status)}</td><td>${attempt.correct_count ?? "—"}</td><td>${attempt.incorrect_count ?? "—"}</td><td>${attempt.blank_count ?? "—"}</td><td>${attempt.grade ?? "—"}</td><td>${esc(attempt.completion_reason || "—")}</td><td>${attempt.status==="active"?"—":`<button class="btn secondary" data-authorize-retry="${attempt.exam_id}" data-student="${attempt.student_id}" type="button">Autorizar intento</button>`}</td></tr>`).join("") || `<tr><td colspan="10">Aún no hay intentos registrados.</td></tr>`}</tbody></table></div><details class="virtual-incidents"><summary>Incidencias registradas (${(eventResponse.data || []).length})</summary><div class="virtual-results-wrap"><table class="virtual-results-table"><thead><tr><th>Alumno</th><th>Examen</th><th>Tipo</th><th>Tiempo restante</th><th>Respondidas</th><th>Fecha</th></tr></thead><tbody>${(eventResponse.data || []).map(event => `<tr><td>${esc(names.get(event.student_id) || "Alumno")}</td><td>${esc(virtualTeacherExams.find(exam=>exam.id===event.exam_id)?.title || "")}</td><td>${esc(event.event_type)}</td><td>${Math.floor(event.remaining_seconds/60)}:${String(event.remaining_seconds%60).padStart(2,"0")}</td><td>${event.answered_count}</td><td>${esc(new Date(event.created_at).toLocaleString("es-PE"))}</td></tr>`).join("") || `<tr><td colspan="6">Sin incidencias.</td></tr>`}</tbody></table></div></details>`;
  table.insertAdjacentHTML("afterbegin",`<div class="virtual-result-tools"><label>Buscar resultados<input id="virtual-result-search" type="search" placeholder="Alumno, examen o estado"></label><label>Ordenar<select id="virtual-result-sort"><option value="recent">Más recientes</option><option value="grade">Nota: mayor a menor</option></select></label></div>`);
  table.insertAdjacentHTML("beforeend",virtualQuestionStatistics(virtualTeacherExams,attemptResponse.data||[],responseResponse.data||[],keyResponse.data||[]));
  root.querySelector("#virtual-export-results")?.addEventListener("click", () => virtualExportTeacherResults(attemptResponse.data || []));
  root.querySelectorAll("[data-publish-draft]").forEach(button=>button.addEventListener("click",()=>virtualRetryPublish(button.dataset.publishDraft)));
  root.querySelectorAll("[data-archive-exam]").forEach(button=>button.addEventListener("click",()=>virtualArchiveExam(button.dataset.archiveExam,button.dataset.restore!=="true")));
  root.querySelectorAll("[data-authorize-retry]").forEach(button=>button.addEventListener("click",()=>virtualAuthorizeRetry(button.dataset.authorizeRetry,button.dataset.student)));
  root.querySelectorAll("[data-delete-exam]").forEach(button=>button.addEventListener("click",()=>virtualDeleteExam(button.dataset.deleteExam)));
  root.querySelectorAll("[data-duplicate-exam]").forEach(button=>button.addEventListener("click",()=>virtualDuplicateExam(button.dataset.duplicateExam)));
  root.querySelectorAll("[data-view-results]").forEach(button=>button.addEventListener("click",()=>{const exam=virtualTeacherExams.find(item=>item.id===button.dataset.viewResults),search=document.querySelector("#virtual-result-search");if(search&&exam){search.value=exam.title;virtualFilterTeacherResultRows();}document.querySelector("#virtual-teacher-results-table")?.scrollIntoView({behavior:"smooth",block:"start"});}));
  root.querySelectorAll("[data-manage-students]").forEach(button=>button.addEventListener("click",()=>virtualOpenStudentManager(button.dataset.manageStudents)));
  root.querySelectorAll("[data-edit-independent-exam]").forEach(button=>button.addEventListener("click",()=>virtualEditExam(button.dataset.editIndependentExam)));
  root.querySelector("#virtual-exam-search")?.addEventListener("input",virtualFilterExamCards);
  root.querySelector("#virtual-exam-status-filter")?.addEventListener("change",virtualFilterExamCards);
  root.querySelector("#virtual-result-search")?.addEventListener("input",virtualFilterTeacherResultRows);
  root.querySelector("#virtual-result-sort")?.addEventListener("change",virtualFilterTeacherResultRows);
}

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

function virtualBindTeacherForm(root) {
  const form = root.querySelector("#virtual-exam-create-form");
  form?.addEventListener("submit", virtualCreateExam);
  root.querySelector("#virtual-select-all-students")?.addEventListener("change",event=>root.querySelectorAll('#virtual-assignee-list input[name="assigned_student_ids"]').forEach(input=>input.checked=event.target.checked));
  root.querySelector("#virtual-student-search")?.addEventListener("input",event=>{const query=event.target.value.toLocaleLowerCase("es");root.querySelectorAll("#virtual-assignee-list label").forEach(label=>label.hidden=!label.textContent.toLocaleLowerCase("es").includes(query));});
  root.querySelector("#virtual-cancel-edit")?.addEventListener("click",()=>virtualResetExamForm());
  const keyInput = root.querySelector("#virtual-answer-key");
  const questionCount = form?.elements.question_count;
  const optionCount = form?.elements.option_count;
  const validate = () => {
    const parsed = virtualParseKey(keyInput?.value || "", Number(questionCount?.value), Number(optionCount?.value));
    virtualSetStatus("#virtual-key-validation", parsed.error || `Clave completa: ${parsed.answers.length} respuestas detectadas. Confirma su exactitud antes de publicar.`, parsed.error ? "error" : "success");
  };
  keyInput?.addEventListener("input", validate);
  questionCount?.addEventListener("change", validate);
  optionCount?.addEventListener("change", validate);
  root.querySelector("#virtual-key-file")?.addEventListener("change", event => virtualImportAnswerKey(event.target.files?.[0], keyInput, Number(questionCount.value), Number(optionCount.value)));
  const fileDrop = root.querySelector(".virtual-file-drop");
  ["dragenter","dragover"].forEach(type => fileDrop?.addEventListener(type, event => { event.preventDefault(); fileDrop.classList.add("dragging"); }));
  ["dragleave","drop"].forEach(type => fileDrop?.addEventListener(type, event => { event.preventDefault(); fileDrop.classList.remove("dragging"); if (type === "drop" && event.dataTransfer?.files?.length) { form.elements.pdf.files = event.dataTransfer.files; virtualSetStatus("#virtual-exam-upload-status", event.dataTransfer.files[0].name); } }));
}

function virtualOpenCreateExam(){const form=document.querySelector("#virtual-exam-create-form");if(!form)return;virtualResetExamForm();form.classList.remove("hidden");form.querySelector('[name="title"]')?.focus({preventScroll:true});}

function virtualRenderAssignees(selectedIds = []) {
  const host = document.querySelector("#virtual-assignee-list");
  if (!host) return;
  const selected = new Set(selectedIds);
  const students = studentProfiles.filter(profile => profile.role === "student");
  host.innerHTML = students.length ? students.map(profile => `<label><input type="checkbox" name="assigned_student_ids" value="${esc(profile.id)}" ${selected.has(profile.id)?"checked":""}><span>${esc(profile.full_name || profile.email || "Alumno")}</span><small>${esc(profile.email || "")}</small></label>`).join("") : `<p>No hay estudiantes disponibles para asignar.</p>`;
}

function virtualFilterExamCards(){const host=document.querySelector("#virtual-exam-directory");if(!host)return;const query=(document.querySelector("#virtual-exam-search")?.value||"").toLocaleLowerCase("es"),state=document.querySelector("#virtual-exam-status-filter")?.value||"all";host.querySelectorAll("[data-exam-card]").forEach(card=>card.hidden=(state!=="all"&&card.dataset.state!==state)||!card.dataset.search.includes(query));}

async function virtualEditExam(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  if(exam.published&&virtualTeacherExams.some(item=>item.id===examId)){
    const {data:attempts,error:attemptError}=await sb.from("teacher_virtual_exam_results").select("id").eq("exam_id",examId).limit(1);if(attemptError){alert(translateError(attemptError));return;}if(attempts?.length){alert("Este examen ya tiene intentos y sus respuestas no se pueden reemplazar. Administra los participantes con una copia nueva.");return;}
  }
  try{
    const [{data:key,error:keyError},{data:assigned,error:assignedError}]=await Promise.all([sb.from("virtual_exam_answer_keys").select("answers").eq("exam_id",examId).single(),sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId)]);if(keyError)throw keyError;if(assignedError)throw assignedError;
  const root=document.querySelector("#virtual-exams-panel"),form=root.querySelector("#virtual-exam-create-form");virtualExamEditingId=examId;form.classList.remove("hidden");
    const {data:detail,error:detailError}=await sb.from("virtual_exams").select("*").eq("id",examId).single();if(detailError)throw detailError;
    for(const name of ["title","description","question_count","option_count","duration_minutes","attempts_allowed","points_correct","points_incorrect","points_blank","grade_scale","grade_decimals"])form.elements[name].value=detail[name]??"";
    for(const name of ["opens_at","closes_at"])form.elements[name].value=detail[name]?new Date(new Date(detail[name]).getTime()-new Date(detail[name]).getTimezoneOffset()*60000).toISOString().slice(0,16):"";
    for(const name of ["publish_results","show_answer_key","allow_download_before","allow_download_during","allow_download_after","require_fullscreen","end_on_tab_change","end_on_focus_loss","end_on_fullscreen_exit"])form.elements[name].checked=Boolean(detail[name]);
    form.elements.pdf.required=false;form.querySelector(".virtual-file-drop strong").textContent="PDF actual (opcional para actualizar)";form.querySelector(".virtual-form-heading h3").textContent="Editar examen";root.querySelector("#virtual-cancel-edit").classList.remove("hidden");
    document.querySelector("#virtual-answer-key").value=(key.answers||[]).map((answer,index)=>`${index+1}. ${String.fromCharCode(65+answer)}`).join("\n");virtualRenderAssignees((assigned||[]).map(row=>row.student_id));form.scrollIntoView({behavior:"smooth",block:"start"});
  }catch(error){alert(`No se pudo abrir el examen: ${translateError(error)}`);}
}

function virtualResetExamForm(){const root=document.querySelector("#virtual-exams-panel"),form=root?.querySelector("#virtual-exam-create-form");if(!form)return;virtualExamEditingId="";form.reset();form.elements.question_count.value=20;form.elements.duration_minutes.value=60;form.elements.attempts_allowed.value=1;form.elements.points_correct.value=1;form.elements.grade_scale.value=20;form.elements.allow_download_after.checked=true;form.elements.end_on_tab_change.checked=true;form.elements.pdf.required=true;form.querySelector(".virtual-file-drop strong").textContent="PDF del examen";form.querySelector(".virtual-form-heading h3").textContent="Crear examen";root.querySelector("#virtual-cancel-edit").classList.add("hidden");document.querySelector("#virtual-answer-key").value="";virtualRenderAssignees();}

async function virtualDuplicateExam(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  try{const [{data:key,error:keyError},{data:assigned,error:assignedError},{data:blob,error:pdfError},{data:detail,error:detailError}]=await Promise.all([sb.from("virtual_exam_answer_keys").select("answers").eq("exam_id",examId).single(),sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId),sb.storage.from(VIRTUAL_EXAM_BUCKET).download(exam.pdf_path),sb.from("virtual_exams").select("*").eq("id",examId).single()]);if(keyError)throw keyError;if(assignedError)throw assignedError;if(pdfError)throw pdfError;if(detailError)throw detailError;
    const file=new File([blob],`${exam.title}.pdf`,{type:"application/pdf"}),root=document.querySelector("#virtual-exams-panel"),form=root.querySelector("#virtual-exam-create-form");virtualResetExamForm();form.elements.title.value=`${exam.title} (copia)`;form.elements.description.value=exam.description||"";form.elements.question_count.value=exam.question_count;form.elements.option_count.value=exam.option_count;form.elements.duration_minutes.value=exam.duration_minutes;form.elements.attempts_allowed.value=exam.attempts_allowed;for(const name of ["points_correct","points_incorrect","points_blank","grade_scale","grade_decimals"])form.elements[name].value=detail[name];for(const name of ["publish_results","show_answer_key","allow_download_before","allow_download_during","allow_download_after","require_fullscreen","end_on_tab_change","end_on_focus_loss","end_on_fullscreen_exit"])form.elements[name].checked=Boolean(detail[name]);form.elements.pdf.files=(()=>{const transfer=new DataTransfer();transfer.items.add(file);return transfer.files;})();document.querySelector("#virtual-answer-key").value=(key.answers||[]).map((answer,index)=>`${index+1}. ${String.fromCharCode(65+answer)}`).join("\n");virtualRenderAssignees((assigned||[]).map(row=>row.student_id));form.scrollIntoView({behavior:"smooth",block:"start"});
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

async function virtualCreateExam(event) {
  event.preventDefault();
  const form=event.currentTarget; const data=new FormData(form); const status=form.querySelector("#virtual-exam-create-status");
  const qCount=Number(data.get("question_count")); const oCount=Number(data.get("option_count")); const key=virtualParseKey(document.querySelector("#virtual-answer-key").value,qCount,oCount);
  const pdf=data.get("pdf"); const studentIds=[...form.querySelectorAll('[name="assigned_student_ids"]:checked')].map(input=>input.value);
  if(key.error){virtualSetStatus(status,key.error,"error");return;}
  if(!virtualExamEditingId&&(!(pdf instanceof File)||pdf.size===0||pdf.type!=="application/pdf"||pdf.size>50*1024*1024)){virtualSetStatus(status,"Carga un PDF válido de hasta 50 MB.","error");return;}
  if(pdf instanceof File&&pdf.size>0&&(pdf.type!=="application/pdf"||pdf.size>50*1024*1024)){virtualSetStatus(status,"Carga un PDF válido de hasta 50 MB.","error");return;}
  if(!studentIds.length){virtualSetStatus(status,"Asigna el examen al menos a un alumno.","error");return;}
  const opens=data.get("opens_at")?new Date(data.get("opens_at")).toISOString():null;
  const closes=data.get("closes_at")?new Date(data.get("closes_at")).toISOString():null;
  if(opens&&closes&&new Date(closes)<=new Date(opens)){virtualSetStatus(status,"La fecha de cierre debe ser posterior a la apertura.","error");return;}
  const editingExam=virtualTeacherExams.find(exam=>exam.id===virtualExamEditingId);
  const pdfPath=editingExam?.pdf_path||`${currentUser.id}/${crypto.randomUUID()}.pdf`;
  const val=name=>form.elements[name].value;
  const checked=name=>form.elements[name].checked;
  const settings={title:val("title").trim(),description:val("description").trim(),question_count:qCount,option_count:oCount,duration_minutes:Number(val("duration_minutes")),opens_at:opens,closes_at:closes,attempts_allowed:Number(val("attempts_allowed")),points_correct:Number(val("points_correct")),points_incorrect:Number(val("points_incorrect")),points_blank:Number(val("points_blank")),grade_scale:Number(val("grade_scale")),grade_decimals:Number(val("grade_decimals")),publish_results:checked("publish_results"),show_answer_key:checked("show_answer_key"),allow_download_before:checked("allow_download_before"),allow_download_during:checked("allow_download_during"),allow_download_after:checked("allow_download_after"),require_fullscreen:checked("require_fullscreen"),end_on_tab_change:checked("end_on_tab_change"),end_on_focus_loss:checked("end_on_focus_loss"),end_on_fullscreen_exit:checked("end_on_fullscreen_exit")};
  const submit=form.querySelector('[type="submit"]'); submit.disabled=true;
  try{
    virtualSetStatus(status,"Guardando la evaluación…","loading");
    let examId=virtualExamEditingId;
    if(examId){const {error}=await sb.rpc("update_independent_virtual_exam",{target_exam_id:examId,exam_changes:settings,assigned_students:studentIds,answer_key:key.answers});if(error)throw error;}
    else{const {data,error}=await sb.rpc("create_independent_virtual_exam",{p_title:settings.title,p_description:settings.description,p_pdf_path:pdfPath,p_question_count:qCount,p_option_count:oCount,p_duration_minutes:settings.duration_minutes,p_opens_at:opens,p_closes_at:closes,p_attempts_allowed:settings.attempts_allowed,p_points_correct:settings.points_correct,p_points_incorrect:settings.points_incorrect,p_points_blank:settings.points_blank,p_grade_scale:settings.grade_scale,p_grade_decimals:settings.grade_decimals,p_publish_results:settings.publish_results,p_show_answer_key:settings.show_answer_key,p_allow_download_before:settings.allow_download_before,p_allow_download_during:settings.allow_download_during,p_allow_download_after:settings.allow_download_after,p_require_fullscreen:settings.require_fullscreen,p_end_on_tab_change:settings.end_on_tab_change,p_end_on_focus_loss:settings.end_on_focus_loss,p_end_on_fullscreen_exit:settings.end_on_fullscreen_exit,p_assigned_student_ids:studentIds,p_answer_key:key.answers});if(error)throw error;examId=data;}
    if(pdf instanceof File&&pdf.size){virtualSetStatus("#virtual-exam-upload-status","Subiendo el PDF…","loading");const {error:uploadError}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).upload(pdfPath,pdf,{contentType:"application/pdf",upsert:Boolean(virtualExamEditingId)});if(uploadError)throw uploadError;}
    virtualSetStatus(status,"Verificando el archivo y publicando…","loading");
    const {error:publishError}=await sb.rpc("publish_virtual_exam",{target_exam_id:examId}); if(publishError)throw publishError;
    virtualSetStatus(status,"Examen publicado y asignado.","success");
    virtualResetExamForm();form.classList.add("hidden");
    virtualSetStatus("#virtual-exam-upload-status","","");
    await virtualLoadTeacherExams();
  }catch(error){console.error("Crear examen virtual:",error);virtualSetStatus(status,`No se pudo publicar. ${translateError(error)}`,"error");}
  finally{submit.disabled=false;}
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
  root.innerHTML=`<header class="virtual-page-heading"><div><span class="eyebrow">MIS EVALUACIONES</span><h2>Exámenes</h2><p>Exámenes que tus profesores te asignaron.</p></div></header><p class="virtual-loading">Cargando exámenes asignados…</p>`;
  try{
    const [{data:exams,error:examError},{data:attempts,error:attemptError}]=await Promise.all([
      sb.from("student_virtual_exam_catalog").select("id,title,description,question_count,option_count,duration_minutes,opens_at,closes_at,attempts_allowed,allowed_attempts,grade_scale,publish_results,allow_download_before,allow_download_during,allow_download_after,require_fullscreen,end_on_tab_change,end_on_focus_loss,end_on_fullscreen_exit,pdf_path,published").order("opens_at",{ascending:true,nullsFirst:true}),
      sb.from("student_virtual_exam_history").select("id,exam_id,attempt_number,status,started_at,expires_at,finished_at,completion_reason,correct_count,incorrect_count,blank_count,grade,publish_results").order("started_at",{ascending:false})
    ]);
    if(examError)throw examError;if(attemptError)throw attemptError;
    virtualStudentExams=exams||[];virtualStudentAttempts=attempts||[];
    virtualAppendStudentGrades(virtualStudentAttempts);
    renderCalendar("student");
    const now=Date.now();
    const grouped={available:[],scheduled:[],progress:[],finished:[]};
    virtualStudentExams.forEach(exam=>{
      const mine=virtualStudentAttempts.filter(a=>a.exam_id===exam.id);const active=mine.find(a=>a.status==="active");const done=mine.filter(a=>a.status!=="active");
      if(active)grouped.progress.push({exam,attempt:active});
      else if(done.length>=Number(exam.allowed_attempts||exam.attempts_allowed))grouped.finished.push({exam,attempt:done[0]});
      else if(exam.opens_at&&new Date(exam.opens_at).getTime()>now)grouped.scheduled.push({exam});
      else if(exam.closes_at&&new Date(exam.closes_at).getTime()<=now)grouped.finished.push({exam,attempt:done[0]||null});
      else grouped.available.push({exam});
    });
    root.innerHTML=`<header class="virtual-page-heading"><div><span class="eyebrow">MIS EVALUACIONES</span><h2>Exámenes</h2><p>Exámenes que tus profesores te asignaron.</p></div><button class="btn secondary" id="virtual-refresh-student" type="button">Actualizar</button></header><div class="virtual-exam-groups">${virtualStudentGroup("Disponibles",grouped.available,"available")}${virtualStudentGroup("Programadas",grouped.scheduled,"scheduled")}${virtualStudentGroup("En progreso",grouped.progress,"progress")}${virtualStudentGroup("Finalizadas",grouped.finished,"finished")}</div>`;
    root.querySelector("#virtual-refresh-student")?.addEventListener("click",()=>renderVirtualExamStudentPage());
    root.querySelectorAll("[data-virtual-start]").forEach(button=>button.addEventListener("click",()=>virtualStartStudentExam(button.dataset.virtualStart)));
    root.querySelectorAll("[data-virtual-pdf]").forEach(button=>button.addEventListener("click",()=>virtualDownloadExamPdf(button.dataset.virtualPdf,button.dataset.phase)));
  }catch(error){console.error("Exámenes asignados:",error);root.innerHTML=`<div class="virtual-empty virtual-error"><strong>No se pudieron cargar tus exámenes</strong><p>${esc(translateError(error))}</p><button class="btn secondary" type="button" onclick="renderVirtualExamStudentPage()">Reintentar</button></div>`;}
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
  const cell=button.closest("td");const existing=cell.querySelector(".virtual-review-list");if(existing){existing.remove();button.textContent="Ver respuestas";return;}
  try{const {data,error}=await sb.rpc("get_virtual_exam_review",{target_attempt_id:attemptId});if(error)throw error;const list=document.createElement("div");list.className="virtual-review-list";list.innerHTML=Object.entries(data||{}).map(([number,item])=>`<p>${String(number).padStart(2,"0")}: ${item.selected===null?"En blanco":VIRTUAL_EXAM_OPTIONS[item.selected]} · Clave ${VIRTUAL_EXAM_OPTIONS[item.correct]}</p>`).join("");cell.append(list);button.textContent="Ocultar";}catch(error){alert(translateError(error));}
}

function virtualAppendTeacherGrades(attempts){
  const host=document.querySelector("#teacher-grades-body");if(!host)return;host.querySelector(".virtual-grade-group")?.remove();
  const released=(attempts||[]).filter(attempt=>attempt.status!=="active");if(!released.length)return;
  const grouped=new Map();released.forEach(attempt=>{const list=grouped.get(attempt.student_id)||[];list.push(attempt);grouped.set(attempt.student_id,list);});
  const group=document.createElement("details");group.className="student-result-group virtual-grade-group";
  group.innerHTML=`<summary><span class="student-result-avatar" aria-hidden="true">E</span><span class="student-result-name"><strong>Exámenes PDF</strong><small>${released.length} ${released.length===1?"intento":"intentos"}</small></span><span class="student-best-score"><small>Promedio</small><strong>${released.filter(a=>a.grade!==null).length?(released.reduce((sum,a)=>sum+(Number(a.grade)||0),0)/released.filter(a=>a.grade!==null).length).toFixed(1):"—"}</strong></span><span class="student-result-toggle" aria-hidden="true"></span></summary><div class="student-grade-list">${[...grouped].flatMap(([studentId,rows])=>rows.map(attempt=>`<article class="student-grade-row"><div class="grade-exam"><small>${esc(studentProfiles.find(p=>p.id===studentId)?.full_name||"Alumno")}</small><strong>${esc(virtualTeacherExams.find(exam=>exam.id===attempt.exam_id)?.title||"Examen virtual")}</strong><span>Examen independiente · Intento ${attempt.attempt_number}</span></div><div><small>Nota</small><strong class="grade">${attempt.grade??"No publicada"}</strong><span>${attempt.correct_count??"—"} correctas · ${attempt.incorrect_count??"—"} incorrectas · ${attempt.blank_count??"—"} en blanco</span></div><div><small>Estado</small><strong>${esc(attempt.completion_reason||attempt.status)}</strong></div></article>`)).join("")}</div>`;
  host.append(group);
}

function virtualStudentGroup(title,items,key){
  return `<section class="virtual-exam-group"><header><h3>${title}</h3><span>${items.length}</span></header>${items.length?items.map(({exam,attempt})=>{
    const open=exam.opens_at?new Date(exam.opens_at).toLocaleString("es-PE"):"Disponible ahora";const state=key==="progress"?"En progreso":key==="scheduled"?"Programado":key==="finished"?"Finalizado":"Disponible";
    const result=attempt?.publish_results&&attempt.grade!==null?`<div class="virtual-student-result"><b>Nota: ${attempt.grade} / ${exam.grade_scale}</b><small>${attempt.correct_count??0} correctas · ${attempt.incorrect_count??0} incorrectas · ${attempt.blank_count??0} en blanco</small><small>Motivo de cierre: ${esc(attempt.completion_reason||"Enviado")}</small></div>`:key==="finished"&&attempt?`<p class="virtual-result-pending">Resultados aún no publicados.</p>`:"";
    const start=key==="available"?`<button class="btn primary" data-virtual-start="${exam.id}" type="button">Iniciar examen</button>`:key==="progress"?`<button class="btn primary" data-virtual-start="${exam.id}" type="button">Continuar</button>`:"";
    const mayDownload=key==="available"||key==="scheduled"?exam.allow_download_before:key==="progress"?exam.allow_download_during:key==="finished"?exam.allow_download_after:false;
    const phase=key==="available"||key==="scheduled"?"before":key==="progress"?"during":"after";
    const pdf=mayDownload?`<button class="btn secondary" data-virtual-pdf="${exam.id}" data-phase="${phase}" type="button">Descargar PDF</button>`:"";
    return `<article class="virtual-exam-student-card"><div class="virtual-exam-student-copy"><span class="virtual-status ${key}">${state}</span><h4>${esc(exam.title)}</h4><p>${exam.question_count} preguntas · ${exam.duration_minutes} minutos</p><small>${key==="scheduled"?`Disponible ${esc(open)}`:exam.closes_at?`Cierre ${esc(new Date(exam.closes_at).toLocaleString("es-PE"))}`:open}</small>${result}</div><div class="virtual-exam-student-actions">${start}${pdf}</div></article>`;
  }).join(""):`<p class="virtual-group-empty">No hay exámenes en este estado.</p>`}</section>`;
}

async function virtualStartStudentExam(examId){
  const exam=virtualStudentExams.find(item=>item.id===examId);if(!exam)return;
  const sessionStorageKey=VIRTUAL_EXAM_SESSION_PREFIX+examId;
  let state;try{state=JSON.parse(sessionStorage.getItem(sessionStorageKey)||"null");}catch{}
  const sessionToken=state?.sessionToken||crypto.randomUUID();
  if(!confirm(`Antes de iniciar: mantén abierta esta página y no cambies de pestaña. El navegador puede registrar cambios de visibilidad o foco, pero no detecta todas las aplicaciones externas. ¿Aceptas las normas y deseas iniciar “${exam.title}”?`)){return;}
  if(!state&&exam.require_fullscreen){try{await document.documentElement.requestFullscreen();}catch{alert("Este examen requiere pantalla completa. Permite el modo de pantalla completa para continuar.");return;}}
  try{
    const {data,error}=await sb.rpc("start_virtual_exam",{target_exam_id:examId,target_session_token:sessionToken});if(error)throw error;
    if(data?.error==="concurrent_session")throw new Error("Este examen ya está abierto en otra sesión.");
    if(data.status!=="active")throw new Error("El intento ya finalizó.");
    state={sessionToken,attemptId:data.attempt_id};sessionStorage.setItem(sessionStorageKey,JSON.stringify(state));
    virtualServerOffset=Date.parse(data.server_now)-Date.now();
    await virtualOpenStudentExam(exam,data,state);
  }catch(error){alert(translateError(error));await renderVirtualExamStudentPage();}
}

async function virtualOpenStudentExam(exam,attempt,state){
  activeVirtualExam={exam:{...exam,pdf_path:attempt.pdf_path,allow_download_during:attempt.allow_download_during,require_fullscreen:attempt.require_fullscreen,end_on_tab_change:attempt.end_on_tab_change,end_on_focus_loss:attempt.end_on_focus_loss,end_on_fullscreen_exit:attempt.end_on_fullscreen_exit},attempt,state};virtualExamFinishBusy=false;virtualAnswerMap={};virtualMarkedQuestions=new Set();
  const {data:responses,error}=await sb.from("virtual_exam_responses").select("question_number,selected_option,marked_for_review").eq("attempt_id",attempt.attempt_id);
  if(error)throw error;
  (responses||[]).forEach(row=>{if(row.selected_option!==null)virtualAnswerMap[row.question_number]=row.selected_option;if(row.marked_for_review)virtualMarkedQuestions.add(row.question_number);});
  document.body.classList.add("exam-in-progress");show("virtual-exam-view");
  document.querySelector("#virtual-exam-title").textContent=exam.title;
  virtualRenderAnswerSheet();virtualUpdateAnswerProgress();
  document.querySelector("#virtual-exam-submit").onclick=()=>{if(confirm("¿Finalizar y enviar tus respuestas? Esta acción es definitiva."))virtualFinishStudentExam("submitted","Entregado por el alumno");};
  document.querySelector("#virtual-exam-pending").onclick=()=>document.querySelector(".virtual-answer-row[data-pending='true']")?.scrollIntoView({block:"center",behavior:"smooth"});
  document.querySelector("#virtual-exam-answer-list").onclick=virtualAnswerClick;
  virtualBindSplitter();virtualBindPdfToolbar();
  const {data:signed,error:signedError}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).createSignedUrl(attempt.pdf_path,300);
  if(signedError)throw signedError;virtualPdfSignedUrl=signed.signedUrl;
  document.querySelector("#virtual-pdf-download").disabled=!attempt.allow_download_during;
  await virtualRenderPdf(virtualPdfSignedUrl);
  const remaining=()=>Math.max(0,Math.ceil((Date.parse(attempt.expires_at)-(Date.now()+virtualServerOffset))/1000));
  const tick=async()=>{const seconds=remaining();const minutes=Math.floor(seconds/60);document.querySelector("#virtual-exam-clock").textContent=`${String(Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;document.querySelector("#virtual-exam-clock").classList.toggle("danger",seconds<=60);if(seconds===0)await virtualFinishStudentExam("timed_out","Tiempo agotado");};
  clearInterval(virtualTimer);virtualTimer=setInterval(tick,1000);tick();
  clearInterval(virtualHeartbeat);virtualHeartbeat=setInterval(virtualTouchAttempt,15000);
  virtualBindSecurity(attempt);
  const existingPending=JSON.parse(localStorage.getItem(VIRTUAL_EXAM_PENDING_PREFIX+attempt.attempt_id)||"[]");
  if(existingPending.length)virtualFlushPending();
}

function virtualRenderAnswerSheet(){
  const host=document.querySelector("#virtual-exam-answer-list");const {exam}=activeVirtualExam;const letters=VIRTUAL_EXAM_OPTIONS.slice(0,exam.option_count).split("");
  host.innerHTML=Array.from({length:exam.question_count},(_,index)=>{const q=index+1;const value=virtualAnswerMap[q];return `<div class="virtual-answer-row ${value!==undefined?"answered":""} ${virtualMarkedQuestions.has(q)?"marked":""}" data-question="${q}" data-pending="${value===undefined}"><span class="virtual-answer-number">${String(q).padStart(2,"0")}</span><div class="virtual-answer-options" role="group" aria-label="Pregunta ${q}">${letters.map((letter,option)=>`<button type="button" class="virtual-option ${value===option?"selected":""}" data-question="${q}" data-option="${option}" aria-pressed="${value===option}" aria-label="Pregunta ${q}, alternativa ${letter}">${letter}</button>`).join("")}</div><button type="button" class="virtual-review-toggle ${virtualMarkedQuestions.has(q)?"active":""}" data-review-question="${q}" aria-pressed="${virtualMarkedQuestions.has(q)}" aria-label="${virtualMarkedQuestions.has(q)?"Quitar marca":"Marcar"} pregunta ${q}">⚑</button></div>`;}).join("");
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
  document.onvisibilitychange=()=>{if(document.visibilityState==="hidden"&&activeVirtualExam?.exam.end_on_tab_change)virtualViolation("tab_change","Cambio de pestaña detectado.");};
  window.onblur=()=>{if(activeVirtualExam?.exam.end_on_focus_loss&&Date.now()>virtualFocusIgnoreUntil)setTimeout(()=>{if(activeVirtualExam&&document.visibilityState==="visible"&&!document.hasFocus()&&Date.now()>virtualFocusIgnoreUntil)virtualViolation("focus_loss","Pérdida de foco detectada.");},800);};
  document.onfullscreenchange=()=>{if(activeVirtualExam?.exam.end_on_fullscreen_exit&&document.fullscreenElement===null)virtualViolation("fullscreen_exit","Se salió del modo de pantalla completa.");};
  window.onpagehide=()=>{if(activeVirtualExam)virtualViolation("page_exit","Se abandonó la página del examen.",true);};
  window.ononline=()=>virtualFlushPending();
}

function virtualViolation(reason,message,quiet=false){if(!activeVirtualExam||virtualExamFinishBusy)return;virtualExamFinishBusy=true;virtualDisableAnswers();virtualFinishStudentExam("terminated",reason,quiet).then(()=>{if(!quiet)alert(`${message} El servidor cerró y calificó el intento con las respuestas guardadas.`);});}

function virtualDisableAnswers(){document.querySelectorAll("#virtual-exam-answer-list button").forEach(button=>button.disabled=true);document.querySelector("#virtual-exam-submit").disabled=true;}

async function virtualFinishStudentExam(status,reason,silent=false){
  if(!activeVirtualExam||virtualExamFinishBusy&&status!=="terminated")return;virtualExamFinishBusy=true;virtualDisableAnswers();clearInterval(virtualTimer);clearInterval(virtualHeartbeat);clearTimeout(virtualSaveTimer);
  await virtualFlushPending();
  try{
    const {data,error}=await sb.rpc("finish_virtual_exam",{target_attempt_id:activeVirtualExam.attempt.attempt_id,target_status:status,target_reason:reason});if(error)throw error;
    localStorage.removeItem(VIRTUAL_EXAM_PENDING_PREFIX+activeVirtualExam.attempt.attempt_id);sessionStorage.removeItem(VIRTUAL_EXAM_SESSION_PREFIX+activeVirtualExam.exam.id);
    let reviewMarkup="";
    if(data.grade!==null&&data.grade!==undefined&&activeVirtualExam.exam.show_answer_key){
      try{const {data:review,error:reviewError}=await sb.rpc("get_virtual_exam_review",{target_attempt_id:activeVirtualExam.attempt.attempt_id});if(reviewError)throw reviewError;reviewMarkup=`<section class="virtual-answer-review"><h3>Revisión de respuestas</h3>${Object.entries(review||{}).map(([number,item])=>`<div><span>${String(number).padStart(2,"0")}</span><span>Tu respuesta: ${item.selected===null?"En blanco":VIRTUAL_EXAM_OPTIONS[item.selected]}</span><strong>Clave: ${VIRTUAL_EXAM_OPTIONS[item.correct]}</strong></div>`).join("")}</section>`;}catch(reviewError){console.warn("La revisión no está disponible:",reviewError);}
    }
    document.querySelector("#virtual-exam-answer-list").innerHTML=`<div class="virtual-result-card"><span class="eyebrow">INTENTO FINALIZADO</span><h2>${status==="submitted"?"Examen enviado":status==="timed_out"?"Tiempo agotado":"Examen cerrado"}</h2><p>${esc(data.completion_reason||reason||"")}</p>${data.grade!==null&&data.grade!==undefined?`<strong>Nota ${data.grade}</strong>`:`<p>El profesor aún no ha publicado los resultados.</p>`}<p>${data.correct!==null&&data.correct!==undefined?`${data.correct} correctas · ${data.incorrect} incorrectas · ${data.blank} en blanco`:""}</p>${reviewMarkup}<button class="btn primary" id="virtual-back-exams" type="button">Volver a exámenes</button></div>`;
    document.querySelector("#virtual-back-exams").onclick=()=>{document.body.classList.remove("exam-in-progress");show("student-view");document.querySelectorAll("#student-view .tab-content").forEach(tab=>tab.classList.toggle("active",tab.id==="student-exams"));renderVirtualExamStudentPage();};
    document.querySelector("#virtual-pdf-pages").innerHTML="";document.querySelector("#virtual-pdf-download").disabled=true;virtualExamFinishBusy=false;activeVirtualExam=null;virtualPdf=null;
  }catch(error){console.error("Cerrar examen:",error);virtualSetStatus("#virtual-exam-save-status",`No se confirmó el cierre: ${translateError(error)}`,"error");virtualExamFinishBusy=false;if(!silent)alert("No se pudo confirmar el envío al servidor. Mantén la página abierta e inténtalo de nuevo.");}
}

function virtualBindPdfToolbar(){
  document.querySelectorAll("[data-pdf-action]").forEach(button=>button.onclick=()=>{const action=button.dataset.pdfAction;const current=Number(document.querySelector("#virtual-pdf-page").value)||1;if(action==="prev")virtualGoToPdfPage(current-1);if(action==="next")virtualGoToPdfPage(current+1);if(action==="zoom-in"){virtualPdfScale=Math.min(2.5,virtualPdfScale+.15);virtualRenderPdfPages();}if(action==="zoom-out"){virtualPdfScale=Math.max(.5,virtualPdfScale-.15);virtualRenderPdfPages();}if(action==="fit"){virtualPdfScale=1;virtualRenderPdfPages(true);}});
  document.querySelector("#virtual-pdf-page").onchange=event=>virtualGoToPdfPage(Number(event.target.value));
  document.querySelector("#virtual-pdf-download").onclick=()=>{if(activeVirtualExam?.exam.allow_download_during)virtualDownloadExamPdf(activeVirtualExam.exam.id,"during");};
}

async function virtualRenderPdf(url){
  virtualSetStatus("#virtual-exam-save-status","Cargando examen…","loading");
  const pdfjs=await virtualLoadScript("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js","pdfjsLib");pdfjs.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  virtualPdf=await pdfjs.getDocument({url}).promise;document.querySelector("#virtual-pdf-page-count").textContent=`/ ${virtualPdf.numPages}`;document.querySelector("#virtual-pdf-page").max=virtualPdf.numPages;
  await virtualRenderPdfPages(true);virtualSetStatus("#virtual-exam-save-status","Todas las respuestas guardadas","saved");
}

async function virtualRenderPdfPages(fit=false){
  if(!virtualPdf)return;const host=document.querySelector("#virtual-pdf-pages");host.innerHTML="";virtualPdfObserver?.disconnect();
  const scroll=document.querySelector("#virtual-pdf-scroll");const available=Math.max(300,scroll.clientWidth-24);
  for(let pageNumber=1;pageNumber<=virtualPdf.numPages;pageNumber++){
    const page=await virtualPdf.getPage(pageNumber);const base=page.getViewport({scale:1});const scale=fit?available/base.width:Math.min(2.5,Math.max(.5,(available/base.width)*virtualPdfScale));const viewport=page.getViewport({scale});
    const wrapper=document.createElement("article");wrapper.className="virtual-pdf-page";wrapper.dataset.page=pageNumber;wrapper.style.aspectRatio=`${viewport.width}/${viewport.height}`;wrapper.innerHTML=`<span> Página ${pageNumber}</span>`;host.append(wrapper);
    wrapper.dataset.width=viewport.width;wrapper.dataset.height=viewport.height;wrapper.dataset.scale=scale;
  }
  virtualPdfScale=fit?1:virtualPdfScale;
  virtualPdfObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting&&!entry.target.dataset.rendered)virtualDrawPdfPage(entry.target);}),{root:scroll,rootMargin:"900px 0px"});
  host.querySelectorAll(".virtual-pdf-page").forEach(page=>virtualPdfObserver.observe(page));
  scroll.onscroll=()=>{const pages=[...host.querySelectorAll(".virtual-pdf-page")];const visible=pages.find(p=>p.getBoundingClientRect().bottom>scroll.getBoundingClientRect().top);if(visible)document.querySelector("#virtual-pdf-page").value=visible.dataset.page;};
}

async function virtualDrawPdfPage(wrapper){
  if(!virtualPdf)return;const page=await virtualPdf.getPage(Number(wrapper.dataset.page));const scale=Number(wrapper.dataset.scale);const viewport=page.getViewport({scale});const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);canvas.setAttribute("aria-label",`Página ${wrapper.dataset.page}`);wrapper.innerHTML="";wrapper.append(canvas);wrapper.style.aspectRatio="auto";wrapper.dataset.rendered="true";await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
}

function virtualGoToPdfPage(page){if(!virtualPdf)return;const bounded=Math.max(1,Math.min(virtualPdf.numPages,page));document.querySelector("#virtual-pdf-page").value=bounded;document.querySelector(`.virtual-pdf-page[data-page="${bounded}"]`)?.scrollIntoView({block:"start",behavior:"smooth"});}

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
