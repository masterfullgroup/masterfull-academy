/* Secure, server-backed PDF examinations. Answer keys never leave Supabase. */
const VIRTUAL_EXAM_BUCKET = "virtual-exam-pdfs";
const VIRTUAL_EXAM_SESSION_PREFIX = "masterfull_virtual_exam_session_";
const VIRTUAL_EXAM_ATTEMPT_SESSION_PREFIX = "masterfull_virtual_exam_attempt_session_";
const VIRTUAL_EXAM_PENDING_PREFIX = "masterfull_virtual_exam_pending_";
const VIRTUAL_EXAM_RESULT_REF_KEY = "masterfull_virtual_exam_last_result";
const VIRTUAL_EXAM_OPTIONS = "ABCDEFGH";
let virtualTeacherExams = [];
let virtualStudentExams = [];
let virtualStudentAttempts = [];
let virtualStudentExamFilter = "all";
let virtualStudentExamInfoId = null;
let virtualStudentExamReturnScrollY = null;
let virtualStudentExamViewVersion = 0;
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
let virtualServerClock = {attemptId:null,serverTime:0,monotonicTime:0};
let virtualSaveBusy = false;
let virtualSaveQueued = false;
let virtualFocusIgnoreUntil = 0;

function shouldRestoreVirtualStudentExamInfo(activeTab, examId) {
  return activeTab === "student-exams" && Boolean(examId);
}
let virtualPdf = null;
let virtualPdfScale = 1;
let virtualPdfBaseScale = 1;
let virtualPdfBaseWidth = 0;
let virtualPdfResizeObserver = null;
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
let virtualExamDirectoryState = { query:"", state:"all", sort:"date", page:1, pageSize:10 };
let virtualExamActionBusy = false;
let virtualExamDeleteBusy = false;

function virtualSetStatus(target, message, state = "") {
  const node = typeof target === "string" ? document.querySelector(target) : target;
  if (!node) return;
  const statusMessage=node.id==="virtual-exam-save-status"?node.querySelector("[data-status-message]"):null;
  if(statusMessage)statusMessage.textContent=message;else node.textContent = message;
  if(node.id==="virtual-exam-save-status")node.title=message;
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
  if(normalized.includes("historial protegido")||normalized.includes("intentos y resultados históricos"))return "Este examen tiene historial académico o de seguridad. No se borró ningún dato; archívalo para conservarlo.";
  if(normalized.includes("sesión no válida")||normalized.includes("session is not valid"))return "Tu sesión venció. Vuelve a iniciar sesión y reintenta la eliminación.";
  if(normalized.includes("examen no encontrado"))return "No se encontró el examen o ya fue eliminado. Actualiza la lista.";
  if(normalized.includes("no eres el propietario"))return "Este examen pertenece a otra cuenta de profesor; no se eliminó ningún dato.";
  if(normalized.includes("no tiene el rol de profesor"))return "Tu cuenta no tiene rol de profesor o administrador en la plataforma.";
  if(normalized.includes("rol de profesor"))return "Supabase no reconoce tu cuenta como profesor. Revisa el rol de tu perfil.";
  if(normalized.includes("solo se pueden eliminar exámenes independientes"))return "Este examen pertenece a un curso y no se puede eliminar desde la sección de exámenes independientes.";
  if(normalized.includes("function public.delete_virtual_exam"))return "Supabase aún no habilitó el permiso de borrado para esta versión. Vuelve a cargar la página cuando termine la migración.";
  if(normalized.includes("permission denied")||normalized.includes("row-level security"))return "Supabase bloqueó el acceso al PDF o a sus registros relacionados. No se confirmó el borrado.";
  if(normalized.includes("cierra los intentos activos antes de archivar"))return "Hay estudiantes rindiendo este examen. Espera a que terminen sus intentos antes de archivarlo.";
  if(normalized.includes("examen no autorizado")||error?.code==="42501")return "Supabase denegó la operación. No se borró el examen; revisa el rol y los permisos indicados en el registro técnico.";
  if(error?.code==="23503")return "Hay registros relacionados que impiden completar la operación. El historial se conservó.";
  if(error?.code==="55000")return message;
  if(normalized.includes("row-level security")||normalized.includes("permission denied"))return "Supabase denegó el acceso al guardar. Revisa los permisos del profesor.";
  if(normalized.includes("failed to fetch")||normalized.includes("network"))return "No hay conexión con Supabase. Revisa internet e inténtalo de nuevo.";
  if(error?.code)return "No se confirmó el resultado de la operación. Actualiza la lista antes de volver a intentarlo.";
  return "Ocurrió un error al procesar la solicitud. Actualiza la lista antes de volver a intentarlo.";
}

function virtualAdminIcon(name){const paths={plus:'<path d="M12 5v14M5 12h14"/>',search:'<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/>',edit:'<path d="m14 5 5 5M4 20l4.2-.8L19 8.4a2.1 2.1 0 0 0-3-3L5.2 16.2 4 20Z"/>',results:'<rect x="4" y="4" width="16" height="17" rx="2"/><path d="M8 9h8M8 13h8M8 17h5M9 2h6v4H9z"/>',users:'<path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2"/>',archive:'<path d="M4 7h16v14H4zM3 3h18v4H3zM10 11h4"/>',trash:'<path d="M4 7h16M9 7V4h6v3m-8 0 1 14h8l1-14M10 11v6m4-6v6"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',chevron:'<path d="m8 10 4 4 4-4"/>',more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',filter:'<path d="M4 6h16M7 12h10m-7 6h4"/>',clipboard:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M8 9h8M8 13h8M8 17h5"/>'};return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]||paths.more}</svg>`;}

function virtualShowTeacherToast(message,tone="success"){
  let host=document.querySelector("#virtual-teacher-toasts");if(!host){host=document.createElement("div");host.id="virtual-teacher-toasts";host.className="virtual-teacher-toasts";host.setAttribute("aria-live","polite");host.setAttribute("aria-atomic","true");document.body.append(host);}
  const toast=document.createElement("div");toast.className=`virtual-teacher-toast ${tone}`;toast.setAttribute("role",tone==="error"?"alert":"status");toast.textContent=message;host.append(toast);setTimeout(()=>toast.remove(),5000);
}

function virtualLogSupabaseFailure(operation,error,context={}){
  console.error(`Supabase ${operation}:`,{
    ...context,
    user_id:currentUser?.id||null,
    role:currentUser?.role||null,
    http_status:error?.status??error?.statusCode??null,
    code:error?.code??null,
    message:error?.message??String(error??""),
    details:error?.details??null,
    hint:error?.hint??null
  });
}

function virtualStoragePathParts(path){const parts=String(path||"").split("/").filter(Boolean);return {folder:parts.slice(0,-1).join("/"),file:parts.at(-1)||""};}

async function virtualStorageObjectExists(path){
  if(!path)return false;
  const {folder,file}=virtualStoragePathParts(path);if(!file)return false;
  const {data,error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).list(folder,{limit:100,search:file});
  if(error)throw error;
  return (data||[]).some(item=>item.name===file);
}

async function virtualProcessExamPdfCleanup(job,{quiet=false}={}){
  try{
    let exists=await virtualStorageObjectExists(job.pdf_path);
    if(exists){
      const {data,error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).remove([job.pdf_path]);
      if(error)throw error;
      exists=await virtualStorageObjectExists(job.pdf_path);
      if(exists)throw Object.assign(new Error("Storage confirmó la solicitud, pero el PDF todavía aparece en el bucket."),{code:"STORAGE_DELETE_UNCONFIRMED"});
      console.info("Supabase Storage PDF removal confirmed:",{job_id:job.job_id,pdf_path:job.pdf_path,removed:data?.length??0});
    }
    const {data:completion,error:completionError}=await sb.rpc("finish_virtual_exam_pdf_cleanup",{target_job_id:job.job_id,storage_removed:true});
    if(completionError)throw completionError;
    return {status:completion?.status||"completed"};
  }catch(error){
    virtualLogSupabaseFailure("Storage PDF cleanup",error,{job_id:job.job_id,pdf_path:job.pdf_path});
    try{
      const {data:completion,error:completionError}=await sb.rpc("finish_virtual_exam_pdf_cleanup",{target_job_id:job.job_id,storage_removed:false});
      if(completionError)throw completionError;
      if(completion?.status==="retained_shared")return {status:"retained_shared"};
    }catch(completionError){virtualLogSupabaseFailure("complete shared PDF cleanup",completionError,{job_id:job.job_id,pdf_path:job.pdf_path});}
    try{
      const {error:recordError}=await sb.rpc("record_virtual_exam_pdf_cleanup_failure",{
        target_job_id:job.job_id,error_code:error?.code??null,error_message:error?.message??String(error),
        error_details:error?.details??null,error_hint:error?.hint??null
      });
      if(recordError)virtualLogSupabaseFailure("record PDF cleanup failure",recordError,{job_id:job.job_id,pdf_path:job.pdf_path});
    }catch(recordError){virtualLogSupabaseFailure("record PDF cleanup failure",recordError,{job_id:job.job_id,pdf_path:job.pdf_path});}
    if(!quiet)virtualShowTeacherToast("El examen se eliminó, pero su PDF quedó pendiente de limpieza. El sistema volverá a intentarlo.","warning");
    return {status:"pending",error};
  }
}

async function virtualRetryPendingExamPdfCleanups(){
  const {data:jobs,error}=await sb.rpc("list_virtual_exam_pdf_cleanup_jobs");
  if(error){virtualLogSupabaseFailure("list pending PDF cleanup jobs",error);return;}
  for(const job of jobs||[])await virtualProcessExamPdfCleanup({job_id:job.job_id,pdf_path:job.pdf_path},{quiet:true});
}

function virtualConfirmTeacherAction({kind,exam,onConfirm}){
  document.querySelector("#virtual-exam-confirm-dialog")?.remove();
  const dialog=document.createElement("dialog");dialog.id="virtual-exam-confirm-dialog";dialog.className="virtual-admin-dialog";
  const deleting=kind==="delete",deletingTest=kind==="delete-test",restoring=kind==="restore",title=deletingTest?"¿Eliminar examen?":deleting?"¿Eliminar examen?":restoring?"¿Restaurar examen?":"¿Archivar examen?",description=deletingTest?"Solo continúa si este es un registro de prueba. Se eliminarán el examen y, si existen, sus intentos, respuestas, calificaciones e incidencias. No se puede deshacer. Los intentos activos bloquean el borrado; los PDF compartidos se conservan.":deleting?"Se eliminará el registro solo si no conserva intentos, resultados ni incidencias. El PDF se retirará mediante Storage únicamente si ningún otro examen lo utiliza; si Storage falla, la limpieza quedará pendiente para reintentarse.":restoring?"El examen volverá a estar disponible según sus fechas y configuración de acceso.":"El examen dejará de estar disponible para nuevos intentos. Sus participantes, respuestas y resultados históricos se conservarán.",action=deletingTest?"Eliminar definitivamente":deleting?"Eliminar examen":restoring?"Restaurar examen":"Archivar examen";
  dialog.innerHTML=`<form method="dialog" class="virtual-admin-dialog-card"><header><span class="virtual-confirm-icon">${virtualAdminIcon(deleting||deletingTest?"trash":"archive")}</span><button class="virtual-dialog-close" value="cancel" aria-label="Cerrar" type="submit">×</button></header><h2>${title}</h2><p class="virtual-confirm-exam-name">${esc(exam.title)}</p><p class="virtual-confirm-copy">${description}</p><p class="virtual-dialog-error" role="alert" hidden></p><footer><button class="btn secondary" value="cancel" type="submit">Cancelar</button><button class="btn primary" type="button" data-confirm-action>${action}</button></footer></form>`;
  document.body.append(dialog);dialog.showModal();
  dialog.querySelector("[data-confirm-action]")?.addEventListener("click",async event=>{if(virtualExamActionBusy)return;const button=event.currentTarget,errorNode=dialog.querySelector(".virtual-dialog-error");virtualExamActionBusy=true;button.disabled=true;button.setAttribute("aria-busy","true");button.innerHTML=`<span class="virtual-button-spinner" aria-hidden="true"></span> Procesando…`;try{await onConfirm();dialog.close();}catch(error){console.error("Acción administrativa de examen:",error);errorNode.hidden=false;errorNode.textContent=virtualExamOperationError(error);button.disabled=false;button.removeAttribute("aria-busy");button.textContent=action;}finally{virtualExamActionBusy=false;}});
  dialog.addEventListener("click",event=>{if(event.target===dialog)dialog.close();});dialog.addEventListener("close",()=>dialog.remove(),{once:true});return dialog;
}

function virtualExamCourseName(courseId) {
  return (publishedCourses.find(course => course.id === courseId) || getTeacherCourses().find(course => course.id === courseId))?.name || courseId;
}

function renderVirtualExamTeacherPage() {
  const root = document.querySelector("#virtual-exams-panel");
  if (!root || currentUser?.role !== "teacher") return;
  root.innerHTML = `<section class="virtual-teacher-page">
    <div id="virtual-exam-list-page">
      <header class="virtual-list-heading"><div><span class="eyebrow">GESTIÓN ACADÉMICA</span><h2>Exámenes</h2><p>Crea y administra tus evaluaciones.</p><p id="virtual-exam-list-status" role="status" aria-live="polite"></p></div><button id="virtual-create-exam-button" class="btn primary" type="button">${virtualAdminIcon("plus")}<span>Crear examen</span></button></header>
      <section class="virtual-exam-summary" aria-label="Resumen de exámenes"><article class="total"><span>${virtualAdminIcon("clipboard")}Total de exámenes</span><strong data-exam-total>0</strong></article><article class="published"><span>${virtualAdminIcon("results")}Publicados</span><strong data-exam-published>0</strong></article><article class="draft"><span>${virtualAdminIcon("edit")}Borradores</span><strong data-exam-drafts>0</strong></article><article class="archived"><span>${virtualAdminIcon("archive")}Archivados</span><strong data-exam-archived>0</strong></article></section>
      <div class="virtual-independent-toolbar"><label class="virtual-exam-search">${virtualAdminIcon("search")}<span class="sr-only">Buscar exámenes</span><input id="virtual-exam-search" type="search" placeholder="Buscar por nombre…"></label><label class="virtual-exam-select"><span class="sr-only">Filtrar por estado</span><select id="virtual-exam-status-filter"><option value="all">Todos los estados</option><option value="published">Publicados</option><option value="draft">Borradores</option><option value="archived">Archivados</option></select>${virtualAdminIcon("chevron")}</label><label class="virtual-exam-select virtual-exam-sort"><span class="sr-only">Ordenar exámenes</span><select id="virtual-exam-sort"><option value="date">Más recientes</option><option value="oldest">Más antiguos</option><option value="name">Nombre A–Z</option><option value="name-desc">Nombre Z–A</option></select>${virtualAdminIcon("filter")}</label></div>
      <div id="virtual-exam-directory" class="virtual-exam-directory" aria-live="polite"></div>
    </div>
    <div id="virtual-exam-editor-page" class="hidden"></div>
    <div id="virtual-exam-results-page" class="hidden"></div>
  </section>`;
  virtualLoadTeacherExams().then(()=>virtualRetryPendingExamPdfCleanups()).catch(error => virtualSetStatus("#virtual-exam-list-status", `No se pudieron cargar los exámenes. ${translateError(error)}`, "error"));
  root.querySelector("#virtual-create-exam-button")?.addEventListener("click",virtualOpenCreateExam);
  root.querySelector("#virtual-exam-sort")?.addEventListener("change",virtualFilterExamCards);
}

async function virtualLoadTeacherExams() {
  if (!sb || currentUser?.role !== "teacher") return;
  const { data, error } = await sb.from("virtual_exams").select("id, teacher_id, title, description, pdf_path, question_count, option_count, duration_minutes, opens_at, closes_at, attempts_allowed, published, published_at, archived, publish_results, allow_download_before, allow_download_during, allow_download_after, created_at").is("course_id",null).order("created_at", { ascending:false });
  if (error) throw error;
  virtualTeacherExams = data || [];
  const root = document.querySelector("#virtual-exams-panel");
  if (!root) return;
  root.querySelector("[data-exam-total]").textContent=virtualTeacherExams.length;
  root.querySelector("[data-exam-published]").textContent=virtualTeacherExams.filter(exam=>exam.published&&!exam.archived).length;
  root.querySelector("[data-exam-drafts]").textContent=virtualTeacherExams.filter(exam=>!exam.published&&!exam.archived).length;
  root.querySelector("[data-exam-archived]").textContent=virtualTeacherExams.filter(exam=>exam.archived).length;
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
  const attemptCounts=new Map();attempts.forEach(row=>attemptCounts.set(row.exam_id,(attemptCounts.get(row.exam_id)||0)+1));
  const names=new Map(studentProfiles.map(profile=>[profile.id,profile.full_name||profile.email||"Estudiante"]));
  directory.innerHTML=`<div class="virtual-table-wrap"><table class="virtual-admin-table"><thead><tr><th>Examen</th><th>Preguntas</th><th>Duración</th><th>Participantes</th><th>Estado</th><th>Fecha</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>${virtualTeacherExams.map(exam=>{const state=exam.archived?"archived":exam.published?"published":"draft";const label=state==="archived"?"Archivado":state==="published"?"Publicado":"Borrador";const date=exam.published_at||exam.created_at;return `<tr data-exam-card data-exam-id="${exam.id}" data-state="${state}" data-search="${esc(exam.title.toLocaleLowerCase("es"))}"><td><strong>${esc(exam.title)}</strong><small>${esc(exam.opens_at?`Apertura ${new Date(exam.opens_at).toLocaleString("es-PE")}`:"Examen independiente")}</small></td><td>${exam.question_count}</td><td>${exam.duration_minutes} min</td><td>${assignmentCounts.get(exam.id)||0}</td><td><span class="virtual-status ${state}">${label}</span></td><td>${exam.published?esc(new Date(date).toLocaleDateString("es-PE")):"—"}</td><td><button class="virtual-action-trigger" type="button" data-exam-menu-toggle="${exam.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Acciones de ${esc(exam.title)}">${virtualAdminIcon("more")}</button><span class="sr-only" data-exam-has-attempts="${attemptCounts.get(exam.id)||0}"></span></td></tr>`;}).join("")}</tbody></table></div><footer class="virtual-exam-pagination" aria-label="Paginación de exámenes"><span data-exam-page-summary></span><div><button type="button" data-exam-page="prev" aria-label="Página anterior">‹</button><button type="button" data-exam-page="next" aria-label="Página siguiente">›</button></div></footer>`;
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
  root.querySelector("#virtual-exam-sort")?.addEventListener("change",virtualFilterExamCards);
  root.querySelectorAll("[data-exam-menu-toggle]").forEach(button=>button.addEventListener("click",()=>virtualOpenExamActionMenu(button)));
  root.querySelectorAll("[data-exam-page]").forEach(button=>button.addEventListener("click",()=>{virtualExamDirectoryState.page+=button.dataset.examPage==="next"?1:-1;virtualFilterExamCards();}));
  virtualFilterExamCards();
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
  page.innerHTML=`<header class="virtual-results-heading"><button type="button" class="virtual-back-link secondary-nav-button" data-back-exams><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 12H5m7 7-7-7 7-7"/></svg><span>Exámenes</span></button><div><h2>${esc(exam.title)}</h2><p>Resultados, participantes e incidencias de este examen.</p></div><button id="virtual-export-results" class="btn secondary" type="button">Exportar Excel</button></header><nav class="virtual-results-tabs" aria-label="Secciones del examen"><button class="active" data-results-tab="results" type="button">Resultados</button><button data-results-tab="participants" type="button">Participantes (${(assignmentResponse.data||[]).length})</button><button data-results-tab="incidents" type="button">Incidencias (${(eventResponse.data||[]).length})</button></nav><section data-results-panel="results"><div class="virtual-results-wrap"><table class="virtual-results-table"><thead><tr><th>Estudiante</th><th>Intento</th><th>Estado</th><th>Correctas</th><th>Incorrectas</th><th>En blanco</th><th>Nota</th><th>Motivo</th><th></th></tr></thead><tbody>${attempts.map(attempt=>`<tr><td>${esc(names.get(attempt.student_id)||"Estudiante")}</td><td>${attempt.attempt_number}</td><td>${esc(virtualExamStatusLabel(attempt.status))}</td><td>${attempt.correct_count??"—"}</td><td>${attempt.incorrect_count??"—"}</td><td>${attempt.blank_count??"—"}</td><td>${attempt.grade??"—"}</td><td>${esc(attempt.completion_reason?virtualExamCompletionLabel(attempt.completion_reason):"—")}</td><td>${attempt.status==="active"?"—":`<button class="btn secondary" data-authorize-retry="${examId}" data-student="${attempt.student_id}" type="button">Autorizar intento</button>`}</td></tr>`).join("")||`<tr><td colspan="9">Aún no hay intentos.</td></tr>`}</tbody></table></div>${virtualQuestionStatistics([exam],attempts,responseResponse.data||[],keyResponse.data||[])}</section><section class="hidden" data-results-panel="participants"><div class="virtual-results-participants">${(assignmentResponse.data||[]).map(row=>`<p>${esc(names.get(row.student_id)||"Estudiante")}</p>`).join("")||"Sin participantes."}<button class="btn secondary" data-manage-students="${examId}" type="button">Administrar participantes</button></div></section><section class="hidden" data-results-panel="incidents"><div class="virtual-results-wrap"><table class="virtual-results-table"><thead><tr><th>Estudiante</th><th>Tipo</th><th>Tiempo restante</th><th>Respondidas</th><th>Fecha</th></tr></thead><tbody>${(eventResponse.data||[]).map(event=>`<tr><td>${esc(names.get(event.student_id)||"Estudiante")}</td><td>${esc(virtualExamIncidentLabel(event.event_type))}</td><td>${Math.floor(event.remaining_seconds/60)}:${String(event.remaining_seconds%60).padStart(2,"0")}</td><td>${event.answered_count}</td><td>${esc(new Date(event.created_at).toLocaleString("es-PE"))}</td></tr>`).join("")||`<tr><td colspan="5">No hay incidencias registradas.</td></tr>`}</tbody></table></div></section>`;
  page.querySelector("[data-back-exams]").addEventListener("click",virtualShowExamList);page.querySelector("#virtual-export-results").addEventListener("click",()=>virtualExportTeacherResults(attempts));
  page.querySelectorAll("[data-results-tab]").forEach(button=>button.addEventListener("click",()=>{page.querySelectorAll("[data-results-tab]").forEach(tab=>tab.classList.toggle("active",tab===button));page.querySelectorAll("[data-results-panel]").forEach(panel=>panel.classList.toggle("hidden",panel.dataset.resultsPanel!==button.dataset.resultsTab));}));
  page.querySelectorAll("[data-authorize-retry]").forEach(button=>button.addEventListener("click",()=>virtualAuthorizeRetry(button.dataset.authorizeRetry,button.dataset.student)));
  page.querySelectorAll("[data-manage-students]").forEach(button=>button.addEventListener("click",()=>virtualOpenStudentManager(button.dataset.manageStudents)));
}

