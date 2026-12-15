import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../virtual-exams.js", import.meta.url), "utf8");
const context = { window: { addEventListener() {} }, console, esc: value => String(value ?? "") };
runInNewContext(source, context);

const parsed = context.virtualParseKey("1. A\n2. C\n3. D", 3, 5);
assert.deepEqual(Array.from(parsed.answers), [0, 2, 3]);
assert.equal(parsed.error, "");

const flat = context.virtualParseKey("01-A 02-C 03-D", 3, 5);
assert.deepEqual(Array.from(flat.answers), [0, 2, 3]);

assert.match(context.virtualParseKey("1-A\n1-C", 2, 5).error, /duplicada/);
assert.match(context.virtualParseKey("1-A", 2, 5).error, /Faltan respuestas/);
assert.match(context.virtualParseKey("1-F", 2, 5).error, /inválida/);
assert.match(context.virtualParseKey("3-A", 2, 5).error, /fuera de rango/);

const migration = readFileSync(new URL("../supabase/migrations/20261213000000_virtual_exams.sql", import.meta.url), "utf8");
assert.match(migration, /create table if not exists public\.virtual_exam_answer_keys/);
assert.match(migration, /alter table public\.virtual_exam_answer_keys enable row level security/);
assert.match(migration, /create policy virtual_exam_keys_teacher_all[\s\S]*?teacher_id = auth\.uid\(\)/);
assert.match(migration, /create or replace function public\.start_virtual_exam/);
assert.match(migration, /create or replace function public\.save_virtual_exam_response/);
assert.match(migration, /create or replace function public\.finish_virtual_exam/);
assert.match(migration, /now\(\) >= a\.expires_at/);
assert.match(migration, /create unique index if not exists virtual_exam_one_active_attempt_idx/);