function virtualOpenExamResults(examId){virtualSelectedResultsId=examId;virtualExamTeacherPage="results";virtualLoadTeacherExams().catch(error=>{console.error("Cargar resultados del examen:",error);virtualShowTeacherToast(`No se pudieron cargar los resultados. ${virtualExamOperationError(error)}`,"error");});}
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

async function virtualArchiveExam(examId,archived,confirmed=false){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  if(!confirmed){virtualConfirmTeacherAction({kind:archived?"archive":"restore",exam,onConfirm:()=>virtualArchiveExam(examId,archived,true)});return;}
  const {error}=await sb.rpc("archive_virtual_exam",{target_exam_id:examId,target_archived:archived});if(error)throw error;
  await virtualLoadTeacherExams();virtualShowTeacherToast(archived?"Examen archivado. Su historial académico se conservó.":"Examen restaurado correctamente.");
}

async function virtualDeleteExam(examId,confirmed=false,confirmTestHistory=false){
  if(virtualExamDeleteBusy)return;
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  if(!confirmed){virtualConfirmTeacherAction({kind:"delete-test",exam,onConfirm:()=>virtualDeleteExam(examId,true,true)});return;}
  virtualExamDeleteBusy=true;
  try{
    const {data:result,error}=await sb.rpc("delete_virtual_exam",{target_exam_id:examId,confirm_test_history:confirmTestHistory});
    if(error)throw error;
    if(!result?.deleted||result.exam_id!==examId)throw Object.assign(new Error("La base de datos no confirmó la eliminación del registro."),{code:"DELETE_NOT_CONFIRMED"});
    console.info("Supabase exam deletion confirmed:",{exam_id:examId,user_id:currentUser?.id||null,role:currentUser?.role||null,owner_id:exam.teacher_id||null,records:result});
    let refreshConfirmed=false;
    try{await virtualLoadTeacherExams();refreshConfirmed=!virtualTeacherExams.some(item=>item.id===examId);if(!refreshConfirmed)throw new Error("El examen todavía aparece en la lista después de la confirmación del servidor.");}
    catch(refreshError){virtualLogSupabaseFailure("refresh after confirmed exam deletion",refreshError,{exam_id:examId,owner_id:exam.teacher_id||null});}
    let cleanupStatus=result.pdf_shared?"retained_shared":"none";
    if(result.pdf_cleanup_job_id){const cleanup=await virtualProcessExamPdfCleanup({job_id:result.pdf_cleanup_job_id,pdf_path:result.pdf_path});cleanupStatus=cleanup.status;}
    if(cleanupStatus==="pending")return;
    const message=result.test_history_deleted?"Registro de prueba e historial asociado eliminados correctamente.":cleanupStatus==="retained_shared"?"El examen se eliminó. El PDF se conservó porque lo utiliza otro examen.":"Examen eliminado correctamente.";
    virtualShowTeacherToast(refreshConfirmed?message:`${message} Actualiza la página si la lista no se refrescó.`,cleanupStatus==="retained_shared"?"info":"success");
    if(!refreshConfirmed)await virtualLoadTeacherExams().catch(error=>virtualLogSupabaseFailure("retry list refresh after confirmed deletion",error,{exam_id:examId}));
  }catch(error){virtualLogSupabaseFailure("delete_virtual_exam RPC",error,{exam_id:examId,owner_id:exam.teacher_id||null,confirm_test_history:confirmTestHistory});throw error;}
  finally{virtualExamDeleteBusy=false;}
}

async function virtualAuthorizeRetry(examId,studentId){
  const reason=await virtualPromptRetryReason();if(!reason)return;
  try{const {error}=await sb.rpc("authorize_virtual_exam_retry",{target_exam_id:examId,target_student_id:studentId,authorization_reason:reason});if(error)throw error;await virtualLoadTeacherExams();virtualShowTeacherToast("Se autorizó un intento adicional.");}catch(error){console.error("Autorizar intento adicional:",error);virtualShowTeacherToast(`No se pudo autorizar el intento. ${virtualExamOperationError(error)}`,"error");}
}

function virtualPromptRetryReason(){return new Promise(resolve=>{const dialog=document.createElement("dialog");dialog.className="virtual-admin-dialog";dialog.innerHTML=`<form class="virtual-admin-dialog-card"><header><span class="virtual-confirm-icon">${virtualAdminIcon("edit")}</span><button class="virtual-dialog-close" value="cancel" aria-label="Cerrar" type="submit">×</button></header><h2>Autorizar nuevo intento</h2><label class="virtual-retry-reason-label" for="virtual-retry-reason">Motivo de la autorización</label><textarea id="virtual-retry-reason" maxlength="500" required minlength="3" placeholder="Describe por qué se autoriza otro intento"></textarea><footer><button class="btn secondary" value="cancel" type="submit">Cancelar</button><button class="btn primary" value="confirm" type="submit">Autorizar intento</button></footer></form>`;document.body.append(dialog);dialog.addEventListener("close",()=>{resolve(dialog.returnValue==="confirm"?dialog.querySelector("textarea").value.trim():"");dialog.remove();},{once:true});dialog.querySelector("form").addEventListener("submit",event=>{if(event.submitter?.value==="confirm"&&!dialog.querySelector("textarea").reportValidity())event.preventDefault();});dialog.showModal();dialog.querySelector("textarea").focus();});}

async function virtualRetryPublish(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;const file=document.querySelector(`[data-draft-pdf="${examId}"]`)?.files?.[0];
  if(file&&(file.type!=="application/pdf"||file.size>50*1024*1024)){virtualShowTeacherToast("Selecciona un PDF válido de hasta 50 MB.","error");return;}
  try{
    if(file){const {error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).upload(exam.pdf_path,file,{contentType:"application/pdf",upsert:true});if(error)throw error;}
    const {error}=await sb.rpc("publish_virtual_exam",{target_exam_id:examId});if(error)throw error;
    await virtualLoadTeacherExams();virtualShowTeacherToast("Examen publicado correctamente.");
  }catch(error){console.error("Publicar examen:",error);virtualShowTeacherToast(`No se pudo publicar el examen. ${virtualExamOperationError(error)}`,"error");}
}

const VIRTUAL_EXAM_STEPS=["Información general","Documentos y claves","Calificación","Participantes","Seguridad","Revisión y publicación"];
function virtualRenderExamEditorPage(root){
  const page=root.querySelector("#virtual-exam-editor-page");page.innerHTML=`<section class="virtual-editor-shell">
    <header class="virtual-editor-header"><div class="virtual-editor-topbar"><button type="button" class="virtual-back-link secondary-nav-button" data-back-exams><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 12H5m7 7-7-7 7-7"/></svg><span>Volver a exámenes</span></button><button type="button" class="virtual-editor-close" data-close-editor aria-label="Cerrar editor" title="Cerrar editor"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m18 6-12 12M6 6l12 12"/></svg></button></div><div class="virtual-editor-title"><h2 id="virtual-editor-title">Crear examen</h2><span id="virtual-step-counter">Paso 1 de 6</span></div><div class="virtual-progress-track"><i id="virtual-step-progress"></i></div></header>
    <form id="virtual-exam-create-form" novalidate>
      <div class="virtual-wizard-layout"><nav class="virtual-step-nav" aria-label="Etapas del examen">${VIRTUAL_EXAM_STEPS.map((title,index)=>`<button type="button" data-go-step="${index+1}" class="${index===0?"active":""}"><span>${index+1}</span>${title}</button>`).join("")}</nav>
      <div class="virtual-step-content">
       <section class="virtual-step-panel" data-step-panel="1"><h3>Información general</h3><div class="virtual-general-identity"><label>Nombre del examen<input name="title" maxlength="180" placeholder="Ej. Simulacro de admisión" autocomplete="off"></label><label>Descripción (opcional)<textarea name="description" rows="2" maxlength="1200" placeholder="Indicaciones generales"></textarea></label></div><fieldset class="virtual-general-group"><legend>Configuración del examen</legend><div class="virtual-field-row virtual-settings-row"><label>Preguntas<input name="question_count" type="number" min="1" max="500" value="20"></label><label>Alternativas<select name="option_count">${[2,3,4,5,6,7,8].map(count=>`<option value="${count}" ${count===5?"selected":""}>${count} alternativas</option>`).join("")}</select></label><label>Duración (min)<input name="duration_minutes" type="number" min="1" max="600" value="60"></label><label>Intentos<input name="attempts_allowed" type="number" min="1" max="20" value="1"></label></div></fieldset><fieldset class="virtual-general-group"><legend>Disponibilidad del examen</legend><div class="virtual-field-row virtual-dates-row"><label>Fecha y hora de apertura<input name="opens_at" type="datetime-local"></label><label>Fecha y hora de cierre<input name="closes_at" type="datetime-local"></label></div></fieldset></section>
       <section class="virtual-step-panel hidden" data-step-panel="2"><h3>Documentos y claves</h3><div class="virtual-document-section"><div class="virtual-section-heading"><div><h4>Documento del examen</h4><p>Sube el PDF que verán tus estudiantes. Máximo 50 MB.</p></div></div><label class="virtual-file-drop" for="virtual-exam-pdf"><span class="virtual-file-symbol" aria-hidden="true">PDF</span><strong id="virtual-pdf-file-name">Arrastra el PDF aquí o selecciona un archivo</strong><span>PDF · hasta 50 MB</span><input id="virtual-exam-pdf" name="pdf" type="file" accept="application/pdf,.pdf"></label><div class="virtual-file-actions"><button id="virtual-pdf-preview" class="btn secondary" type="button">Vista previa</button><button id="virtual-pdf-remove" class="btn secondary" type="button">Quitar archivo</button><small id="virtual-exam-upload-status" role="status"></small></div><div id="virtual-pdf-preview-host" class="virtual-pdf-preview-host hidden"></div></div><div class="virtual-key-editor"><div class="virtual-section-heading"><div><h4>Claves de respuestas</h4><p>Registra, pega o importa una clave. Revisa cada respuesta antes de publicar.</p></div></div><div class="virtual-key-mode-bar"><button type="button" data-key-mode="manual">Registro manual</button><button type="button" data-key-mode="paste">Pegar claves</button><label class="virtual-key-import">Importar PDF o imagen<input id="virtual-key-file" type="file" accept="application/pdf,image/png,image/jpeg,image/webp"></label></div><textarea id="virtual-answer-key" rows="2" placeholder="1. A&#10;2. C&#10;3. D"></textarea><p id="virtual-key-validation" role="status" aria-live="polite">Se requiere una respuesta válida para cada pregunta.</p><div id="virtual-key-summary" class="virtual-key-summary"></div><div id="virtual-key-table-host" class="virtual-key-table-host"></div></div></section>
       <section class="virtual-step-panel hidden" data-step-panel="3"><h3>Calificación</h3><p class="virtual-step-intro">Define cómo se calcula la nota y cuándo se mostrarán los resultados.</p><div class="virtual-form-grid virtual-score-grid"><label>Puntaje por respuesta correcta<input name="points_correct" type="number" step="0.001" value="1"></label><label>Puntaje por respuesta incorrecta<input name="points_incorrect" type="number" step="0.001" value="0"></label><label>Puntaje por respuesta en blanco<input name="points_blank" type="number" step="0.001" value="0"></label><label>Escala de nota<input name="grade_scale" type="number" min="0.001" step="0.001" value="20"></label><label>Decimales<select name="grade_decimals">${[0,1,2,3,4].map(n=>`<option value="${n}" ${n===1?"selected":""}>${n}</option>`).join("")}</select></label></div><div class="virtual-setting-group"><h4>Publicación y revisión</h4>${virtualToggleRow("publish_results","Mostrar resultados al finalizar","La nota se publica al cerrar el intento.")}${virtualToggleRow("show_answer_key","Permitir revisar las claves","Disponible después de publicar los resultados.")}</div></section>
       <section class="virtual-step-panel hidden" data-step-panel="4"><h3>Participantes</h3><p class="virtual-step-intro">Selecciona directamente los estudiantes que rendirán este examen.</p><fieldset class="virtual-assignees"><div class="virtual-assignee-tools"><input id="virtual-student-search" type="search" placeholder="Buscar por nombre o correo" aria-label="Buscar estudiante"><label class="virtual-select-all-row"><input id="virtual-select-all-students" type="checkbox"> Seleccionar todos los estudiantes autorizados</label><span id="virtual-selected-student-count">0 seleccionados</span></div><div id="virtual-assignee-list" class="virtual-assignee-list"></div></fieldset></section>
       <section class="virtual-step-panel hidden" data-step-panel="5">
         <h3>Seguridad y permisos</h3>
         <p class="virtual-step-intro">Estas reglas se aplican solo mientras el estudiante rinde el examen.</p>
         <section class="virtual-security-block" aria-labelledby="virtual-security-rules-title">
          <header class="virtual-security-heading"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/></svg><h4 id="virtual-security-rules-title">Reglas del examen</h4></header>
          <fieldset class="virtual-security-rule-group" aria-describedby="virtual-security-fullscreen-help"><legend>Pantalla completa</legend>
           ${virtualToggleRow("require_fullscreen","Exigir pantalla completa","")}
           ${virtualToggleRow("end_on_fullscreen_exit","Finalizar al salir de pantalla completa","")}
           <p class="virtual-security-help" id="virtual-security-fullscreen-help">La regla de salida se aplica cuando el examen está en pantalla completa.</p>
          </fieldset>
          <fieldset class="virtual-security-rule-group"><legend>Cambios de página</legend>
           ${virtualToggleRow("end_on_tab_change","Finalizar al cambiar de pestaña","")}
           ${virtualToggleRow("end_on_focus_loss","Finalizar al cambiar de ventana","")}
          </fieldset>
         </section>
         <section class="virtual-security-block virtual-download-block" aria-labelledby="virtual-download-permissions-title">
          <header class="virtual-security-heading"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg><h4 id="virtual-download-permissions-title">Descarga del PDF</h4></header>
          <div class="virtual-security-download-options">
           ${virtualToggleRow("allow_download_before","Antes de la apertura","")}
           ${virtualToggleRow("allow_download_during","Durante el examen","")}
           ${virtualToggleRow("allow_download_after","Después de finalizar el examen","")}
          </div>
         </section>
        </section>
       <section class="virtual-step-panel hidden" data-step-panel="6"><h3>Revisión y publicación</h3><p class="virtual-step-intro">Revisa el examen antes de publicarlo. Puedes volver a cualquier etapa para cambiar la configuración.</p><div id="virtual-exam-review-summary" class="virtual-exam-review-summary"></div><p id="virtual-exam-create-status" class="virtual-form-status" role="status" aria-live="polite"></p></section>
      </div></div>
      <footer class="virtual-wizard-footer"><button id="virtual-step-prev" class="btn secondary" type="button" disabled>Anterior</button><div class="virtual-wizard-footer-actions"><button id="virtual-save-draft" class="btn secondary" type="button">Guardar borrador</button><button id="virtual-step-next" class="btn primary" type="button">Continuar ›</button><button id="virtual-publish-exam" class="btn primary hidden" type="button">Publicar examen</button></div></footer>
    </form></section>`;
  virtualBindTeacherForm(page);virtualRenderAssignees();virtualRenderWizardStep(1);
}

function virtualToggleRow(name,title,description,checked=false){return `<label class="virtual-setting-row"><span class="virtual-setting-copy"><strong>${title}</strong>${description?`<small>${description}</small>`:""}</span><input name="${name}" type="checkbox" role="switch" ${checked?"checked":""}><span class="virtual-switch" aria-hidden="true"></span></label>`;}

function virtualOpenCreateExam(){const root=document.querySelector("#virtual-exams-panel");if(!root)return null;virtualExamEditingId="";virtualExamDraftPdfPath=`${currentUser.id}/${crypto.randomUUID()}.pdf`;virtualExamPdfExists=false;virtualExamCurrentStep=1;virtualExamTeacherPage="editor";root.querySelector("#virtual-exam-list-page").classList.add("hidden");root.querySelector("#virtual-exam-results-page").classList.add("hidden");const page=root.querySelector("#virtual-exam-editor-page");page.classList.remove("hidden");virtualRenderExamEditorPage(root);virtualResetExamForm();virtualValidateAndPreviewKey(page);return page.querySelector("#virtual-exam-create-form");}

function virtualRenderWizardStep(step){virtualExamCurrentStep=Math.max(1,Math.min(6,step));const page=document.querySelector("#virtual-exam-editor-page"),form=page?.querySelector("#virtual-exam-create-form");if(!form)return;form.querySelectorAll("[data-step-panel]").forEach(panel=>panel.classList.toggle("hidden",Number(panel.dataset.stepPanel)!==virtualExamCurrentStep));form.querySelectorAll("[data-go-step]").forEach(button=>{const current=Number(button.dataset.goStep);button.classList.toggle("active",current===virtualExamCurrentStep);button.classList.toggle("complete",current<virtualExamCurrentStep);});page.querySelector("#virtual-step-counter").textContent=`Paso ${virtualExamCurrentStep} de 6`;page.querySelector("#virtual-step-progress").style.width=`${(virtualExamCurrentStep/6)*100}%`;page.querySelector("#virtual-step-prev").disabled=virtualExamCurrentStep===1;page.querySelector("#virtual-step-next").classList.toggle("hidden",virtualExamCurrentStep===6);page.querySelector("#virtual-publish-exam").classList.toggle("hidden",virtualExamCurrentStep!==6);if(virtualExamCurrentStep===6)virtualRenderExamReview();}

function virtualBindTeacherForm(page){
  const form=page.querySelector("#virtual-exam-create-form"),root=document.querySelector("#virtual-exams-panel");form.addEventListener("submit",event=>event.preventDefault());
  page.querySelector("[data-back-exams]").addEventListener("click",virtualShowExamList);page.querySelector("[data-close-editor]").addEventListener("click",virtualShowExamList);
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
  page.querySelector("#virtual-key-file").addEventListener("change",async event=>{const result=await virtualImportAnswerKey(event.target.files?.[0],page.querySelector("#virtual-answer-key"),Number(form.elements.question_count.value),Number(form.elements.option_count.value));if(result?.updated)virtualValidateAndPreviewKey(page);if(result?.message)virtualSetStatus(page.querySelector("#virtual-key-validation"),result.message,result.state||"");});
  page.querySelectorAll("[data-key-mode]").forEach(button=>button.addEventListener("click",()=>{page.querySelectorAll("[data-key-mode]").forEach(item=>item.classList.toggle("active",item===button));if(button.dataset.keyMode==="manual"||button.dataset.keyMode==="paste")page.querySelector("#virtual-answer-key").focus();}));
  const fileInput=page.querySelector("#virtual-exam-pdf");fileInput.addEventListener("change",()=>virtualUpdatePdfFileLabel(page));
  const drop=page.querySelector(".virtual-file-drop");["dragenter","dragover"].forEach(type=>drop.addEventListener(type,event=>{event.preventDefault();drop.classList.add("dragging");}));["dragleave","drop"].forEach(type=>drop.addEventListener(type,event=>{event.preventDefault();drop.classList.remove("dragging");if(type==="drop"&&event.dataTransfer?.files?.length){fileInput.files=event.dataTransfer.files;virtualUpdatePdfFileLabel(page);}}));
  page.querySelector("#virtual-pdf-preview").addEventListener("click",()=>virtualPreviewPdf(page));page.querySelector("#virtual-pdf-remove").addEventListener("click",()=>{fileInput.value="";virtualExamDraftPdfPath=virtualExamEditingId?virtualTeacherExams.find(item=>item.id===virtualExamEditingId)?.pdf_path:"";virtualUpdatePdfFileLabel(page);page.querySelector("#virtual-pdf-preview-host").classList.add("hidden");});
  root.querySelector("#virtual-cancel-edit")?.addEventListener("click",virtualShowExamList);
}

function virtualValidateGeneral(form){const title=form.elements.title.value.trim(),questions=Number(form.elements.question_count.value),duration=Number(form.elements.duration_minutes.value),attempts=Number(form.elements.attempts_allowed.value),status=document.querySelector("#virtual-exam-create-status");if(!title){form.elements.title.focus();form.elements.title.setCustomValidity("Ingresa el nombre del examen.");form.elements.title.reportValidity();form.elements.title.setCustomValidity("");return false;}if(!Number.isInteger(questions)||questions<1||questions>500){form.elements.question_count.focus();virtualSetStatus(status,"La cantidad de preguntas debe estar entre 1 y 500.","error");return false;}if(!Number.isInteger(duration)||duration<1||duration>600||!Number.isInteger(attempts)||attempts<1||attempts>20){virtualSetStatus(status,"Revisa la duración (1–600 minutos) y la cantidad de intentos (1–20).","error");form.elements.duration_minutes.focus();return false;}const opens=form.elements.opens_at.value,closes=form.elements.closes_at.value;if(opens&&closes&&new Date(closes)<=new Date(opens)){virtualSetStatus(status,"La fecha de cierre debe ser posterior a la apertura.","error");form.elements.closes_at.focus();return false;}return true;}

function virtualRenderAssignees(selectedIds=[]){const host=document.querySelector("#virtual-exam-editor-page #virtual-assignee-list");if(!host)return;const selected=new Set(selectedIds),students=studentProfiles.filter(profile=>profile.role==="student");host.innerHTML=students.length?students.map(profile=>`<label><input type="checkbox" name="assigned_student_ids" value="${esc(profile.id)}" ${selected.has(profile.id)?"checked":""}><span>${esc(profile.full_name||profile.email||"Estudiante")}</span><small>${esc(profile.email||"")}</small></label>`).join(""):`<p class="virtual-assignee-empty">No hay estudiantes disponibles para asignar.</p>`;virtualUpdateStudentCount(host.closest("#virtual-exam-editor-page"));}

function virtualUpdateStudentCount(page){const count=page.querySelectorAll('[name="assigned_student_ids"]:checked').length;page.querySelector("#virtual-selected-student-count").textContent=`${count} seleccionado${count===1?"":"s"}`;}

function virtualLooseKeyMap(text,questionCount,optionCount){const map=new Map(),pattern=/(?:^|[^\w])(\d{1,3})\s*(?:[-).:=]|\s)\s*([A-H])\b/gi;for(const match of String(text).matchAll(pattern)){const q=Number(match[1]),answer=match[2].toUpperCase().charCodeAt(0)-65;if(q>=1&&q<=questionCount&&answer<optionCount&&!map.has(q))map.set(q,answer);}return map;}
function virtualLooseKeyArray(text,questionCount,optionCount){const map=virtualLooseKeyMap(text,questionCount,optionCount);return Array.from({length:questionCount},(_,index)=>map.has(index+1)?map.get(index+1):null);}
function virtualValidateAndPreviewKey(page){const form=page.querySelector("#virtual-exam-create-form"),qCount=Number(form.elements.question_count.value),oCount=Number(form.elements.option_count.value),input=page.querySelector("#virtual-answer-key"),parsed=virtualParseKey(input.value,qCount,oCount),loose=virtualLooseKeyMap(input.value,qCount,oCount),valid=parsed.error==="";virtualSetStatus(page.querySelector("#virtual-key-validation"),valid?`Clave completa: ${parsed.answers.length} respuestas. Confirma su exactitud antes de publicar.`:parsed.error,""+(valid?"success":"error"));page.querySelector("#virtual-key-summary").innerHTML=`<span>${qCount} preguntas</span><span>${loose.size} claves detectadas</span><span>${Math.max(0,qCount-loose.size)} pendientes</span><span>${valid?"0 requieren revisión":"Revisar clave"}</span>`;page.querySelector("#virtual-key-table-host").innerHTML=`<div class="virtual-key-table-scroll"><table class="virtual-key-table"><thead><tr><th>Pregunta</th><th>Alternativa correcta</th><th>Estado</th></tr></thead><tbody>${Array.from({length:qCount},(_,index)=>{const value=loose.get(index+1),state=value===undefined?"Pendiente":valid?"Válida":"Revisar";return `<tr><td>${String(index+1).padStart(2,"0")}</td><td><select data-key-answer="${index+1}" aria-label="Respuesta para la pregunta ${index+1}"><option value="">Seleccionar</option>${Array.from({length:oCount},(_,option)=>`<option value="${option}" ${value===option?"selected":""}>${String.fromCharCode(65+option)}</option>`).join("")}</select></td><td><span class="virtual-key-state ${state.toLowerCase()}">${state}</span></td></tr>`;}).join("")}</tbody></table></div>`;page.querySelectorAll("[data-key-answer]").forEach(select=>select.addEventListener("change",()=>{const values=[...page.querySelectorAll("[data-key-answer]")].map((item,index)=>item.value?`${index+1}. ${String.fromCharCode(65+Number(item.value))}`:"").filter(Boolean);input.value=values.join("\n");virtualValidateAndPreviewKey(page);}));}

async function virtualCheckPdfExists(path){if(!path||!sb)return false;const slash=path.lastIndexOf("/"),folder=slash<0?"":path.slice(0,slash),fileName=slash<0?path:path.slice(slash+1);try{const {data,error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).list(folder,{search:fileName,limit:100});if(error)throw error;return (data||[]).some(item=>item.name===fileName);}catch(error){console.warn("No se pudo verificar el PDF del examen:",error);return false;}}

function virtualUpdatePdfFileLabel(page){const file=page.querySelector("#virtual-exam-pdf").files?.[0],name=page.querySelector("#virtual-pdf-file-name");if(file){virtualExamDraftPdfPath=virtualExamDraftPdfPath||`${currentUser.id}/${crypto.randomUUID()}.pdf`;name.textContent=`${file.name} · ${(file.size/1024/1024).toFixed(1)} MB`;page.querySelector("#virtual-exam-upload-status").textContent="PDF listo para guardar";}else{name.textContent=virtualExamPdfExists?"Documento PDF guardado":"Arrastra el PDF aquí o selecciona un archivo";}}

async function virtualPreviewPdf(page){try{let blob=page.querySelector("#virtual-exam-pdf").files?.[0];if(!blob&&virtualExamDraftPdfPath){const {data,error}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).download(virtualExamDraftPdfPath);if(error)throw error;blob=data;virtualExamPdfExists=true;}if(!blob){virtualSetStatus(page.querySelector("#virtual-exam-upload-status"),"Primero selecciona un PDF.","error");return;}if(virtualPreviewObjectUrl)URL.revokeObjectURL(virtualPreviewObjectUrl);virtualPreviewObjectUrl=URL.createObjectURL(blob);const host=page.querySelector("#virtual-pdf-preview-host");host.innerHTML=`<iframe title="Vista previa del PDF" src="${virtualPreviewObjectUrl}"></iframe>`;host.classList.remove("hidden");}catch(error){if(!page.querySelector("#virtual-exam-pdf").files?.[0])virtualExamPdfExists=false;virtualSetStatus(page.querySelector("#virtual-exam-upload-status"),translateError(error),"error");virtualUpdatePdfFileLabel(page);}}

function virtualRenderExamReview(){const page=document.querySelector("#virtual-exam-editor-page"),form=page?.querySelector("#virtual-exam-create-form");if(!form)return;const key=virtualParseKey(page.querySelector("#virtual-answer-key").value,Number(form.elements.question_count.value),Number(form.elements.option_count.value)),pdf=form.elements.pdf.files?.[0],students=[...form.querySelectorAll('[name="assigned_student_ids"]:checked')].map(item=>item.closest("label")?.querySelector("span")?.textContent||"Estudiante"),rows=[["Información general",`${form.elements.title.value||"Sin nombre"} · ${form.elements.question_count.value} preguntas · ${form.elements.option_count.value} alternativas · ${form.elements.duration_minutes.value} min · ${form.elements.attempts_allowed.value} intento(s)`],["Programación",`${form.elements.opens_at.value||"Sin apertura"} – ${form.elements.closes_at.value||"Sin cierre"}`],["Documento",pdf?.name||(virtualExamPdfExists?"PDF existente guardado":"PDF pendiente de cargar")],["Claves",key.error||`${key.answers.length} respuestas completas`],["Calificación",`${form.elements.points_correct.value} / ${form.elements.points_incorrect.value} / ${form.elements.points_blank.value} · escala ${form.elements.grade_scale.value}`],["Participantes",`${students.length} seleccionados${students.length?`: ${students.slice(0,4).join(", ")}${students.length>4?"…":""}`:""}`],["Resultados",form.elements.publish_results.checked?"Se publican al finalizar":"Se publican manualmente"],["Seguridad",[form.elements.require_fullscreen.checked?"Pantalla completa":"",form.elements.end_on_tab_change.checked?"Cambio de pestaña":"",form.elements.end_on_focus_loss.checked?"Cambio de ventana":"",form.elements.end_on_fullscreen_exit.checked?"Salida de pantalla completa":""].filter(Boolean).join(", ")||"Sin reglas de finalización"]];page.querySelector("#virtual-exam-review-summary").innerHTML=rows.map(([label,value])=>`<article><strong>${label}</strong><span>${esc(value)}</span><button type="button" data-edit-review-step="${label==="Información general"||label==="Programación"?1:label==="Documento"||label==="Claves"?2:label==="Calificación"||label==="Resultados"?3:label==="Participantes"?4:5}">Editar</button></article>`).join("");page.querySelectorAll("[data-edit-review-step]").forEach(button=>button.addEventListener("click",()=>virtualRenderWizardStep(Number(button.dataset.editReviewStep))));}

function virtualFilterExamCards(){
  const host=document.querySelector("#virtual-exam-directory");if(!host)return;
  const query=(document.querySelector("#virtual-exam-search")?.value||"").trim().toLocaleLowerCase("es"),state=document.querySelector("#virtual-exam-status-filter")?.value||"all",sort=document.querySelector("#virtual-exam-sort")?.value||"date";
  virtualExamDirectoryState={...virtualExamDirectoryState,query,state,sort,page:query!==virtualExamDirectoryState.query||state!==virtualExamDirectoryState.state||sort!==virtualExamDirectoryState.sort?1:virtualExamDirectoryState.page};
  const tbody=host.querySelector(".virtual-admin-table tbody");if(!tbody)return;
  const all=[...tbody.querySelectorAll("[data-exam-card]")],visible=all.filter(row=>(state==="all"||row.dataset.state===state)&&row.dataset.search.includes(query));
  visible.sort((a,b)=>{const examA=virtualTeacherExams.find(item=>item.id===a.dataset.examId),examB=virtualTeacherExams.find(item=>item.id===b.dataset.examId);if(sort==="name")return examA.title.localeCompare(examB.title,"es");if(sort==="name-desc")return examB.title.localeCompare(examA.title,"es");const delta=new Date(examB.published_at||examB.created_at)-new Date(examA.published_at||examA.created_at);return sort==="oldest"?-delta:delta;});
  const pages=Math.max(1,Math.ceil(visible.length/virtualExamDirectoryState.pageSize));virtualExamDirectoryState.page=Math.min(virtualExamDirectoryState.page,pages);const start=(virtualExamDirectoryState.page-1)*virtualExamDirectoryState.pageSize,end=start+virtualExamDirectoryState.pageSize;
  all.forEach(row=>{row.hidden=true;});visible.slice(start,end).forEach(row=>{row.hidden=false;tbody.append(row);});
  const summary=host.querySelector("[data-exam-page-summary]");if(summary)summary.textContent=visible.length?`Mostrando ${start+1}–${Math.min(end,visible.length)} de ${visible.length} exámenes`:`No hay exámenes que coincidan con la búsqueda.`;
  const previous=host.querySelector('[data-exam-page="prev"]'),next=host.querySelector('[data-exam-page="next"]');if(previous)previous.disabled=virtualExamDirectoryState.page<=1;if(next)next.disabled=virtualExamDirectoryState.page>=pages;
}