const studentStartFunction = migration.match(/create or replace function public\.start_virtual_exam[\s\S]*?\n\$\$;/)?.[0] || "";
assert.ok(studentStartFunction);
assert.doesNotMatch(studentStartFunction, /answer_key|answers'\s*,\s*k\./i, "La clave no debe regresar al navegador al iniciar.");

const independentMigration = readFileSync(new URL("../supabase/migrations/20261213010000_independent_virtual_exams.sql", import.meta.url), "utf8");
assert.match(independentMigration, /alter table public\.virtual_exams alter column course_id drop not null/);
assert.match(independentMigration, /create or replace function public\.create_independent_virtual_exam/);
assert.match(independentMigration, /values\(null,auth\.uid\(\)/);
assert.match(independentMigration, /create or replace function public\.update_independent_virtual_exam/);
assert.match(independentMigration, /create or replace function public\.delete_virtual_exam/);
assert.match(independentMigration, /create or replace function public\.set_independent_virtual_exam_assignments/);
assert.match(independentMigration, /e\.course_id is null and public\.is_virtual_exam_assigned/);
assert.match(independentMigration, /published_at timestamptz/);
assert.match(independentMigration, /p\.role='student'/);
const createGrant = independentMigration.match(/grant execute on function public\.create_independent_virtual_exam\(([^)]*)\)/)?.[1] || "";
assert.equal((createGrant.match(/boolean/g) || []).length, 9, "La firma de permisos debe coincidir con los nueve controles booleanos de creación.");
assert.match(source, /save_independent_virtual_exam_draft/);
assert.match(source, /\.is\("course_id",null\)/);
assert.match(source, /Seleccionar todos los estudiantes autorizados/);
assert.match(source, /set_independent_virtual_exam_assignments/);
const preflightMigration = readFileSync(new URL("../supabase/migrations/20261214000000_virtual_exam_start_preflight.sql", import.meta.url), "utf8");
assert.match(preflightMigration, /create or replace function public\.check_virtual_exam_start\(target_exam_id uuid,target_session_token uuid default null\)/);
assert.match(preflightMigration, /x\.course_id is null/);
assert.match(preflightMigration, /public\.is_virtual_exam_assigned\(target_exam_id\)/);
assert.match(preflightMigration, /attempts_exhausted/);
assert.match(preflightMigration, /concurrent_session/);
assert.match(preflightMigration, /revoke all on function public\.check_virtual_exam_start\(uuid,uuid\) from public,anon/);
assert.match(preflightMigration, /grant execute on function public\.check_virtual_exam_start\(uuid,uuid\) to authenticated/);
const preflightFunction = preflightMigration.match(/create or replace function public\.check_virtual_exam_start[\s\S]*?\n\$\$;/)?.[0] || "";
assert.ok(preflightFunction);
assert.doesNotMatch(preflightFunction, /insert\s+into\s+public\.virtual_exam_attempts/i, "La consulta informativa no debe consumir intentos.");
const elapsedMigration = readFileSync(new URL("../supabase/migrations/20261214010000_virtual_exam_elapsed_time.sql", import.meta.url), "utf8");
assert.match(elapsedMigration, /elapsed_seconds integer generated always as/);
assert.match(elapsedMigration, /finished_at - started_at/);
assert.match(elapsedMigration, /create or replace view public\.student_virtual_exam_history[\s\S]*?a\.elapsed_seconds/);
assert.match(elapsedMigration, /case when e\.publish_results then a\.grade end/);
assert.match(elapsedMigration, /where a\.student_id = auth\.uid\(\)/, "El historial solo puede recuperar intentos del estudiante autenticado.");
assert.match(source, /\$\{columns\},elapsed_seconds/);
assert.match(source, /virtualStudentAttempts\.find\(item=>item\.exam_id===examId&&item\.status!=="active"\)/);
assert.doesNotMatch(source.slice(source.indexOf('id="virtual-exam-create-form"'), source.indexOf('</form>')), /name="course_id"/);
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
assert.doesNotMatch(html, /Cursos con evaluaciones|teacher-exam-course-list/);
const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
assert.match(styles, /\.virtual-wizard-layout\{[^}]*grid-template-columns:260px minmax\(0,1fr\)/);
assert.match(styles, /@media\(max-width:820px\)\{\.virtual-wizard-layout\{grid-template-columns:minmax\(0,1fr\)/);
assert.match(styles, /@media\(max-width:560px\)/);
assert.match(styles, /#virtual-exam-editor-page textarea\{min-height:76px/);
assert.match(styles, /#teacher-view:has\(#teacher-exams\.active\) \.teacher-page-head\{display:none\}/);
assert.match(styles, /\.virtual-settings-row\{grid-template-columns:130px 170px 150px 120px\}/);
assert.match(styles, /\.virtual-score-grid input\{width:140px/);
assert.match(styles, /\.virtual-editor-shell\{width:100%;max-width:none/);
assert.match(readFileSync(new URL("../index.html", import.meta.url), "utf8"), /fonts\.googleapis\.com\/css2\?family=Inter/);
assert.match(readFileSync(new URL("../index.html", import.meta.url), "utf8"), /virtual-exams\.js\?v=20261214-18/);

const draftMigration = readFileSync(new URL("../supabase/migrations/20261213020000_virtual_exam_drafts.sql", import.meta.url), "utf8");
assert.match(draftMigration, /create or replace function public\.save_independent_virtual_exam_draft/);
assert.match(draftMigration, /grant execute on function public\.save_independent_virtual_exam_draft/);
assert.match(draftMigration, /e\.course_id is null/);
assert.match(draftMigration, /array_position\(k\.answers,null\) is null/);
assert.match(draftMigration, /course_id,teacher_id,title/);
assert.match(source, /const VIRTUAL_EXAM_STEPS=\["Información general","Documentos y claves","Calificación","Participantes","Seguridad","Revisión y publicación"\]/);
assert.match(source, /id="virtual-exam-list-page"/);
assert.match(source, /id="virtual-exam-results-page"/);
assert.match(source, /id="virtual-exam-editor-page"/);
assert.match(source, /Guardar borrador/);
assert.match(source, /virtualSaveExam\(true\)/);
assert.match(source, /data-step-panel="6"/);
assert.match(source, /virtualLooseKeyArray/);
assert.equal((source.match(/function virtualRenderAssignees\(/g) || []).length, 1, "El selector de participantes debe tener una única implementación activa.");
assert.ok(source.indexOf('sb.rpc("save_independent_virtual_exam_draft"') < source.indexOf('sb.storage.from(VIRTUAL_EXAM_BUCKET).upload(virtualExamDraftPdfPath'), "El registro del examen debe existir antes de subir el PDF sujeto a RLS.");
assert.match(source, /upsert:Boolean\(virtualExamEditingId\)/, "Los PDF nuevos deben insertarse sin activar upsert.");
assert.match(source, /async function virtualCheckPdfExists\(path\)/, "El editor debe verificar el objeto PDF real en Storage.");
assert.match(source, /if\(publish&&!virtualExamPdfExists&&!file\)/, "La publicación debe exigir un PDF existente o uno recién seleccionado.");
assert.match(source, /pdf\?\.name\|\|\(virtualExamPdfExists\?"PDF existente guardado":"PDF pendiente de cargar"\)/, "La revisión no debe confundir la ruta guardada con un archivo almacenado.");
const pdfPolicyMigration = readFileSync(new URL("../supabase/migrations/20261213030000_virtual_exam_pdf_draft_access.sql", import.meta.url), "utf8");
assert.match(pdfPolicyMigration, /drop policy if exists virtual_exam_pdf_read_authorized on storage\.objects/);
assert.match(pdfPolicyMigration, /e\.teacher_id = auth\.uid\(\) and public\.is_teacher\(\)/);
assert.match(pdfPolicyMigration, /e\.published[\s\S]*?a\.student_id = auth\.uid\(\)/);
assert.match(pdfPolicyMigration, /e\.allow_download_before/);
assert.match(pdfPolicyMigration, /e\.allow_download_after/);
const publishDiagnosticsMigration = readFileSync(new URL("../supabase/migrations/20261213040000_virtual_exam_publish_diagnostics.sql", import.meta.url), "utf8");
assert.match(publishDiagnosticsMigration, /La clave de respuestas está incompleta/);
assert.match(publishDiagnosticsMigration, /El PDF no está guardado en el almacenamiento/);
assert.match(publishDiagnosticsMigration, /El examen no tiene estudiantes asignados/);
assert.match(source, /virtualExamOperationError\(error\)/, "La interfaz debe mostrar el motivo que devuelve Supabase.");
const pdfAmbiguityMigration = readFileSync(new URL("../supabase/migrations/20261213050000_fix_virtual_exam_pdf_path_ambiguity.sql", import.meta.url), "utf8");
assert.match(pdfAmbiguityMigration, /pdf_path=coalesce\(nullif\(trim\(\$3\)/, "La actualización del borrador debe leer el argumento PDF sin ambigüedad.");
assert.doesNotMatch(pdfAmbiguityMigration, /trim\(pdf_path\)/, "La función no debe volver a confundir el parámetro con la columna pdf_path.");

const studentListing = context.virtualStudentCard({ id: "exam-1", title: "Prueba de Física", description: "Evaluación", question_count: 20, duration_minutes: 45, grade_scale: 20, allow_download_after: false }, { id: "attempt-1", attempt_number: 1, status: "submitted", publish_results: true, show_answer_key: true, grade: 18, correct_count: 18, incorrect_count: 1, blank_count: 1, completion_reason: "submitted" }, "finished");
assert.match(studentListing, /Prueba de Física/);
assert.match(studentListing, /Finalizado/);
assert.match(studentListing, /20 preguntas/);
assert.match(studentListing, /45 min/);
assert.match(studentListing, /Ver resultado/);
assert.doesNotMatch(studentListing, /18 \/ 20|Correctas|Incorrectas|En blanco|Tiempo empleado|Entregado por ti|Intento 1|virtual-student-result|data-tone=/);
const studentCardSource=source.slice(source.indexOf("function virtualStudentCard("),source.indexOf("async function virtualStartStudentExam("));
assert.doesNotMatch(studentCardSource,/grade|correct_count|incorrect_count|blank_count|completion_reason|attempt_number|elapsed_seconds|virtual-student-result|virtualFormatExamElapsedTime/);
assert.match(studentCardSource,/Apertura ·/);
assert.match(studentCardSource,/Continuar examen/);
const startInfoSource=source.slice(source.indexOf("async function renderVirtualExamInfoPage("),source.indexOf("function virtualAppendStudentGrades("));
assert.doesNotMatch(startInfoSource,/virtual-exam-accept-conditions|virtual-info-accept|Recomendaciones técnicas|Resumen de la evaluación/);
assert.match(startInfoSource,/data-can-start="\$\{canStart\}"/);
assert.match(startInfoSource,/check_virtual_exam_start/);
assert.match(startInfoSource,/virtual-info-instructions"><h2>Instrucciones<\/h2><ul>/);
assert.match(startInfoSource,/virtual-info-start-form/);
assert.match(startInfoSource,/<\/aside><form class="virtual-info-start-form">[\s\S]*?data-can-start=/,"El botón debe quedar dentro del contenedor cuya distribución responsive lo controla.");
assert.deepEqual(Array.from(context.virtualExamInstructionItems("Lee cada pregunta. Selecciona una alternativa.")),["Lee cada pregunta.","Selecciona una alternativa."]);
assert.deepEqual(Array.from(context.virtualExamInstructionItems("• Lee la pregunta.\n- Marca una alternativa.")),["Lee la pregunta.","Marca una alternativa."]);
const standaloneResultSource=source.slice(source.indexOf("function virtualRenderStandaloneExamResult("),source.indexOf("function virtualInfoDate("));
assert.match(standaloneResultSource,/data-virtual-review/);
assert.match(standaloneResultSource,/data-virtual-pdf/);
const individualAttemptDetailSource=source.slice(source.indexOf("function virtualRenderAttemptDetail("),source.indexOf("function virtualRenderStandaloneExamResult("));
assert.match(individualAttemptDetailSource,/virtual-attempt-detail-meta/);
const scheduledCard=context.virtualStudentCard({id:"exam-scheduled",title:"Examen programado",question_count:10,duration_minutes:30,opens_at:"2026-12-25T10:00:00Z"},null,"scheduled");
assert.match(scheduledCard,/Programado/);
assert.match(scheduledCard,/Apertura/);
assert.doesNotMatch(scheduledCard,/data-virtual-info|Ver instrucciones/);
assert.match(context.virtualStudentCard({id:"exam-progress",title:"Examen en curso",question_count:10,duration_minutes:30},{id:"attempt-progress",status:"active",attempt_number:1},"progress"),/Continuar examen/);
assert.match(context.virtualStudentCard({id:"exam-finished",title:"Examen finalizado",question_count:10,duration_minutes:30},{id:"attempt-finished",status:"submitted",grade:20},"finished"),/Ver resultado/);
const personalAttempts=[
  {id:"a1",attempt_number:1,status:"submitted",grade:18,publish_results:true,elapsed_seconds:300,finished_at:"2026-12-14T13:00:00Z"},
  {id:"a2",attempt_number:2,status:"submitted",grade:19,publish_results:true,elapsed_seconds:400,finished_at:"2026-12-14T14:00:00Z"},
  {id:"a3",attempt_number:3,status:"submitted",grade:19,publish_results:true,elapsed_seconds:200,finished_at:"2026-12-14T15:00:00Z"},
  {id:"a4",attempt_number:4,status:"submitted",grade:19,publish_results:true,elapsed_seconds:200,finished_at:"2026-12-14T14:30:00Z"},
  {id:"a5",attempt_number:5,status:"submitted",grade:20,publish_results:false,elapsed_seconds:100,finished_at:"2026-12-14T16:00:00Z"},
  {id:"a6",attempt_number:6,status:"active",grade:20,publish_results:true}
];
const attemptRank=context.virtualStudentAttemptRank(personalAttempts);
assert.deepEqual(Array.from(attemptRank.graded,attempt=>attempt.id),["a4","a3","a2","a1"],"El ranking prioriza puntaje, menor tiempo y fecha más temprana.");
assert.equal(attemptRank.finalized.length,5,"El resumen cuenta todos los intentos finalizados, incluso sin resultados publicados.");
assert.equal(attemptRank.ordered.at(-1).id,"a5","Los resultados sin publicación quedan fuera de la comparación de puntajes.");
const rankingMarkup=context.virtualRenderAttemptRanking(personalAttempts,"a4",20);
assert.match(rankingMarkup,/Mejor puntaje/);
assert.match(rankingMarkup,/class="virtual-attempt-position gold"/);
assert.match(rankingMarkup,/class="virtual-attempt-position silver"/);
assert.match(rankingMarkup,/class="virtual-attempt-position bronze"/);
assert.match(rankingMarkup,/aria-pressed="true"/);
assert.match(rankingMarkup,/aria-label="Seleccionar intento 4/);
assert.match(rankingMarkup,/data-select-attempt="a4"/);
const selectedDetail=context.virtualRenderAttemptDetail({id:"exam-1",grade_scale:20,show_answer_key:true,allow_download_after:true},{id:"a4",attempt_number:4,status:"submitted",grade:19,publish_results:true,correct:15,incorrect:3,blank:2,elapsed_seconds:200,finished_at:"2026-12-14T14:30:00Z",completion_reason:"submitted",show_answer_key:true});
assert.match(selectedDetail,/19<span> \/ 20<\/span>/);
assert.match(selectedDetail,/Ver respuestas/);
assert.match(selectedDetail,/Descargar PDF/);
assert.match(selectedDetail,/00:03:20/);
const unpublishedDetail=context.virtualRenderAttemptDetail({id:"exam-1",grade_scale:20,show_answer_key:true,allow_download_after:false},{id:"hidden",attempt_number:5,status:"submitted",grade:20,publish_results:false,correct_count:10,incorrect_count:0,blank_count:0});
assert.match(unpublishedDetail,/se mostrará cuando sea publicado/);
assert.doesNotMatch(unpublishedDetail,/20 \/ 20|>10<|Ver respuestas/,"La vista individual debe respetar la publicación de resultados y claves.");
const performanceSource=source.slice(source.indexOf("function virtualRenderStandaloneExamResult("),source.indexOf("function virtualInfoDate("));
assert.doesNotMatch(performanceSource,/virtualRenderAttemptEvolutionChart|virtual-exam-evolution|virtual-performance-summary|ANÁLISIS DE RENDIMIENTO|Promedio de intentos|Ver resultado/);
assert.match(performanceSource,/is-single/);
assert.match(readFileSync(new URL("../styles.css",import.meta.url),"utf8"),/grid-template-columns:minmax\(0,2fr\) minmax\(0,3fr\)/);
assert.match(context.virtualExamCompletionLabel("tab_change"), /cambio de pestaña/i);
assert.equal(context.virtualExamCompletionLabel("Cambio de pestaña detectado."), "Cerrado por cambio de pestaña");
assert.equal(context.virtualExamCompletionLabel("fullscreen_exit"), "Cerrado por salir de pantalla completa");
assert.equal(context.virtualExamCompletionLabel("timeout"), "Tiempo agotado");
assert.equal(context.virtualExamCompletionLabel("manual_submit"), "Entregado por ti");
assert.doesNotMatch(context.virtualExamCompletionLabel("tab_change"), /fraude/i);
const availableCard=context.virtualStudentCard({id:"exam-info",title:"Examen",question_count:12,duration_minutes:30},null,"available");
assert.match(availableCard,/Ingresar al examen/);
assert.doesNotMatch(availableCard,/Examen independiente/);
assert.deepEqual(Array.from(context.virtualExamSecurityRules({end_on_tab_change:true,end_on_focus_loss:false,require_fullscreen:true,end_on_fullscreen_exit:false})), [
  "Cambiar de pestaña finalizará automáticamente tu examen.",
  "Debes permanecer en modo de pantalla completa durante toda la evaluación.",
  "No está permitido rendir el examen simultáneamente desde otros dispositivos o sesiones."
]);
assert.equal(context.virtualExamPoints(-0.25,"negative"),"−0.25");
assert.equal(context.virtualExamPoints(1.25,"negative"),"+1.25","El signo de configuración determina si la respuesta incorrecta bonifica o penaliza.");
assert.match(context.virtualStudentCard({ id: "exam-1", title: "Prueba", question_count: 20, duration_minutes: 45, grade_scale: 20 }, { id: "attempt-3", status: "active", expires_at: "2020-01-01T00:00:00Z" }, "finished", true), /Cierre pendiente de confirmación/);
assert.match(source, /setInterval\(\(\)=>\{if\(!document\.hidden/);
assert.equal(context.virtualStudentExamState({opens_at:null,closes_at:null},{status:"submitted"},{allowed:true,attempts_remaining:1}).label,"Disponible","Un intento anterior no debe ocultar disponibilidad cuando el servidor aún permite iniciar.");
assert.equal(context.virtualStudentExamState({opens_at:null,closes_at:null},null,{allowed:false,reason:"attempts_exhausted"}).label,"Intentos agotados");
assert.match(source, /show_answer_key/);
assert.doesNotMatch(source, /virtual-refresh-student/);
assert.match(source, /role="group" aria-label="Filtrar exámenes"/);
assert.match(styles, /\.virtual-student-exam-grid\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
assert.match(styles, /@media\(max-width:1200px\)\{\.virtual-student-exam-grid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}\}/);
assert.match(styles, /@media\(max-width:900px\)\{\.virtual-student-exam-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
assert.match(styles, /@media\(max-width:600px\)\{\.virtual-student-exam-grid\{grid-template-columns:1fr/);
assert.match(styles, /@media\(max-width:700px\)\{\.virtual-student-heading/);
assert.match(styles, /#student-view:has\(#student-exams\.active\)>.dashboard-head/);
assert.match(styles,/\.virtual-exam-info-content\{grid-template-columns:minmax\(0,1\.85fr\) minmax\(300px,1fr\)/);
assert.match(styles,/\.virtual-exam-info-facts\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
assert.match(styles,/\.virtual-exam-info-content \.virtual-info-instructions ul\{[^}]*list-style:disc/);
assert.match(styles,/\.virtual-exam-info-content \.virtual-info-start-button svg\{display:block;width:18px;height:18px;flex:0 0 18px/);

console.log("Exámenes virtuales: claves, RLS y flujo independiente de cursos validados.");