async function virtualEditExam(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  try{
    const {data:activeAttempts,error:attemptError}=await sb.from("teacher_virtual_exam_results").select("id").eq("exam_id",examId).eq("status","active").limit(1);if(attemptError)throw attemptError;if(activeAttempts?.length){virtualShowTeacherToast("Un estudiante está realizando este examen. Podrás editarlo cuando termine el intento activo.","warning");return;}
    const [{data:key,error:keyError},{data:assigned,error:assignedError}]=await Promise.all([sb.from("virtual_exam_answer_keys").select("answers").eq("exam_id",examId).single(),sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId)]);if(keyError)throw keyError;if(assignedError)throw assignedError;
    const {data:detail,error:detailError}=await sb.from("virtual_exams").select("*").eq("id",examId).single();if(detailError)throw detailError;
    virtualOpenCreateExam();const page=document.querySelector("#virtual-exam-editor-page"),form=page.querySelector("#virtual-exam-create-form");virtualExamEditingId=examId;virtualExamDraftPdfPath=detail.pdf_path;page.querySelector("#virtual-editor-title").textContent="Editar examen";
    for(const name of ["title","description","question_count","option_count","duration_minutes","attempts_allowed","points_correct","points_incorrect","points_blank","grade_scale","grade_decimals"])form.elements[name].value=detail[name]??"";
    for(const name of ["opens_at","closes_at"])form.elements[name].value=detail[name]?new Date(new Date(detail[name]).getTime()-new Date(detail[name]).getTimezoneOffset()*60000).toISOString().slice(0,16):"";
    for(const name of ["publish_results","show_answer_key","allow_download_before","allow_download_during","allow_download_after","require_fullscreen","end_on_tab_change","end_on_focus_loss","end_on_fullscreen_exit"])form.elements[name].checked=Boolean(detail[name]);
    virtualExamPdfExists=await virtualCheckPdfExists(detail.pdf_path);page.querySelector("#virtual-pdf-file-name").textContent=virtualExamPdfExists?"Documento PDF guardado":"El PDF no está en almacenamiento; vuelve a cargarlo";page.querySelector("#virtual-answer-key").value=(key.answers||[]).map((answer,index)=>answer===null?"":`${index+1}. ${String.fromCharCode(65+answer)}`).filter(Boolean).join("\n");virtualRenderAssignees((assigned||[]).map(row=>row.student_id));virtualValidateAndPreviewKey(page);
  }catch(error){console.error("Abrir examen para editar:",error);virtualShowTeacherToast(`No se pudo abrir el examen. ${virtualExamOperationError(error)}`,"error");}
}

function virtualResetExamForm(){const form=document.querySelector("#virtual-exam-editor-page #virtual-exam-create-form");if(!form)return;form.reset();form.elements.question_count.value=20;form.elements.duration_minutes.value=60;form.elements.attempts_allowed.value=1;form.elements.points_correct.value=1;form.elements.grade_scale.value=20;form.elements.allow_download_after.checked=true;form.elements.end_on_tab_change.checked=true;form.querySelector("#virtual-answer-key").value="";virtualRenderAssignees();}

async function virtualDuplicateExam(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  try{const [{data:key,error:keyError},{data:assigned,error:assignedError},{data:blob,error:pdfError},{data:detail,error:detailError}]=await Promise.all([sb.from("virtual_exam_answer_keys").select("answers").eq("exam_id",examId).single(),sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId),sb.storage.from(VIRTUAL_EXAM_BUCKET).download(exam.pdf_path),sb.from("virtual_exams").select("*").eq("id",examId).single()]);if(keyError)throw keyError;if(assignedError)throw assignedError;if(pdfError)throw pdfError;if(detailError)throw detailError;
    const file=new File([blob],`${exam.title}.pdf`,{type:"application/pdf"}),form=virtualOpenCreateExam(),page=document.querySelector("#virtual-exam-editor-page");for(const name of ["title","description","question_count","option_count","duration_minutes","attempts_allowed"])form.elements[name].value=name==="title"?`${exam.title} (copia)`:exam[name]??"";for(const name of ["points_correct","points_incorrect","points_blank","grade_scale","grade_decimals"])form.elements[name].value=detail[name];for(const name of ["publish_results","show_answer_key","allow_download_before","allow_download_during","allow_download_after","require_fullscreen","end_on_tab_change","end_on_focus_loss","end_on_fullscreen_exit"])form.elements[name].checked=Boolean(detail[name]);const transfer=new DataTransfer();transfer.items.add(file);form.elements.pdf.files=transfer.files;page.querySelector("#virtual-pdf-file-name").textContent=`${file.name} · ${(file.size/1024/1024).toFixed(1)} MB`;page.querySelector("#virtual-answer-key").value=(key.answers||[]).map((answer,index)=>`${index+1}. ${String.fromCharCode(65+answer)}`).join("\n");virtualRenderAssignees((assigned||[]).map(row=>row.student_id));virtualValidateAndPreviewKey(page);
    virtualShowTeacherToast("Copia preparada. Revisa y guarda el borrador para crear el examen duplicado.","info");
  }catch(error){console.error("Duplicar examen:",error);virtualShowTeacherToast(`No se pudo duplicar el examen. ${virtualExamOperationError(error)}`,"error");}
}

function virtualOpenExamActionMenu(trigger){
  document.querySelector("#virtual-exam-action-menu")?.remove();const examId=trigger.dataset.examMenuToggle,exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  const published=exam.published&&!exam.archived,archived=exam.archived;
  const actions=published?[["edit","Editar examen","edit"],["results","Resultados","results"],["students","Administrar estudiantes","users"],["duplicate","Duplicar examen","copy"],["archive","Archivar examen","archive"]]:archived?[["restore","Restaurar examen","archive"]]:[["edit","Editar examen","edit"],["duplicate","Duplicar examen","copy"],["publish","Publicar examen","results"]];
  const menu=document.createElement("div");menu.id="virtual-exam-action-menu";menu.className="virtual-action-portal";menu.setAttribute("role","menu");menu.setAttribute("aria-label",`Acciones para ${exam.title}`);
  menu.innerHTML=`${actions.map(([action,label,icon])=>`<button type="button" role="menuitem" data-menu-action="${action}">${virtualAdminIcon(icon)}<span>${label}</span></button>`).join("")}<button class="destructive" type="button" role="menuitem" data-menu-action="delete">${virtualAdminIcon("trash")}<span>Eliminar examen</span></button>`;
  document.body.append(menu);trigger.setAttribute("aria-expanded","true");
  const place=()=>{const rect=trigger.getBoundingClientRect(),box=menu.getBoundingClientRect(),pad=8;let left=Math.min(Math.max(pad,rect.right-box.width),innerWidth-box.width-pad),top=rect.bottom+6;if(top+box.height>innerHeight-pad&&rect.top-box.height-6>=pad)top=rect.top-box.height-6;menu.style.left=`${left}px`;menu.style.top=`${Math.max(pad,top)}px`;};place();
  const close=({restoreFocus=false}={})=>{menu.remove();trigger.setAttribute("aria-expanded","false");document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",keys,true);if(restoreFocus)trigger.focus();};
  const outside=event=>{if(!menu.contains(event.target)&&!trigger.contains(event.target))close();};
  const keys=event=>{const buttons=[...menu.querySelectorAll('[role="menuitem"]')],index=buttons.indexOf(document.activeElement);if(event.key==="Escape"){event.preventDefault();close({restoreFocus:true});}else if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();buttons[(index+(event.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length].focus();}else if(event.key==="Home"||event.key==="End"){event.preventDefault();buttons[event.key==="Home"?0:buttons.length-1].focus();}};
  document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",keys,true);menu.addEventListener("click",event=>{const button=event.target.closest("[data-menu-action]");if(!button)return;const action=button.dataset.menuAction;close();if(action==="edit")void virtualEditExam(examId);if(action==="results")virtualOpenExamResults(examId);if(action==="students")void virtualOpenStudentManager(examId);if(action==="duplicate")void virtualDuplicateExam(examId);if(action==="archive")void virtualArchiveExam(examId,true);if(action==="restore")void virtualArchiveExam(examId,false);if(action==="publish")void virtualEditExam(examId).then(()=>{if(!document.querySelector("#virtual-exam-editor-page")?.classList.contains("hidden"))virtualRenderWizardStep(6);});if(action==="delete")void virtualDeleteExam(examId);});
  menu.querySelector("[role=menuitem]")?.focus();
  window.addEventListener("resize",place,{once:true});window.addEventListener("scroll",()=>close(),{once:true,capture:true});
}

async function virtualOpenStudentManager(examId){
  const exam=virtualTeacherExams.find(item=>item.id===examId);if(!exam)return;
  try{const {data:assigned,error}=await sb.from("virtual_exam_assignments").select("student_id").eq("exam_id",examId);if(error)throw error;document.querySelector("#virtual-assignment-dialog")?.remove();
    const dialog=document.createElement("dialog");dialog.id="virtual-assignment-dialog";dialog.className="virtual-assignment-dialog";const selected=new Set((assigned||[]).map(row=>row.student_id));
    dialog.innerHTML=`<form method="dialog" id="virtual-assignment-form"><header><div><span class="eyebrow">PARTICIPANTES</span><h2>Administrar estudiantes</h2><p>${esc(exam.title)}</p></div><button class="icon-btn" value="cancel" aria-label="Cerrar">×</button></header><label class="virtual-assignee-all"><input type="checkbox" id="virtual-assignment-all"> Seleccionar todos</label><div class="virtual-assignment-list">${studentProfiles.filter(profile=>profile.role==="student").map(profile=>`<label><input type="checkbox" name="student" value="${esc(profile.id)}" ${selected.has(profile.id)?"checked":""}><span>${esc(profile.full_name||profile.email||"Estudiante")}</span><small>${esc(profile.email||"")}</small></label>`).join("")}</div><p class="virtual-form-status" id="virtual-assignment-status" role="status"></p><footer><button class="btn secondary" value="cancel">Cancelar</button><button class="btn primary" id="virtual-assignment-save" type="button">Guardar participantes</button></footer></form>`;
    document.body.append(dialog);dialog.showModal();dialog.querySelector("#virtual-assignment-all").addEventListener("change",event=>dialog.querySelectorAll('[name="student"]').forEach(input=>input.checked=event.target.checked));
    dialog.querySelector("#virtual-assignment-save").addEventListener("click",async()=>{const button=dialog.querySelector("#virtual-assignment-save"),ids=[...dialog.querySelectorAll('[name="student"]:checked')].map(input=>input.value);if(!ids.length){virtualSetStatus("#virtual-assignment-status","Selecciona al menos un estudiante.","error");return;}button.disabled=true;try{const {error:saveError}=await sb.rpc("set_independent_virtual_exam_assignments",{target_exam_id:examId,assigned_students:ids});if(saveError)throw saveError;dialog.close();await virtualLoadTeacherExams();virtualShowTeacherToast("Participantes actualizados.");}catch(saveError){console.error("Guardar participantes:",saveError);virtualSetStatus("#virtual-assignment-status",virtualExamOperationError(saveError),"error");button.disabled=false;}});
  }catch(error){console.error("Cargar participantes del examen:",error);virtualShowTeacherToast(`No se pudieron cargar los participantes. ${virtualExamOperationError(error)}`,"error");}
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
  const fileName=String(file.name||"archivo").toLowerCase(),isPdf=file.type==="application/pdf"||fileName.endsWith(".pdf"),isImage=/image\/(png|jpeg|webp)/.test(file.type)||/\.(png|jpe?g|webp)$/.test(fileName);
  virtualSetStatus(status,`Leyendo «${file.name}»…`,"loading");
  try {
    let text = "";
    if (isPdf) {
      const pdfjs = await virtualLoadScript("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js","pdfjsLib");
      pdfjs.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
      const documentPdf=await pdfjs.getDocument({data:await file.arrayBuffer()}).promise;
      const pages=[],pagesForOcr=[];
      for(let pageNumber=1;pageNumber<=Math.min(documentPdf.numPages,30);pageNumber++){
        const page=await documentPdf.getPage(pageNumber); const content=await page.getTextContent();
        const pageText=content.items.map(item=>item.str).join(" ");pages.push(pageText);
        if(!virtualLooseKeyMap(pageText,questionCount,optionCount).size)pagesForOcr.push({page,pageNumber});
      }
      text=pages.join("\n");
      if(pagesForOcr.length){
        const ocrPages=pagesForOcr.slice(0,10);virtualSetStatus(status,`Buscando respuestas escaneadas en «${file.name}»…`,"loading");
        const tesseract=await virtualLoadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js","Tesseract");
        for(const {page,pageNumber} of ocrPages){
          virtualSetStatus(status,`Leyendo página ${pageNumber} de ${documentPdf.numPages}…`,"loading");
          const viewport=page.getViewport({scale:2}),canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
          await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
          const recognized=await tesseract.recognize(canvas,"eng");text+=`\n${recognized.data.text||""}`;canvas.width=0;canvas.height=0;
        }
      }
    } else if (isImage) {
      const tesseract=await virtualLoadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js","Tesseract");
      const recognized=await tesseract.recognize(file,"eng"); text=recognized.data.text || "";
    } else throw new Error("Selecciona un PDF, PNG, JPG o WebP.");
    const detected=virtualLooseKeyMap(text,questionCount,optionCount),entries=[...detected].sort((a,b)=>a[0]-b[0]);
    if(entries.length){
      target.value=entries.map(([question,answer])=>`${question}. ${String.fromCharCode(65+answer)}`).join("\n");target.dispatchEvent(new Event("input",{bubbles:true}));
      const parsed=virtualParseKey(target.value,questionCount,optionCount),message=parsed.error?`Se detectaron ${entries.length} de ${questionCount} respuestas en «${file.name}». Revisa las pendientes en la tabla.`:`Se importaron ${entries.length} respuestas desde «${file.name}». Revisa la clave antes de continuar.`;
      return {updated:true,message,state:parsed.error?"warning":"success"};
    }
    const extracted=text.trim();
    if(extracted){target.value=extracted.slice(0,6000);target.dispatchEvent(new Event("input",{bubbles:true}));return {updated:true,message:`No se reconocieron alternativas en «${file.name}». El texto detectado quedó disponible para corregirlo manualmente.`,state:"warning"};}
    return {updated:false,message:`No se pudo leer contenido de «${file.name}». Prueba con una imagen más nítida o ingresa la clave manualmente.`,state:"error"};
  }catch(error){return {updated:false,message:`No se pudo leer «${file.name}»: ${error.message||"revisa el archivo y tu conexión"}`,state:"error"};}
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
    virtualSetStatus(status,publish?"Guardando y preparando la publicación…":"Guardando borrador…","loading");
    const parsedAnswers=key.error?virtualLooseKeyArray(page.querySelector("#virtual-answer-key").value,qCount,oCount):key.answers;
    const {data,error}=await sb.rpc("save_independent_virtual_exam_draft",{target_exam_id:virtualExamEditingId||null,exam_changes:settings,pdf_path:virtualExamDraftPdfPath||null,assigned_students:studentIds,answer_key:parsedAnswers,verify_for_publish:Boolean(publish)});if(error)throw error;
    const examId=data;
    if(file){virtualSetStatus(page.querySelector("#virtual-exam-upload-status"),"Subiendo el PDF…","loading");const {error:uploadError}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).upload(virtualExamDraftPdfPath,file,{contentType:"application/pdf",upsert:Boolean(virtualExamEditingId)});if(uploadError)throw uploadError;virtualExamPdfExists=true;}
    if(publish){const {error:publishError}=await sb.rpc("publish_virtual_exam",{target_exam_id:examId});if(publishError)throw publishError;}
    virtualSetStatus("#virtual-exam-list-status",publish?"Examen publicado y asignado correctamente.":"Borrador guardado correctamente.","success");virtualShowTeacherToast(publish?"Examen publicado y asignado correctamente.":"Borrador guardado correctamente.");virtualExamEditingId="";virtualExamTeacherPage="list";virtualShowExamList();await virtualLoadTeacherExams();
  }catch(error){console.error("Guardar examen virtual:",error);virtualSetStatus(status,`No se pudo ${publish?"publicar":"guardar"} el examen. ${virtualExamOperationError(error)}`,"error");}
  finally{buttons.forEach(button=>button.disabled=false);}
}

async function virtualExportTeacherResults(attempts) {
  const rows=[["Estudiante","Examen","Intento","Estado","Correctas","Incorrectas","En blanco","Puntaje","Nota","Motivo","Inicio","Finalización"],...attempts.map(a=>[studentProfiles.find(p=>p.id===a.student_id)?.full_name || "Alumno",virtualTeacherExams.find(e=>e.id===a.exam_id)?.title || "",a.attempt_number,virtualExamStatusLabel(a.status),a.correct_count??"",a.incorrect_count??"",a.blank_count??"",a.points_earned??"",a.grade??"",a.completion_reason?virtualExamCompletionLabel(a.completion_reason):"",a.started_at||"",a.finished_at||""] )];
  try{const xlsx=await virtualLoadScript("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js","XLSX");const book=xlsx.utils.book_new();xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet(rows),"Resultados");xlsx.writeFile(book,"resultados-examenes.xlsx");return;}catch(error){console.warn("Excel no disponible, se exportará CSV.",error);}
  const csv="\uFEFF"+rows.map(row=>row.map(value=>`"${String(value).replaceAll('"','""')}"`).join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8"}); const url=URL.createObjectURL(blob); const a=document.createElement("a");a.href=url;a.download="resultados-examenes.csv";a.click();URL.revokeObjectURL(url);
}

async function renderVirtualExamStudentPage() {
  const root=document.querySelector("#student-virtual-exams");
  if(!root||currentUser?.role!=="student"||!sb)return;
  const viewVersion=++virtualStudentExamViewVersion;
  virtualStudentExamInfoId=null;
  const scrollY=virtualStudentExamReturnScrollY??window.scrollY??0;
  virtualStudentExamReturnScrollY=null;
  if(virtualStudentExamRefreshTimer){clearInterval(virtualStudentExamRefreshTimer);virtualStudentExamRefreshTimer=null;}
  const search=root.querySelector("[data-virtual-exam-search]")?.value||"";
  if(!root.querySelector(".virtual-student-exam-page"))root.innerHTML=`<div class="virtual-student-exam-page"><header class="virtual-student-heading"><div><span class="eyebrow">EVALUACIONES</span><h2>Mis exámenes</h2><p>Consulta tus evaluaciones y resultados.</p></div></header><p class="virtual-loading">Cargando tus exámenes…</p></div>`;
  try{
    const [{data:exams,error:examError},{data:attempts,error:attemptError}]=await Promise.all([
      sb.from("student_virtual_exam_catalog").select("id,title,description,question_count,option_count,duration_minutes,opens_at,closes_at,attempts_allowed,allowed_attempts,grade_scale,grade_decimals,points_correct,points_incorrect,points_blank,publish_results,allow_download_before,allow_download_during,allow_download_after,require_fullscreen,end_on_tab_change,end_on_focus_loss,end_on_fullscreen_exit,pdf_path,published").order("opens_at",{ascending:true,nullsFirst:true}),
      virtualFetchStudentExamHistory()
    ]);
    if(viewVersion!==virtualStudentExamViewVersion)return;
    if(examError)throw examError;if(attemptError)throw attemptError;
    virtualStudentExams=exams||[];virtualStudentAttempts=attempts||[];
    virtualAppendStudentGrades(virtualStudentAttempts);
    if(virtualRestoreLastExamResult())return;
    renderCalendar("student");
    const now=Date.now();
    const grouped={available:[],scheduled:[],progress:[],finished:[]};
    virtualStudentExams.forEach(exam=>{
      const mine=virtualStudentAttempts.filter(a=>a.exam_id===exam.id);const active=mine.find(a=>a.status==="active"&&(!a.expires_at||new Date(a.expires_at).getTime()>now));const done=mine.filter(a=>a.status!=="active");const expired=mine.find(a=>a.status==="active"&&a.expires_at&&new Date(a.expires_at).getTime()<=now);
      const resultAttempt=done.slice().sort((a,b)=>(Date.parse(b.finished_at)||Date.parse(b.started_at)||0)-(Date.parse(a.finished_at)||Date.parse(a.started_at)||0))[0]||null;
      if(active)grouped.progress.push({exam,attempt:active,resultAttempt});
      else if(expired)grouped.finished.push({exam,attempt:expired,expired:true,resultAttempt});
      else if(done.length>=Number(exam.allowed_attempts||exam.attempts_allowed))grouped.finished.push({exam,attempt:done[0],resultAttempt});
      else if(exam.opens_at&&new Date(exam.opens_at).getTime()>now)grouped.scheduled.push({exam,resultAttempt});
      else if(exam.closes_at&&new Date(exam.closes_at).getTime()<=now)grouped.finished.push({exam,attempt:done[0]||null,resultAttempt});
      else grouped.available.push({exam,resultAttempt});
    });
    const page=root.querySelector(".virtual-student-exam-page")||root;const counts={all:virtualStudentExams.length,available:grouped.available.length,scheduled:grouped.scheduled.length,progress:grouped.progress.length,finished:grouped.finished.length};
    page.innerHTML=`<header class="virtual-student-heading"><div><span class="eyebrow">EVALUACIONES</span><h2>Mis exámenes</h2><p>Consulta tus evaluaciones y resultados.</p></div><label class="virtual-student-search"><span aria-hidden="true">⌕</span><input data-virtual-exam-search type="search" placeholder="Buscar examen" aria-label="Buscar examen" value="${esc(search)}"></label></header><section class="virtual-student-metrics" aria-label="Resumen de exámenes"><article><span>Disponibles</span><strong>${counts.available}</strong></article><article><span>En progreso</span><strong>${counts.progress}</strong></article><article><span>Finalizados</span><strong>${counts.finished}</strong></article></section><nav class="virtual-student-filters" role="group" aria-label="Filtrar exámenes">${[["all","Todos"],["available","Disponibles"],["scheduled","Programados"],["progress","En progreso"],["finished","Finalizados"]].map(([key,label])=>`<button type="button" aria-pressed="${virtualStudentExamFilter===key}" class="${virtualStudentExamFilter===key?"active":""}" data-exam-filter="${key}">${label}<span>${counts[key]}</span></button>`).join("")}</nav>${virtualStudentExams.length?`<div class="virtual-student-exam-grid">${[...grouped.available.map(item=>({...item,key:"available"})),...grouped.scheduled.map(item=>({...item,key:"scheduled"})),...grouped.progress.map(item=>({...item,key:"progress"})),...grouped.finished.map(item=>({...item,key:"finished"}))].map(item=>virtualStudentCard(item.exam,item.attempt,item.key,item.expired,item.resultAttempt)).join("")}</div>`:`<div class="virtual-student-empty"><span aria-hidden="true">▤</span><h3>Aún no tienes exámenes asignados</h3><p>Cuando un profesor te asigne una evaluación, aparecerá aquí.</p></div>`}<p class="virtual-student-sync" role="status">Se actualiza automáticamente</p>`;
    if(Number.isFinite(scrollY))requestAnimationFrame(()=>window.scrollTo(0,scrollY));
    root.querySelectorAll("[data-virtual-info]").forEach(button=>button.addEventListener("click",()=>{
      const examId=button.dataset.virtualInfo;
      const resultAttempt=button.closest(".virtual-student-exam-card")?.dataset.status==="finished"?virtualStudentAttempts.find(item=>item.exam_id===examId&&item.status!=="active"):null;
      const exam=virtualStudentExams.find(item=>item.id===examId);
      if(resultAttempt&&exam){virtualPersistLastExamResult(resultAttempt);virtualRenderStandaloneExamResult(exam,resultAttempt);return;}
      void renderVirtualExamInfoPage(examId);
    }));
    root.querySelectorAll("[data-virtual-results]").forEach(button=>button.addEventListener("click",()=>virtualOpenStudentExamResults(button.dataset.virtualResults,button.dataset.resultAttempt)));
    root.querySelectorAll("[data-virtual-pdf]").forEach(button=>button.addEventListener("click",()=>virtualDownloadExamPdf(button.dataset.virtualPdf,button.dataset.phase)));
    root.querySelectorAll("[data-virtual-review]").forEach(button=>button.addEventListener("click",()=>virtualShowStudentReview(button.dataset.virtualReview,button)));
    root.querySelectorAll("[data-virtual-exam-search]").forEach(input=>input.addEventListener("input",virtualApplyStudentExamFilters));
    root.querySelectorAll("[data-exam-filter]").forEach(button=>button.addEventListener("click",()=>{virtualStudentExamFilter=button.dataset.examFilter;root.querySelectorAll("[data-exam-filter]").forEach(tab=>{const selected=tab===button;tab.classList.toggle("active",selected);tab.setAttribute("aria-pressed",String(selected));});virtualApplyStudentExamFilters();}));
    virtualApplyStudentExamFilters();
    virtualStudentExamRefreshTimer=setInterval(()=>{if(!document.hidden&&!activeVirtualExam&&!virtualStudentExamInfoId&&!virtualStudentExamRefreshBusy&&document.querySelector("#student-exams.active")){virtualStudentExamRefreshBusy=true;renderVirtualExamStudentPage().finally(()=>{virtualStudentExamRefreshBusy=false;});}},45000);
  }catch(error){if(viewVersion!==virtualStudentExamViewVersion)return;console.error("Exámenes asignados:",error);const page=root.querySelector(".virtual-student-exam-page")||root;page.innerHTML=`<div class="virtual-empty virtual-error"><strong>No se pudieron cargar tus exámenes</strong><p>${esc(translateError(error))}</p><button class="btn secondary" type="button" onclick="renderVirtualExamStudentPage()">Reintentar</button></div>`;}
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
  try{
    const pointer=JSON.parse(sessionStorage.getItem(VIRTUAL_EXAM_SESSION_PREFIX+examId)||"null");
    if(!pointer?.attemptId)return pointer;
    const attemptState=JSON.parse(sessionStorage.getItem(VIRTUAL_EXAM_ATTEMPT_SESSION_PREFIX+pointer.attemptId)||"null");
    return attemptState?.attemptId===pointer.attemptId?attemptState:pointer;
  }catch{return null;}
}

function virtualPersistStudentSessionState(examId,state){
  if(state?.attemptId){sessionStorage.setItem(VIRTUAL_EXAM_ATTEMPT_SESSION_PREFIX+state.attemptId,JSON.stringify(state));sessionStorage.setItem(VIRTUAL_EXAM_SESSION_PREFIX+examId,JSON.stringify({attemptId:state.attemptId}));return;}
  sessionStorage.setItem(VIRTUAL_EXAM_SESSION_PREFIX+examId,JSON.stringify({sessionToken:state?.sessionToken}));
}

function virtualClearStudentSessionState(examId,attemptId){
  try{
    const key=VIRTUAL_EXAM_SESSION_PREFIX+examId,pointer=JSON.parse(sessionStorage.getItem(key)||"null");
    if(!attemptId||!pointer?.attemptId||pointer.attemptId===attemptId)sessionStorage.removeItem(key);
    if(attemptId)sessionStorage.removeItem(VIRTUAL_EXAM_ATTEMPT_SESSION_PREFIX+attemptId);
  }catch{if(attemptId)sessionStorage.removeItem(VIRTUAL_EXAM_ATTEMPT_SESSION_PREFIX+attemptId);}
}

function virtualMonotonicNow(){
  return typeof performance!=="undefined"&&typeof performance.now==="function"?performance.now():Date.now();
}

function virtualSyncServerClock(serverNow,roundTripMs=0,attemptId=activeVirtualExam?.attempt?.attempt_id||null){
  const serverTime=Date.parse(serverNow);if(!Number.isFinite(serverTime))return false;
  const monotonicTime=virtualMonotonicNow(),networkAdjustment=Math.max(0,Number(roundTripMs)||0)/2;
  virtualServerOffset=serverTime-Date.now();virtualServerClock={attemptId:String(attemptId||""),serverTime:serverTime+networkAdjustment,monotonicTime};return true;
}

function virtualEstimatedServerTime(attemptId){
  if(virtualServerClock.attemptId===String(attemptId||"")&&virtualServerClock.serverTime>0)return virtualServerClock.serverTime+Math.max(0,virtualMonotonicNow()-virtualServerClock.monotonicTime);
  return Date.now()+virtualServerOffset;
}

function virtualRemainingAttemptSeconds(attempt){
  const expiresAt=Date.parse(attempt?.expires_at);return Number.isFinite(expiresAt)?Math.max(0,Math.ceil((expiresAt-virtualEstimatedServerTime(attempt?.attempt_id))/1000)):0;
}

function virtualStopAttemptIntervals(){
  if(virtualTimer!==null)clearInterval(virtualTimer);if(virtualHeartbeat!==null)clearInterval(virtualHeartbeat);
  virtualTimer=null;virtualHeartbeat=null;virtualExamTick=null;
}

function virtualStartAttemptCountdown(attempt){
  virtualStopAttemptIntervals();
  const attemptId=String(attempt?.attempt_id||"");
  virtualExamTick=async()=>{
    if(!attemptId||!activeVirtualExam||String(activeVirtualExam.attempt.attempt_id)!==attemptId||virtualExamFinishBusy)return;
    const seconds=virtualRemainingAttemptSeconds(attempt),minutes=Math.floor(seconds/60),clock=document.querySelector("#virtual-exam-clock"),clockCard=clock?.closest(".virtual-exam-clock");if(!clock)return;
    clock.textContent=`${String(Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;
    clock.classList.toggle("warning",seconds<=600&&seconds>300);clock.classList.toggle("danger",seconds<=300);clockCard?.classList.toggle("warning",seconds<=600&&seconds>300);clockCard?.classList.toggle("danger",seconds<=300);
    if(seconds===0)await virtualFinishStudentExam("timed_out","Tiempo agotado");
  };
  virtualTimer=setInterval(virtualExamTick,1000);void virtualExamTick();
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
function virtualStudentAttemptNumber(attempt){const number=Number(attempt?.attempt_number);return Number.isInteger(number)&&number>0?number:null;}
function virtualNormalizeStudentAttemptResult(exam,result,attempts=virtualStudentAttempts){
  const resultId=virtualStudentAttemptId(result),resultExamId=result.exam_id||exam?.id;
  const existing=(attempts||[]).find(attempt=>attempt.exam_id===resultExamId&&virtualStudentAttemptId(attempt)===resultId);
  const resolvedAttemptNumber=virtualStudentAttemptNumber(result)??virtualStudentAttemptNumber(existing);
  return {...(existing||{}),...result,id:resultId,attempt_id:resultId,exam_id:resultExamId,attempt_number:resolvedAttemptNumber};
}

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

function virtualRetryAttemptAvailability(eligibility){
  const remaining=Number(eligibility?.attempts_remaining),hasRemaining=Number.isInteger(remaining)&&remaining>=0;
  return {remaining:hasRemaining?remaining:null,canRetry:eligibility?.allowed===true&&eligibility?.active_attempt!==true&&hasRemaining&&remaining>0};
}

function virtualRenderAttemptRanking(attempts,selectedId,gradeScale){
  const ranking=virtualStudentAttemptRank(attempts),positionById=new Map(ranking.graded.map((attempt,index)=>[virtualStudentAttemptId(attempt),index+1]));
  if(!ranking.ordered.length)return `<p class="virtual-attempt-empty">Todavía no hay intentos finalizados.</p>`;
  return ranking.ordered.map(attempt=>{
    const id=virtualStudentAttemptId(attempt),position=positionById.get(id),selected=id===String(selectedId),published=virtualStudentAttemptHasPublishedScore(attempt),elapsed=virtualFormatExamElapsedTime(virtualStudentAttemptElapsed(attempt));
    const medal=position===1?`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8l-1 6 4 3-2 8H7l-2-8 4-3-1-6Z"/><path d="M9 3 8 9m7-6 1 6M9 16h6"/></svg>`:position&&position<=3?`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="14" r="7"/><path d="m8 8-2-5 5 2m5 3 2-5-5 2M10 14l1.4 1.4L14.5 12"/></svg>`:"";
    const medalClass=position===1?"gold":position===2?"silver":position===3?"bronze":"";
    const score=published?`${esc(attempt.grade)}${gradeScale!==null&&gradeScale!==undefined?` / ${esc(gradeScale)}`:""}`:"Pendiente";
    const icon=position===1?`<span class="virtual-attempt-best-label">Mejor puntaje</span>`:"";
    const attemptNumber=virtualStudentAttemptNumber(attempt);
    return `<button class="virtual-attempt-ranking-row${selected?" is-selected":""}" type="button" data-select-attempt="${esc(id)}" aria-pressed="${selected}" aria-label="Seleccionar intento ${attemptNumber??"sin número registrado"}, posición ${position||"sin puntaje"}, ${score}, tiempo ${elapsed}"><span class="virtual-attempt-position ${medalClass}">${position?`${medal}<strong>${position}</strong>`:"—"}</span><span class="virtual-attempt-entry"><strong>Intento ${attemptNumber??"sin número registrado"}</strong>${icon}</span><span class="virtual-attempt-time">${elapsed}</span><span class="virtual-attempt-score${published?"":" is-pending"}">${score}</span><svg class="virtual-attempt-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>`;
  }).join("");
}

function virtualRenderAttemptDetail(exam,result){
  const published=virtualStudentAttemptHasPublishedScore(result),gradeScale=exam?.grade_scale,elapsed=virtualFormatExamElapsedTime(virtualStudentAttemptElapsed(result));
  const grade=published?`${esc(result.grade)}${gradeScale!==null&&gradeScale!==undefined?`<span> / ${esc(gradeScale)}</span>`:""}`:"Pendiente";
  const answerValue=(key,alias)=>{const value=result[key]??result[alias];return published&&value!==null&&value!==undefined?esc(value):"—";};
  const completion=result.completion_reason?virtualExamCompletionLabel(result.completion_reason):"No disponible";
  const showReason=result.completion_reason&&!/^(entregado voluntariamente|finalizado)$/i.test(completion);
  const attemptId=virtualStudentAttemptId(result),showAnswerKey=published&&(result.show_answer_key??exam?.show_answer_key)===true;
  const attemptNumber=virtualStudentAttemptNumber(result);
  return `<article class="virtual-attempt-detail" aria-labelledby="virtual-attempt-detail-title"><header><h2 id="virtual-attempt-detail-title">Resultado del intento <span>${attemptNumber===null?"Número no registrado":esc(attemptNumber)}</span></h2></header><section class="virtual-attempt-detail-score" aria-label="Puntaje obtenido"><small>Puntaje obtenido</small><strong>${grade}</strong>${published?"":`<p role="status">El puntaje se mostrará cuando sea publicado por el profesor.</p>`}</section><section class="virtual-attempt-answer-counts" aria-label="Resumen de respuestas"><div class="correct"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/><circle cx="12" cy="12" r="9"/></svg><span><strong>${answerValue("correct_count","correct")}</strong><small>Correctas</small></span></div><div class="incorrect"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 8 8 8m0-8-8 8"/><circle cx="12" cy="12" r="9"/></svg><span><strong>${answerValue("incorrect_count","incorrect")}</strong><small>Incorrectas</small></span></div><div class="blank"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 12h8"/><circle cx="12" cy="12" r="9"/></svg><span><strong>${answerValue("blank_count","blank")}</strong><small>En blanco</small></span></div></section><dl class="virtual-attempt-detail-meta"><div><dt><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>Tiempo empleado</dt><dd>${elapsed}</dd></div><div><dt><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>Finalizado</dt><dd>${esc(result.finished_at?virtualInfoDate(result.finished_at):"No disponible")}</dd></div>${showReason?`<div><dt><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/></svg>Motivo</dt><dd>${esc(completion)}</dd></div>`:""}</dl><div class="virtual-attempt-detail-actions">${exam?.allow_download_after===true?`<button class="btn secondary result-action-download" data-virtual-pdf="${esc(exam.id)}" data-phase="after" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/></svg><span>Descargar PDF</span></button>`:""}<div class="virtual-retry-action"><button class="btn virtual-retry-button" data-virtual-retry="${esc(exam?.id||result.exam_id||"")}" type="button" aria-describedby="virtual-retry-status" disabled aria-busy="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M20 12a8 8 0 0 0-14.9-4M4 12a8 8 0 0 0 14.9 4"/></svg><span>Realizar otro intento</span><svg class="virtual-retry-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></button><small id="virtual-retry-status" class="virtual-retry-status" role="status" aria-live="polite">Verificando disponibilidad…</small></div><div data-review-container><button class="btn secondary result-action-review" data-virtual-review="${esc(attemptId)}" data-exam-title="${esc(exam?.title||result.exam_title||"Examen")}" data-attempt-number="${attemptNumber??""}" data-question-count="${Number(result.question_count??exam?.question_count)||0}" data-show-key="${showAnswerKey}" type="button" aria-haspopup="dialog" aria-controls="virtual-review-modal"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><span>Ver respuestas</span></button></div></div></article>`;
}

function virtualRetryAvailabilityMessage(eligibility,availability){
  if(eligibility?.reason==="attempts_exhausted"||availability.remaining===0)return "Alcanzaste el límite permitido de intentos.";
  if(eligibility?.active_attempt||eligibility?.reason==="session_required"||eligibility?.reason==="concurrent_session")return "Ya existe un intento activo para este examen.";
  if(eligibility?.reason==="scheduled")return `Este examen estará disponible ${eligibility.available_at?`el ${virtualInfoDate(eligibility.available_at)}`:"más adelante"}.`;
  if(eligibility?.reason==="closed")return "El periodo para iniciar este examen ya terminó.";
  if(eligibility?.reason==="not_assigned")return "Este examen ya no está habilitado para tu cuenta.";
  if(availability.canRetry)return `${availability.remaining} ${availability.remaining===1?"intento restante":"intentos restantes"}.`;
  if(eligibility?.message)return String(eligibility.message);
  return "No se pudo confirmar la disponibilidad de otro intento.";
}

async function virtualRefreshRetryAvailability(exam,button){
  if(!button||!exam?.id)return;
  const status=button.closest(".virtual-attempt-detail-actions")?.querySelector("#virtual-retry-status");
  const label=button.querySelector("span");button.disabled=true;button.dataset.canRetry="false";button.setAttribute("aria-busy","true");if(status)status.textContent="Verificando intentos restantes…";
  try{
    const {data,error}=await sb.rpc("check_virtual_exam_start",{target_exam_id:exam.id,target_session_token:null});if(error)throw error;
    if(button.isConnected===false)return;
    const availability=virtualRetryAttemptAvailability(data);button.dataset.canRetry=String(availability.canRetry);button.disabled=!availability.canRetry;button.removeAttribute("aria-busy");if(label)label.textContent="Realizar otro intento";if(status){status.textContent=virtualRetryAvailabilityMessage(data,availability);status.dataset.state=availability.canRetry?"available":data?.reason||"unavailable";}button.title=status?.textContent||"";
  }catch(error){
    if(button.isConnected===false)return;
    button.disabled=true;button.removeAttribute("aria-busy");if(label)label.textContent="Realizar otro intento";if(status){status.textContent=`No se pudo verificar la disponibilidad. ${translateError(error)}`;status.dataset.state="error";}button.title=status?.textContent||"";
  }
}

function virtualRenderStudentReviewGrid(data){
  const questions=Object.keys(data||{}).sort((a,b)=>Number(a)-Number(b));
  if(!questions.length)return `<p class="virtual-review-empty" role="status">No hay respuestas disponibles para este intento.</p>`;
  return questions.map(number=>{
    const item=data[number]||{},selected=Number.isInteger(item.selected)?VIRTUAL_EXAM_OPTIONS[item.selected]||"—":"—",correct=Number.isInteger(item.correct)?VIRTUAL_EXAM_OPTIONS[item.correct]||"—":"—";
    const state=item.selected===null||item.selected===undefined?"is-blank":item.selected===item.correct?"is-correct":"is-incorrect";
    const stateLabel=state==="is-correct"?"Correcta":state==="is-incorrect"?"Incorrecta":"En blanco";
    const mark=state==="is-correct"?`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>`:state==="is-incorrect"?`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>`;
    return `<article class="virtual-review-cell ${state}" aria-label="Pregunta ${esc(number)}. ${stateLabel}. Marcada ${selected}. Clave ${correct}."><header class="virtual-review-card-head"><strong>Pregunta ${String(number).padStart(2,"0")}</strong>${mark}<span>${stateLabel}</span></header><div class="virtual-review-card-body"><div class="virtual-review-answer"><small>Marcada</small><strong>${selected}</strong></div><div class="virtual-review-answer is-key"><small>Clave correcta</small><strong>${correct}</strong></div></div></article>`;
  }).join("");
}

function virtualRenderStudentAnswersGrid(rows,questionCount){
  const answers=new Map((rows||[]).map(row=>[Number(row.question_number),row])),maxQuestion=Math.max(0,Math.min(500,Number(questionCount)||Math.max(0,...answers.keys())));
  if(!maxQuestion)return `<p class="virtual-review-empty" role="status">Este intento no tiene preguntas disponibles.</p>`;
  return Array.from({length:maxQuestion},(_,index)=>{const number=index+1,row=answers.get(number),selected=Number.isInteger(Number(row?.selected_option))&&row?.selected_option!==null?VIRTUAL_EXAM_OPTIONS[Number(row.selected_option)]||"—":"—",answered=selected!=="—",mark=answered?`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>`:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>`;return `<article class="virtual-review-cell is-answer-only${answered?"":" is-blank"}" aria-label="Pregunta ${String(number).padStart(2,"0")}. ${answered?`Marcada ${selected}`:"Sin responder"}."><header class="virtual-review-card-head"><strong>Pregunta ${String(number).padStart(2,"0")}</strong>${mark}<span>${answered?"Respondida":"En blanco"}</span></header><div class="virtual-review-card-body"><div class="virtual-review-answer"><small>Marcada</small><strong>${selected}</strong></div>${answered?"":`<div class="virtual-review-answer is-key"><small>Estado</small><strong>Sin responder</strong></div>`}</div></article>`;}).join("");
}

function virtualUpdateReviewSummary(modal,grid,answerKeyAvailable){
  const cells=[...grid.querySelectorAll(".virtual-review-cell")],counts={all:cells.length,"is-correct":0,"is-incorrect":0,"is-blank":0};
  cells.forEach(cell=>{for(const state of ["is-correct","is-incorrect","is-blank"])if(cell.classList.contains(state)){counts[state]++;break;}});
  const set=(selector,value)=>{const node=modal.querySelector(selector);if(node)node.textContent=String(value);};
  set("[data-review-total]",counts.all);set("[data-review-correct]",answerKeyAvailable?counts["is-correct"]:"—");set("[data-review-incorrect]",answerKeyAvailable?counts["is-incorrect"]:"—");set("[data-review-blank]",counts["is-blank"]);
  for(const filter of ["all","is-correct","is-incorrect","is-blank"])set(`[data-review-filter-count="${filter}"]`,filter==="all"?counts.all:answerKeyAvailable?counts[filter]:filter==="is-blank"?counts[filter]:"—");
  const segments=modal.querySelectorAll("[data-review-segment]");segments.forEach(segment=>{const state=segment.dataset.reviewSegment;segment.hidden=!answerKeyAvailable;segment.style.width=counts.all?`${(counts[state]/counts.all)*100}%`:"0%";});
  const note=modal.querySelector(".virtual-review-permission-note");
  const permissionMessage="Las respuestas correctas estarán disponibles cuando se publiquen las claves.";
  if(note){note.hidden=answerKeyAvailable;note.textContent=permissionMessage;}
  const filters=[...modal.querySelectorAll("[data-review-filter]")],answerFilters=filters.filter(button=>button.dataset.reviewFilter==="is-correct"||button.dataset.reviewFilter==="is-incorrect");
  answerFilters.forEach(button=>{button.disabled=false;});
  if(!answerKeyAvailable&&answerFilters.some(button=>button.getAttribute("aria-pressed")==="true")){
    filters.forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.reviewFilter==="all")));
    cells.forEach(cell=>{cell.hidden=false;});
  }
  modal.querySelectorAll("[data-review-filter]").forEach(button=>button.onclick=()=>{
    if(button.disabled)return;
    const filter=button.dataset.reviewFilter;
    modal.querySelectorAll("[data-review-filter]").forEach(option=>option.setAttribute("aria-pressed",String(option===button)));
    const needsPublishedKey=!answerKeyAvailable&&(filter==="is-correct"||filter==="is-incorrect");
    cells.forEach(cell=>{cell.hidden=needsPublishedKey||(filter!=="all"&&!cell.classList.contains(filter));});
    if(note){
      note.hidden=answerKeyAvailable;
      note.textContent=needsPublishedKey
        ?`El filtro «${filter==="is-correct"?"Correctas":"Incorrectas"}» estará disponible cuando se publiquen las claves.`
        :permissionMessage;
    }
  });
}

function virtualClearReviewSummary(modal){
  ["total","correct","incorrect","blank"].forEach(key=>{const value=modal.querySelector(`[data-review-${key}]`);if(value)value.textContent="—";});
  modal.querySelectorAll("[data-review-filter-count]").forEach(value=>value.textContent="—");
  modal.querySelectorAll("[data-review-segment]").forEach(segment=>{segment.hidden=true;segment.style.width="0%";});
  const note=modal.querySelector(".virtual-review-permission-note");if(note)note.hidden=true;
  modal.querySelectorAll("[data-review-filter]").forEach(button=>{button.disabled=button.dataset.reviewFilter!=="all"&&button.dataset.reviewFilter!=="is-blank";button.setAttribute("aria-pressed",String(button.dataset.reviewFilter==="all"));button.onclick=null;});
}

async function virtualOpenAttemptReview(attemptId,button){
  const modal=document.querySelector("#virtual-review-modal"),grid=document.querySelector("#virtual-review-grid"),description=document.querySelector("#virtual-review-description");
  if(!modal||!grid||!description||button?.disabled)return;
  const closeButton=modal.querySelector(".virtual-review-close"),dismiss=()=>{
    modal.hidden=true;document.body.classList.remove("virtual-review-open");button.disabled=false;button.removeAttribute("aria-busy");button.focus();
  };
  const showAnswerKey=button?.dataset.showKey==="true";
  if(button){button.disabled=true;button.setAttribute("aria-busy","true");}
  virtualClearReviewSummary(modal);
  description.textContent=`${button?.dataset.examTitle||"Examen"} · Intento ${button?.dataset.attemptNumber||"—"} · ${button?.dataset.questionCount||"—"} preguntas`;
  grid.innerHTML=`<p class="virtual-review-loading" role="status">Cargando respuestas de este intento…</p>`;
  modal.hidden=false;document.body.classList.add("virtual-review-open");closeButton?.focus();
  const onKeydown=event=>{
    if(event.key==="Escape"){event.preventDefault();dismiss();modal.removeEventListener("keydown",onKeydown);return;}
    if(event.key!=="Tab")return;
    const focusable=[...modal.querySelectorAll("button:not([disabled]),[href],[tabindex]:not([tabindex='-1'])")].filter(node=>!node.hidden);
    if(!focusable.length)return;
    if(event.shiftKey&&document.activeElement===focusable[0]){event.preventDefault();focusable.at(-1).focus();}
    else if(!event.shiftKey&&document.activeElement===focusable.at(-1)){event.preventDefault();focusable[0].focus();}
  };
  modal.addEventListener("keydown",onKeydown);
  modal.querySelectorAll("[data-review-dismiss]").forEach(control=>control.onclick=event=>{if(event.target===control||control.classList.contains("virtual-review-close")){dismiss();modal.removeEventListener("keydown",onKeydown);}});
  try{
    if(showAnswerKey){const {data,error}=await sb.rpc("get_virtual_exam_review",{target_attempt_id:attemptId});if(error)throw error;grid.innerHTML=virtualRenderStudentReviewGrid(data);const questionCount=Object.keys(data||{}).length;description.textContent=`${button?.dataset.examTitle||"Examen"} · Intento ${button?.dataset.attemptNumber||"—"} · ${questionCount} preguntas`;virtualUpdateReviewSummary(modal,grid,true);}
    else{const {data,error}=await sb.from("virtual_exam_responses").select("question_number,selected_option").eq("attempt_id",attemptId).order("question_number",{ascending:true});if(error)throw error;const questionCount=Number(button?.dataset.questionCount)||Math.max(0,...(data||[]).map(row=>Number(row.question_number)||0));grid.innerHTML=virtualRenderStudentAnswersGrid(data,questionCount);description.textContent=`${button?.dataset.examTitle||"Examen"} · Intento ${button?.dataset.attemptNumber||"—"} · ${questionCount} preguntas`;virtualUpdateReviewSummary(modal,grid,false);}
  }catch(error){grid.innerHTML=`<p class="virtual-review-error" role="alert">No se pudo cargar la revisión. ${esc(translateError(error))}</p>`;}
}

function virtualRenderStandaloneExamResult(exam,result){
  const content=document.querySelector("#virtual-exam-result-content");if(!content)return;
  const normalized=virtualNormalizeStudentAttemptResult(exam,result),resultId=virtualStudentAttemptId(normalized);
  const index=virtualStudentAttempts.findIndex(attempt=>attempt.exam_id===normalized.exam_id&&virtualStudentAttemptId(attempt)===resultId);
  if(index<0)virtualStudentAttempts=[...virtualStudentAttempts,normalized];else virtualStudentAttempts=virtualStudentAttempts.map((attempt,position)=>position===index?{...attempt,...normalized}:attempt);
  const attempts=virtualStudentAttempts.filter(attempt=>attempt.exam_id===exam.id),ranking=virtualStudentAttemptRank(attempts);
  const selected=attempts.find(attempt=>virtualStudentAttemptId(attempt)===resultId&&attempt.status!=="active")||ranking.finalized.slice().sort((a,b)=>(Date.parse(b.finished_at)||Date.parse(b.started_at)||0)-(Date.parse(a.finished_at)||Date.parse(a.started_at)||0))[0]||normalized;
  const attemptsUsed=ranking.finalized.length,best=ranking.graded[0];
  const configuredAttemptLimit=Number(exam.allowed_attempts??exam.attempts_allowed),hasAttemptLimit=Number.isFinite(configuredAttemptLimit)&&configuredAttemptLimit>0;
  const showScore=attempt=>virtualStudentAttemptHasPublishedScore(attempt)?`${esc(attempt.grade)}${exam.grade_scale!==null&&exam.grade_scale!==undefined?` / ${esc(exam.grade_scale)}`:""}`:"Pendiente";
  const hasRanking=ranking.finalized.length>1;
  const examIcon=`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="4.5" width="15" height="17" rx="2"/><path d="M9 4.5V3h6v1.5M8 10h8M8 14h8m-8 4h5"/></svg>`;
  const medalIcon=`<svg class="virtual-performance-trophy" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v4a4 4 0 0 1-8 0V4Zm0 2H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 0v5m-4 3h8m-6-3h4"/></svg>`;
  content.innerHTML=`<section class="virtual-exam-performance-page${hasRanking?"":" is-single"}" aria-label="Resultados del examen"><header class="virtual-exam-performance-heading"><div class="virtual-performance-title"><span class="virtual-performance-title-icon">${examIcon}</span><div class="virtual-performance-title-copy"><h1>${esc(exam.title||result.exam_title||"Examen")}</h1><p>Resultados del examen</p></div></div><div class="virtual-performance-heading-metrics" role="group" aria-label="Resumen del examen"><div class="virtual-performance-attempts"><span>Intentos realizados</span><strong class="virtual-performance-attempt-ratio">${attemptsUsed}${hasAttemptLimit?`<small> / ${esc(configuredAttemptLimit)}</small>`:""}</strong></div><div class="virtual-performance-best">${medalIcon}<span><small>Mejor puntaje</small><strong>${best?showScore(best):"Pendiente"}</strong></span></div></div><button class="virtual-performance-back secondary-nav-button" id="virtual-exam-final-return" type="button"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 12H5m7 7-7-7 7-7"/></svg>Volver a exámenes</button></header><div class="virtual-performance-main${hasRanking?"":" is-single"}">${hasRanking?`<section class="virtual-attempt-ranking" aria-labelledby="virtual-attempt-ranking-title"><h2 id="virtual-attempt-ranking-title">Tus intentos</h2><div class="virtual-attempt-list" role="group" aria-label="Selecciona un intento">${virtualRenderAttemptRanking(attempts,virtualStudentAttemptId(selected),exam.grade_scale)}</div></section>`:""}<div id="virtual-attempt-detail" aria-live="polite">${virtualRenderAttemptDetail(exam,selected)}</div></div></section>`;
  const bindDetailActions=()=>{
    content.querySelectorAll("#virtual-attempt-detail [data-virtual-pdf]").forEach(button=>button.addEventListener("click",()=>virtualDownloadExamPdf(button.dataset.virtualPdf,button.dataset.phase)));
    content.querySelectorAll("#virtual-attempt-detail [data-virtual-review]").forEach(button=>button.addEventListener("click",()=>virtualOpenAttemptReview(button.dataset.virtualReview,button)));
    const retryButton=content.querySelector("#virtual-attempt-detail [data-virtual-retry]");
    if(retryButton){
      retryButton.addEventListener("click",async()=>{
        if(retryButton.disabled||retryButton.dataset.canRetry!=="true")return;
        const status=retryButton.closest(".virtual-attempt-detail-actions")?.querySelector("#virtual-retry-status");
        await virtualStartStudentExam(retryButton.dataset.virtualRetry,{direct:true,triggerButton:retryButton,statusNode:status});
      });
      void virtualRefreshRetryAvailability(exam,retryButton);
    }
  };
  const selectAttempt=attemptId=>{
    const chosen=attempts.find(attempt=>virtualStudentAttemptId(attempt)===String(attemptId)&&attempt.status!=="active");if(!chosen)return;
    content.querySelector("#virtual-attempt-detail").innerHTML=virtualRenderAttemptDetail(exam,chosen);
    content.querySelectorAll("[data-select-attempt]").forEach(control=>{const selectedControl=control.dataset.selectAttempt===String(attemptId);control.classList.toggle("is-selected",selectedControl);control.setAttribute("aria-pressed",String(selectedControl));});
    virtualPersistLastExamResult(chosen);bindDetailActions();
  };
  content.querySelectorAll("[data-select-attempt]").forEach(control=>{
    control.addEventListener("click",()=>selectAttempt(control.dataset.selectAttempt));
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
  if(exam.end_on_tab_change&&exam.end_on_focus_loss)rules.push("No cambies a otra pestaña o ventana; el examen finalizará.");
  else if(exam.end_on_tab_change)rules.push("Si cambias de pestaña, el examen finalizará.");
  else if(exam.end_on_focus_loss)rules.push("Si cambias de ventana, el examen finalizará.");
  if(exam.require_fullscreen&&exam.end_on_fullscreen_exit)rules.push("Mantén el examen en pantalla completa; salir hará que finalice.");
  else if(exam.require_fullscreen)rules.push("Mantén el examen en pantalla completa.");
  else if(exam.end_on_fullscreen_exit)rules.push("Si entras en pantalla completa, salir hará que finalice el examen.");
  rules.push("Rinde el examen desde una sola sesión.");
  return rules;
}

function virtualExamPoints(value,kind){
  const number=Number(value||0);const formatted=Math.abs(number).toLocaleString("es-PE",{minimumFractionDigits:2,maximumFractionDigits:4});
  if(kind==="positive")return `+${formatted}`;
  if(kind==="negative"&&number<0)return `−${formatted}`;
  if(kind==="negative"&&number>0)return `+${formatted}`;
  return `${number<0?"−":""}${formatted}`;
}

function virtualDisplayExamTitle(value){
  const title=String(value||"Examen").trim();
  return title&&title===title.toLocaleUpperCase("es")?title.charAt(0)+title.slice(1).toLocaleLowerCase("es"):title;
}

function virtualFormatCompactExamScore(value){
  const score=Number(value);
  return Number.isFinite(score)?score.toLocaleString("es-PE",{maximumFractionDigits:4}):"0";
}

async function renderVirtualExamInfoPage(examId){
  const root=document.querySelector("#student-virtual-exams");if(!root||currentUser?.role!=="student"||!sb)return;
  const viewVersion=++virtualStudentExamViewVersion;
  if(virtualStudentExamInfoId!==examId)virtualStudentExamReturnScrollY=window.scrollY??0;
  virtualStudentExamInfoId=examId;
  if(virtualStudentExamRefreshTimer){clearInterval(virtualStudentExamRefreshTimer);virtualStudentExamRefreshTimer=null;}
  const exam=virtualStudentExams.find(item=>item.id===examId);
  if(!exam){root.innerHTML=`<div class="virtual-student-info-error"><strong>No se pudo abrir este examen</strong><p>No aparece entre los exámenes asignados a tu cuenta.</p><button class="btn secondary" type="button" data-back-to-exams>Volver a Mis exámenes</button></div>`;root.querySelector("[data-back-to-exams]")?.addEventListener("click",renderVirtualExamStudentPage);return;}
  root.innerHTML=`<section class="virtual-exam-info-page"><div class="virtual-exam-info-loading" role="status">Verificando disponibilidad del examen…</div></section>`;
  try{
    const session=virtualStudentSessionState(examId);
    const {data:eligibility,error}=await sb.rpc("check_virtual_exam_start",{target_exam_id:examId,target_session_token:session?.sessionToken||null});if(error)throw error;
    if(viewVersion!==virtualStudentExamViewVersion)return;
    const attempt=virtualStudentAttempts.find(item=>item.exam_id===exam.id&&item.status==="active")||virtualStudentAttempts.find(item=>item.exam_id===exam.id);
    const state=virtualStudentExamState(exam,attempt,eligibility||{});
    const security=virtualExamSecurityRules(exam);
    const instructions=String(exam.description||"").trim();
    const pointsCorrect=virtualExamPoints(exam.points_correct,"positive");
    const pointsIncorrect=virtualExamPoints(exam.points_incorrect,"negative");
    const pointsBlank=virtualExamPoints(exam.points_blank,"neutral");
    const attemptsAllowed=Number(eligibility?.attempts_allowed??exam.allowed_attempts??exam.attempts_allowed??0);
    const attemptsUsed=Number(eligibility?.attempts_used??0);
    const attemptsRemaining=Math.max(0,Number(eligibility?.attempts_remaining??Math.max(0,attemptsAllowed-attemptsUsed)));
    const attemptValue=eligibility?.active_attempt?eligibility.attempt_number||attempt?.attempt_number||"—":attemptsRemaining;
    const attemptsLabel=eligibility?.active_attempt?"Intento actual":"Intentos disponibles";
    const canStart=eligibility?.allowed===true;
    const startLabel=eligibility?.active_attempt?"Continuar examen":"Iniciar examen";
    const activeSecurity=security;
    const scoreMax=virtualFormatCompactExamScore(Number(exam.question_count)*Number(exam.points_correct));
    const instructionItems=virtualExamInstructionItems(instructions||"Lee cada pregunta y selecciona una alternativa. Tus respuestas se guardan automáticamente. El intento finalizará cuando se agote el tiempo.");
    const instructionMarkup=instructionItems.map(item=>`<li><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/></svg><span>${esc(item)}</span></li>`).join("");
    const icons={questions:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2"/></svg>',duration:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></svg>',attempts:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 11.9-3"/></svg>',score:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v18l-7-4-7 4z"/><path d="m9 11 2 2 4-4"/></svg>',play:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z"/></svg>',shield:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 6v5c0 5-3.4 8.3-8 10-4.6-1.7-8-5-8-10V6z"/><path d="m9 12 2 2 4-4"/></svg>'};
    const scoreScale=`0 – ${esc(exam.grade_scale)}`;
    root.innerHTML=`<section class="virtual-exam-info-page"><button type="button" class="virtual-info-back" data-back-to-exams><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 12H5m7 7-7-7 7-7"/></svg><span>Volver a mis exámenes</span></button><header class="virtual-exam-info-hero"><div class="virtual-exam-info-heading"><h1>${esc(virtualDisplayExamTitle(exam.title))}</h1><span class="virtual-info-state ${state.key}"><i aria-hidden="true"></i>${state.label}</span></div></header><section class="virtual-exam-info-facts" aria-label="Datos principales del examen"><article class="questions"><span class="virtual-info-fact-icon">${icons.questions}</span><span class="virtual-info-fact-label">Preguntas</span><strong>${exam.question_count}</strong><small>en total</small></article><article class="duration"><span class="virtual-info-fact-icon">${icons.duration}</span><span class="virtual-info-fact-label">Duración</span><strong>${exam.duration_minutes}</strong><small>minutos</small></article><article class="attempts"><span class="virtual-info-fact-icon">${icons.attempts}</span><span class="virtual-info-fact-label">${attemptsLabel}</span><strong>${esc(attemptValue)}</strong><small>de ${attemptsAllowed} permitidos</small></article><article class="score"><span class="virtual-info-fact-icon">${icons.score}</span><span class="virtual-info-fact-label">Puntaje máximo</span><strong>${scoreMax}</strong><small>puntos</small></article></section><div class="virtual-exam-info-content"><div class="virtual-exam-info-main"><section class="virtual-info-section virtual-info-dates"><h2>Fechas</h2><div><p><span>Apertura</span><strong>${esc(virtualInfoDate(exam.opens_at))}</strong></p><p><span>Cierre</span><strong>${esc(virtualInfoDate(exam.closes_at))}</strong></p></div></section><section class="virtual-info-section virtual-info-instructions"><h2>Instrucciones</h2><ul>${instructionMarkup}</ul></section>${activeSecurity.length?`<section class="virtual-info-security"><h2>${icons.shield} Reglas durante el examen</h2><p class="virtual-info-security-scope">Se aplican solo mientras rindes el examen.</p><ul>${activeSecurity.map(rule=>`<li>${esc(rule)}</li>`).join("")}</ul></section>`:""}</div><aside class="virtual-info-scoring"><h2>Sistema de puntuación</h2><div class="virtual-info-score-row correct"><span><i aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/></svg></i> Correcta</span><strong>${pointsCorrect}</strong></div><div class="virtual-info-score-row incorrect"><span><i aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></svg></i> Incorrecta</span><strong>${pointsIncorrect}</strong></div><div class="virtual-info-score-row blank"><span><i aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg></i> En blanco</span><strong>${pointsBlank}</strong></div><div class="virtual-info-grade-scale"><small>Escala de calificación</small><strong>${scoreScale}</strong><span>El puntaje bruto se convierte a esta escala.</span></div></aside><form class="virtual-info-start-form"><p id="virtual-exam-info-message" class="virtual-exam-info-message" role="status" aria-live="polite">${canStart?"El cronómetro comenzará cuando el servidor confirme el inicio del examen.":esc(eligibility?.message||"No se puede iniciar este examen en este momento.")}</p><button class="btn virtual-info-start-button" id="virtual-info-start" data-can-start="${canStart}" type="submit" ${canStart?"":"disabled"} aria-disabled="${!canStart}">${icons.play}<span>${startLabel}</span></button></form></div></section>`;
    const infoColumns=root.querySelector(".virtual-exam-info-content"),securityPanel=infoColumns?.querySelector(".virtual-info-security"),startForm=infoColumns?.querySelector(".virtual-info-start-form");
    if(securityPanel)infoColumns.after(securityPanel);
    if(startForm)(securityPanel||infoColumns).after(startForm);
    root.querySelector("[data-back-to-exams]")?.addEventListener("click",renderVirtualExamStudentPage);
    const form=root.querySelector(".virtual-info-start-form");
    form.addEventListener("submit",event=>{event.preventDefault();void virtualStartStudentExam(exam.id);});
  }catch(error){if(viewVersion!==virtualStudentExamViewVersion)return;console.error("Validación previa de examen:",error);root.innerHTML=`<section class="virtual-exam-info-page"><div class="virtual-exam-info-error" role="alert"><strong>No se pudo verificar el examen</strong><p>${esc(virtualExamOperationError(error))}</p><button class="btn secondary" type="button" data-back-to-exams>Volver a Mis exámenes</button><button class="btn primary" type="button" data-retry-preflight>Reintentar verificación</button></div></section>`;root.querySelector("[data-back-to-exams]")?.addEventListener("click",renderVirtualExamStudentPage);root.querySelector("[data-retry-preflight]")?.addEventListener("click",()=>renderVirtualExamInfoPage(examId));}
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
  group.innerHTML=`<summary><span class="student-result-avatar" aria-hidden="true">E</span><span class="student-result-name"><strong>Exámenes PDF</strong><small>${released.length} ${released.length===1?"intento":"intentos"}</small></span><span class="student-best-score"><small>Promedio</small><strong>${released.filter(a=>a.grade!==null).length?(released.reduce((sum,a)=>sum+(Number(a.grade)||0),0)/released.filter(a=>a.grade!==null).length).toFixed(1):"—"}</strong></span><span class="student-result-toggle" aria-hidden="true"></span></summary><div class="student-grade-list">${[...grouped].flatMap(([studentId,rows])=>rows.map(attempt=>`<article class="student-grade-row"><div class="grade-exam"><small>${esc(studentProfiles.find(p=>p.id===studentId)?.full_name||"Alumno")}</small><strong>${esc(virtualTeacherExams.find(exam=>exam.id===attempt.exam_id)?.title||"Examen virtual")}</strong><span>Examen independiente · Intento ${attempt.attempt_number}</span></div><div><small>Nota</small><strong class="grade">${attempt.grade??"No publicada"}</strong><span>${attempt.correct_count??"—"} correctas · ${attempt.incorrect_count??"—"} incorrectas · ${attempt.blank_count??"—"} en blanco</span></div><div><small>Estado</small><strong>${esc(attempt.completion_reason?virtualExamCompletionLabel(attempt.completion_reason):virtualExamStatusLabel(attempt.status))}</strong></div></article>`)).join("")}</div>`;
  host.append(group);
}

function virtualExamStatusLabel(status){
  const labels={active:"En curso",submitted:"Entregado",terminated:"Finalizado",timed_out:"Tiempo agotado",expired:"Vencido",cancelled:"Cancelado",canceled:"Cancelado"};
  return labels[String(status||"").trim().toLowerCase()]||"Estado no disponible";
}

function virtualExamIncidentLabel(eventType){
  const labels={tab_change:"Cambio de pestaña",focus_loss:"Cambio de ventana",fullscreen_exit:"Salida de pantalla completa",page_exit:"Salida de la página del examen",concurrent_session:"Uso de otra sesión",heartbeat_timeout:"Interrupción de conexión",manual_report:"Incidencia de seguridad"};
  return labels[String(eventType||"").trim().toLowerCase()]||"Otro evento";
}

function virtualExamCompletionLabel(reason,expired=false){
  if(expired)return "Finalizado por tiempo agotado";
  const key=String(reason||"").trim().toLowerCase().replace(/[.!]+$/g,"");
  const labels={
    submitted:"Entregado voluntariamente",manual_submit:"Entregado voluntariamente",entregado:"Entregado voluntariamente",entregado_por_ti:"Entregado voluntariamente",entregado_por_el_alumno:"Entregado voluntariamente",
    timed_out:"Finalizado por tiempo agotado",timeout:"Finalizado por tiempo agotado",time_expired:"Finalizado por tiempo agotado",tiempo_agotado:"Finalizado por tiempo agotado",
    terminated:"Intento finalizado",teacher_terminated:"Intento finalizado",
    tab_change:"Finalizado por cambio de pestaña",focus_loss:"Finalizado por cambio de ventana",fullscreen_exit:"Finalizado por salir de pantalla completa",
    page_exit:"Finalizado al salir de la página del examen",concurrent_session:"Finalizado por iniciar otra sesión",heartbeat_timeout:"Finalizado por pérdida de conexión",manual_report:"Finalizado por una incidencia de seguridad"
  };
  if(labels[key])return labels[key];
  if(/tiempo agotado|el tiempo terminó|tiempo del intento venció|time.*out|timeout/i.test(key))return "Finalizado por tiempo agotado";
  if(/entregad|submitted/i.test(key))return "Entregado voluntariamente";
  if(/pestañ|tab.change/i.test(key))return "Finalizado por cambio de pestaña";
  if(/cambio de ventana|pérdida de foco|perdida de foco|focus.loss/i.test(key))return "Finalizado por cambio de ventana";
  if(/pantalla completa|fullscreen/i.test(key))return "Finalizado por salir de pantalla completa";
  if(/página.*cerr|página.*sal|page.exit|cerró inesperadamente/i.test(key))return "Finalizado al salir de la página del examen";
  if(/otra sesión|concurrent.session/i.test(key))return "Finalizado por iniciar otra sesión";
  if(/interrupción de conexión|heartbeat.timeout/i.test(key))return "Finalizado por pérdida de conexión";
  if(/incidencia de seguridad|manual.report|security/i.test(key))return "Finalizado por una incidencia de seguridad";
  if(/terminad|closed/i.test(key))return "Intento finalizado";
  return "Finalizado";
}

function virtualStudentCard(exam,attempt,key,expired=false,resultAttempt=null){
  const date=value=>value?new Date(value).toLocaleString("es-PE",{dateStyle:"medium",timeStyle:"short"}):"";
  const state=key==="progress"?"En progreso":key==="scheduled"?"Programado":key==="finished"?"Finalizado":"Disponible";
  const detail=key==="scheduled"?`Apertura · ${date(exam.opens_at)}`:key==="finished"?attempt?.finished_at?`Finalizado · ${date(attempt.finished_at)}`:expired?"Cierre pendiente de confirmación":exam.closes_at?`Periodo finalizado · ${date(exam.closes_at)}`:"Periodo finalizado":key==="progress"?`Cierre · ${date(attempt?.expires_at||exam.closes_at)||"Sin fecha"}`:exam.closes_at?`Cierre · ${date(exam.closes_at)}`:"Sin fecha de cierre";
  const actionLabel=key==="available"?"Ingresar al examen":key==="progress"?"Continuar examen":"Ver resultado";
  const startAction=key==="scheduled"?"":`<button class="btn primary" data-virtual-info="${exam.id}" type="button">${actionLabel}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></button>`;
  const resultsAction=key!=="finished"&&resultAttempt?`<button class="btn virtual-student-results-button" data-virtual-results="${exam.id}" data-result-attempt="${esc(virtualStudentAttemptId(resultAttempt))}" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>Ver mis resultados</button>`:"";
  const action=startAction||resultsAction?`<div class="virtual-student-card-actions">${startAction}${resultsAction}</div>`:"";
  const searchable=`${exam.title||""} ${exam.description||""}`.toLocaleLowerCase("es");
  return `<article class="virtual-student-exam-card" data-status="${key}" data-search="${esc(searchable)}"><div class="virtual-student-card-head"><span class="virtual-status ${key}">${state}</span></div><h3>${esc(exam.title)}</h3><div class="virtual-student-meta"><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h11a2 2 0 0 1 2 2v13H8a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3h10v3M9 10h8M9 14h8M9 18h5"/></svg>${exam.question_count} preguntas</span><span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${exam.duration_minutes} min</span></div><p class="virtual-student-date"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg><span>${esc(detail)}</span></p>${action}</article>`;
}

function virtualOpenStudentExamResults(examId,attemptId){
  const exam=virtualStudentExams.find(item=>item.id===examId),attempt=virtualStudentAttempts.find(item=>item.exam_id===examId&&item.status!=="active"&&virtualStudentAttemptId(item)===String(attemptId||""));
  if(!exam||!attempt)return false;
  virtualPersistLastExamResult(attempt);virtualRenderStandaloneExamResult(exam,attempt);return true;
}

async function virtualStartStudentExam(examId,{wakeLockAcknowledged=false,direct=false,triggerButton=null,statusNode=null}={}){
  const exam=virtualStudentExams.find(item=>item.id===examId);const root=document.querySelector("#student-virtual-exams");const button=direct?triggerButton:root?.querySelector("#virtual-info-start");const message=direct?statusNode:root?.querySelector("#virtual-exam-info-message");
  if(!exam||(!direct&&!root)||virtualExamEntryBusy||button?.dataset[direct?"canRetry":"canStart"]!=="true")return;
  virtualExamEntryBusy=true;if(button){button.disabled=true;button.setAttribute("aria-disabled","true");button.setAttribute("aria-busy","true");if(direct){const label=button.querySelector("span");if(label)label.textContent="Iniciando examen…";}else button.textContent="Verificando e iniciando…";}
  let enteredFullscreenForExam=false;let state=virtualStudentSessionState(examId);let sessionToken=state?.sessionToken||crypto.randomUUID();
  if(!state?.sessionToken){state={sessionToken};virtualPersistStudentSessionState(examId,state);}
  const showMessage=(text,stateName="")=>{const target=direct?message:document.querySelector("#virtual-exam-info-message");if(target){target.textContent=text;target.dataset.state=stateName;}};
  try{
    showMessage("Confirmando con el servidor que puedes iniciar…","loading");
    const {data:eligibility,error:checkError}=await sb.rpc("check_virtual_exam_start",{target_exam_id:examId,target_session_token:sessionToken});if(checkError)throw checkError;
    if(eligibility?.allowed!==true){if(direct){const availability=virtualRetryAttemptAvailability(eligibility);showMessage(virtualRetryAvailabilityMessage(eligibility,availability),eligibility?.reason||"unavailable");if(button){button.dataset.canRetry="false";button.disabled=true;button.removeAttribute("aria-busy");}return;}await renderVirtualExamInfoPage(examId);return;}
    if(eligibility.active_attempt===true){if(!state?.attemptId)throw new Error("No se pudo recuperar la sesión segura del intento activo. Vuelve a tus exámenes e ingresa desde este dispositivo.");}
    else{sessionToken=crypto.randomUUID();state={sessionToken};virtualPersistStudentSessionState(examId,state);}
    if(!wakeLockAcknowledged&&!await virtualPrepareScreenWakeLock()){
      const explanation=virtualWakeLockSupported()?"El navegador no permitió mantener la pantalla encendida. Puedes continuar; que el Wake Lock se libere no cuenta por sí solo como una infracción.":"Este navegador no admite mantener la pantalla encendida. Puedes continuar; la inactividad del teclado o del ratón no es una infracción.";
      const target=direct?message:document.querySelector("#virtual-exam-info-message");
      if(target){target.dataset.state="warning";target.innerHTML=`<span>${esc(explanation)}</span><div class="virtual-wake-choice"><button class="btn primary" type="button" data-wake-continue>Continuar sin bloqueo</button><button class="btn secondary" type="button" data-wake-cancel>Volver</button></div>`;target.querySelector("[data-wake-continue]").addEventListener("click",()=>{target.textContent="Continuando sin bloqueo de pantalla…";void virtualStartStudentExam(examId,{wakeLockAcknowledged:true,direct,triggerButton:button,statusNode:message});});target.querySelector("[data-wake-cancel]").addEventListener("click",()=>{target.textContent=direct?"El examen no se ha iniciado.":"El cronómetro comenzará solo cuando el servidor confirme el inicio.";target.dataset.state="";if(button){button.innerHTML=direct?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M20 12a8 8 0 0 0-14.9-4M4 12a8 8 0 0 0 14.9 4"/></svg><span>Realizar otro intento</span><svg class="virtual-retry-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z"/></svg><span>Iniciar examen</span>';button.disabled=direct?button.dataset.canRetry!=="true":button.dataset.canStart!=="true";button.setAttribute("aria-disabled",String(button.disabled));}});}
      await virtualReleaseScreenWakeLock();return;
    }
    if(exam.require_fullscreen&&!document.fullscreenElement){try{await document.documentElement.requestFullscreen();enteredFullscreenForExam=true;}catch{showMessage("Este examen requiere pantalla completa. Permítela desde el aviso del navegador y vuelve a intentarlo.","error");await virtualReleaseScreenWakeLock();return;}}
    showMessage("Iniciando tu intento seguro…","loading");
    const requestStarted=virtualMonotonicNow();const {data,error}=await sb.rpc("start_virtual_exam",{target_exam_id:examId,target_session_token:sessionToken});const requestRoundTrip=virtualMonotonicNow()-requestStarted;if(error)throw error;
    if(data?.error==="concurrent_session")throw new Error("Este examen ya tiene un intento activo en otra sesión.");
    if(data.status!=="active")throw new Error("El intento ya finalizó.");
    state={sessionToken,attemptId:data.attempt_id};virtualPersistStudentSessionState(examId,state);
    virtualSyncServerClock(data.server_now,requestRoundTrip,data.attempt_id);
    if(direct){virtualClearLastExamResult();document.body.classList.remove("virtual-exam-result-mode");}
    await virtualOpenStudentExam(exam,data,state);
  }catch(error){if(!activeVirtualExam)await virtualReleaseScreenWakeLock();if(enteredFullscreenForExam&&document.fullscreenElement)await document.exitFullscreen().catch(()=>{});showMessage(virtualExamOperationError(error),"error");}
  finally{virtualExamEntryBusy=false;const startButton=direct?triggerButton:document.querySelector("#virtual-info-start");if(startButton){startButton.removeAttribute("aria-busy");if(!document.querySelector("[data-wake-continue]")){if(direct){const label=startButton.querySelector("span");if(label)label.textContent="Realizar otro intento";const enabled=startButton.dataset.canRetry==="true";startButton.disabled=!enabled;startButton.setAttribute("aria-disabled",String(!enabled));}else{const actionLabel=state?.attemptId?"Continuar examen":"Iniciar examen";startButton.innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z"/></svg><span>${actionLabel}</span>`;const enabled=startButton.dataset.canStart==="true";startButton.disabled=!enabled;startButton.setAttribute("aria-disabled",String(!enabled));}}}}
}

async function virtualOpenStudentExam(exam,attempt,state){
  virtualStudentExamViewVersion++;
  virtualStudentExamInfoId=null;
  activeVirtualExam={exam:{...exam,pdf_path:attempt.pdf_path,allow_download_during:attempt.allow_download_during,require_fullscreen:attempt.require_fullscreen,end_on_tab_change:attempt.end_on_tab_change,end_on_focus_loss:attempt.end_on_focus_loss,end_on_fullscreen_exit:attempt.end_on_fullscreen_exit},attempt,state};virtualExamFinishBusy=false;virtualAnswerMap={};virtualMarkedQuestions=new Set();
  virtualEnableFinishButton();
  virtualStartAttemptCountdown(attempt);
  virtualHeartbeat=setInterval(virtualTouchAttempt,15000);
  void virtualRequestScreenWakeLock();
  const {data:responses,error}=await sb.from("virtual_exam_responses").select("question_number,selected_option,marked_for_review").eq("attempt_id",attempt.attempt_id);
  if(error)throw error;
  (responses||[]).forEach(row=>{if(row.selected_option!==null)virtualAnswerMap[row.question_number]=row.selected_option;if(row.marked_for_review)virtualMarkedQuestions.add(row.question_number);});
  document.body.classList.add("exam-in-progress");show("virtual-exam-view");
  document.querySelector("#virtual-exam-title").textContent=exam.title;
  virtualRenderAnswerSheet();virtualUpdateAnswerProgress();
  document.querySelector("#virtual-exam-submit").onclick=()=>{void virtualFinishStudentExam("submitted","Entregado por el alumno");};
  document.querySelector("#virtual-exam-pending").onclick=()=>document.querySelector(".virtual-answer-row[data-pending='true']")?.scrollIntoView({block:"center",behavior:"smooth"});
  document.querySelector("#virtual-exam-answer-list").onclick=virtualAnswerClick;
  virtualBindSplitter();virtualBindPdfToolbar();
  const {data:signed,error:signedError}=await sb.storage.from(VIRTUAL_EXAM_BUCKET).createSignedUrl(attempt.pdf_path,300);
  if(signedError)throw signedError;virtualPdfSignedUrl=signed.signedUrl;
  document.querySelector("#virtual-pdf-download").disabled=!attempt.allow_download_during;
  await virtualRenderPdf(virtualPdfSignedUrl);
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
  const answeredIndicator=document.querySelector("#virtual-exam-answered");answeredIndicator.querySelector("[data-answered]").textContent=answered;answeredIndicator.querySelector("[data-total]").textContent=total;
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
  const attemptId=activeVirtualExam.attempt.attempt_id,sessionToken=activeVirtualExam.state.sessionToken,requestStarted=virtualMonotonicNow();
  const {data,error}=await sb.rpc("touch_virtual_exam_attempt",{target_attempt_id:attemptId,target_session_token:sessionToken});
  if(error){console.error("Heartbeat del examen:",error);return;}if(!activeVirtualExam||activeVirtualExam.attempt.attempt_id!==attemptId)return;if(data.server_now)virtualSyncServerClock(data.server_now,virtualMonotonicNow()-requestStarted,attemptId);if(data.status!=="active")await virtualFinishStudentExam(data.status,data.status==="timed_out"?"Tiempo agotado":"El intento se cerró en el servidor.",true);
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

function virtualEnableFinishButton(){const button=document.querySelector("#virtual-exam-submit");if(button&&activeVirtualExam&&!virtualExamFinishBusy){button.disabled=false;button.removeAttribute("aria-busy");const label=button.querySelector("span");if(label)label.textContent="Finalizar examen";}}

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
  const finishButton=document.querySelector("#virtual-exam-submit");if(finishButton){finishButton.setAttribute("aria-busy","true");const label=finishButton.querySelector("span");if(label)label.textContent="Finalizando…";}
  virtualSetStatus("#virtual-exam-save-status",status==="submitted"?"Enviando respuestas para calificar…":"Finalizando examen…","loading");
  try{
    await virtualFlushPendingBeforeFinish();
    virtualSetStatus("#virtual-exam-save-status","Confirmando el cierre con el servidor…","loading");
    const {data,error}=await virtualRequestExamFinish(activeVirtualExam.attempt.attempt_id,status,reason);if(error)throw error;if(!data||!["submitted","timed_out","terminated"].includes(data.status))throw new Error("El servidor todavía no confirma que el examen haya finalizado.");status=data.status;
    await virtualReleaseScreenWakeLock();
    const finishedExam=activeVirtualExam.exam;const finishedAttempt={...data,attempt_id:activeVirtualExam.attempt.attempt_id,attempt_number:data.attempt_number??activeVirtualExam.attempt.attempt_number,exam_id:finishedExam.id,exam_title:finishedExam.title,grade_scale:finishedExam.grade_scale,show_answer_key:finishedExam.show_answer_key,completion_reason:data.completion_reason||reason,started_at:activeVirtualExam.attempt.started_at,elapsed_seconds:data.elapsed_seconds??virtualExamElapsedSeconds(activeVirtualExam.attempt.started_at,data.finished_at),publish_results:data.grade!==null&&data.grade!==undefined||finishedExam.publish_results===true};
    virtualPersistLastExamResult(finishedAttempt);localStorage.removeItem(VIRTUAL_EXAM_PENDING_PREFIX+activeVirtualExam.attempt.attempt_id);virtualClearStudentSessionState(finishedExam.id,activeVirtualExam.attempt.attempt_id);if(virtualServerClock.attemptId===String(activeVirtualExam.attempt.attempt_id))virtualServerClock={attemptId:null,serverTime:0,monotonicTime:0};
    virtualUnbindSecurity();clearInterval(virtualTimer);clearInterval(virtualHeartbeat);clearTimeout(virtualSaveTimer);virtualTimer=null;virtualHeartbeat=null;virtualSaveTimer=null;virtualExamTick=null;virtualSaveQueued=false;
    virtualPdfObserver?.disconnect();virtualPdfObserver=null;virtualPdfResizeObserver?.disconnect();virtualPdfResizeObserver=null;virtualPdfBaseWidth=0;virtualPdfBaseScale=1;virtualPdfRenderVersion++;virtualPdf=null;virtualPdfSignedUrl="";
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
  const scroll=document.querySelector("#virtual-pdf-scroll");
  if(scroll&&typeof ResizeObserver!=="undefined"&&!virtualPdfResizeObserver){
    virtualPdfResizeObserver=new ResizeObserver(()=>{
      if(!virtualPdf)return;const width=virtualPdfAvailableWidth(scroll);
      if(width>0&&(virtualPdfBaseWidth<=0||Math.abs(width-virtualPdfBaseWidth)>1))void virtualRenderPdfPages(false,Number(document.querySelector("#virtual-pdf-page")?.value)||1);
    });virtualPdfResizeObserver.observe(scroll);
  }
  virtualUpdatePdfZoomDisplay();
}

function virtualUpdatePdfZoomDisplay(){
  const display=document.querySelector("#virtual-pdf-zoom");if(!display)return;
  display.textContent=`${Math.round(virtualPdfScale*100)}%`;
}

function virtualPdfAvailableWidth(scroll){
  if(!scroll)return 0;let padding=0;
  try{const style=window.getComputedStyle?.(scroll);padding=(parseFloat(style?.paddingLeft)||0)+(parseFloat(style?.paddingRight)||0);}catch{}
  return Math.max(0,scroll.clientWidth-padding);
}

async function virtualRenderPdf(url){
  virtualPdfScale=1;virtualPdfBaseWidth=0;virtualPdfBaseScale=1;
  virtualSetStatus("#virtual-exam-save-status","Cargando examen…","loading");
  const pdfjs=await virtualLoadScript("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js","pdfjsLib");pdfjs.GlobalWorkerOptions.workerSrc="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  virtualPdf=await pdfjs.getDocument({url}).promise;document.querySelector("#virtual-pdf-page-count").textContent=String(virtualPdf.numPages);document.querySelector("#virtual-pdf-page").max=virtualPdf.numPages;
  await virtualRenderPdfPages(true);virtualSetStatus("#virtual-exam-save-status","Todas las respuestas guardadas","saved");
}

async function virtualRenderPdfPages(fit=false,preservePage=null){
  if(!virtualPdf)return;const renderVersion=++virtualPdfRenderVersion,host=document.querySelector("#virtual-pdf-pages"),scroll=document.querySelector("#virtual-pdf-scroll"),pageInput=document.querySelector("#virtual-pdf-page");
  const scrollTop=scroll.scrollTop,scrollLeft=scroll.scrollLeft,currentPage=preservePage===null?(Number(pageInput.value)||1):preservePage;
  virtualPdfObserver?.disconnect();
  if(fit)virtualPdfScale=1;
  const availableWidth=virtualPdfAvailableWidth(scroll);if(availableWidth<=0)return;
  const firstPage=await virtualPdf.getPage(1);if(renderVersion!==virtualPdfRenderVersion)return;
  const originalWidth=firstPage.getViewport({scale:1}).width;if(!originalWidth)return;
  virtualPdfBaseWidth=availableWidth;virtualPdfBaseScale=availableWidth/originalWidth;
  const fragment=document.createDocumentFragment();
  for(let pageNumber=1;pageNumber<=virtualPdf.numPages;pageNumber++){
    const page=pageNumber===1?firstPage:await virtualPdf.getPage(pageNumber);if(renderVersion!==virtualPdfRenderVersion)return;const scale=virtualPdfBaseScale*Math.min(2.5,Math.max(.5,virtualPdfScale));const viewport=page.getViewport({scale});
    const wrapper=document.createElement("article");wrapper.className="virtual-pdf-page";wrapper.dataset.page=pageNumber;wrapper.style.width=`${viewport.width.toFixed(2)}px`;wrapper.style.maxWidth="none";wrapper.style.marginInline="auto";wrapper.style.aspectRatio=`${viewport.width}/${viewport.height}`;wrapper.innerHTML=`<span> Página ${pageNumber}</span>`;fragment.append(wrapper);
    wrapper.dataset.width=viewport.width;wrapper.dataset.height=viewport.height;wrapper.dataset.scale=scale;
  }
  if(renderVersion!==virtualPdfRenderVersion)return;
  host.replaceChildren(fragment);
  virtualPdfObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting&&!entry.target.dataset.rendered)virtualDrawPdfPage(entry.target);}),{root:scroll,rootMargin:"900px 0px"});
  host.querySelectorAll(".virtual-pdf-page").forEach(page=>virtualPdfObserver.observe(page));
  pageInput.value=Math.max(1,Math.min(virtualPdf.numPages,currentPage));scroll.scrollTop=scrollTop;scroll.scrollLeft=scrollLeft;virtualUpdatePdfZoomDisplay();
  scroll.onscroll=()=>{const pages=[...host.querySelectorAll(".virtual-pdf-page")];const visible=pages.find(p=>p.getBoundingClientRect().bottom>scroll.getBoundingClientRect().top);if(visible){document.querySelector("#virtual-pdf-page").value=visible.dataset.page;virtualUpdatePdfZoomDisplay();}};
}

async function virtualDrawPdfPage(wrapper){
  if(!virtualPdf)return;const page=await virtualPdf.getPage(Number(wrapper.dataset.page));const scale=Number(wrapper.dataset.scale);const viewport=page.getViewport({scale});const canvas=document.createElement("canvas"),outputScale=Math.min(2,Math.max(1,window.devicePixelRatio||1));canvas.width=Math.ceil(viewport.width*outputScale);canvas.height=Math.ceil(viewport.height*outputScale);canvas.setAttribute("aria-label",`Página ${wrapper.dataset.page}`);wrapper.innerHTML="";wrapper.append(canvas);wrapper.style.aspectRatio="auto";wrapper.dataset.rendered="true";await page.render({canvasContext:canvas.getContext("2d"),viewport,transform:outputScale===1?null:[outputScale,0,0,outputScale,0,0]}).promise;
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
