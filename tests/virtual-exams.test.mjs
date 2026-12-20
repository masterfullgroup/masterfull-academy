import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../virtual-exams.js", import.meta.url), "utf8");
const context = { window: { addEventListener() {} }, console, esc: value => String(value ?? ""), translateError: () => "Error traducido" };
runInNewContext(source, context);

assert.equal(context.virtualDisplayExamTitle("EXAMEN DE ENTRADA 1"),"Examen de entrada 1","Los títulos totalmente en mayúsculas se presentan en estilo oración.");
assert.equal(context.virtualDisplayExamTitle("Simulacro de admisión N.° 01"),"Simulacro de admisión N.° 01","Los títulos que ya tienen mayúsculas y minúsculas se conservan.");
assert.equal(context.virtualFormatCompactExamScore(1520),"1,520","El puntaje máximo entero no muestra signo ni decimales innecesarios.");
assert.equal(context.virtualFormatCompactExamScore(95.25),"95.25","El formato compacto conserva los decimales reales cuando existen.");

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
assert.match(migration,/values \(e\.id, auth\.uid\(\), next_number, target_session_token, least\(now\(\) \+ make_interval\(mins => e\.duration_minutes\), coalesce\(e\.closes_at, 'infinity'::timestamptz\)\)\)/,"Cada intento nuevo recibe un vencimiento propio que respeta duración y cierre.");
assert.match(migration,/return jsonb_build_object\('attempt_id', a\.id, 'started_at', a\.started_at, 'expires_at', a\.expires_at, 'server_now', now\(\), 'status', a\.status, 'resumed', false/,"El inicio devuelve el ID y los tiempos del intento confirmado por el servidor.");

const studentStartFunction = migration.match(/create or replace function public\.start_virtual_exam[\s\S]*?\n\$\$;/)?.[0] || "";
assert.ok(studentStartFunction);
assert.doesNotMatch(studentStartFunction, /answer_key|answers'\s*,\s*k\./i, "La clave no debe regresar al navegador al iniciar.");

const independentMigration = readFileSync(new URL("../supabase/migrations/20261213010000_independent_virtual_exams.sql", import.meta.url), "utf8");
assert.match(independentMigration, /alter table public\.virtual_exams alter column course_id drop not null/);
assert.match(independentMigration, /create or replace function public\.create_independent_virtual_exam/);
assert.match(independentMigration, /values\(null,auth\.uid\(\)/);
assert.match(independentMigration, /create or replace function public\.update_independent_virtual_exam/);
assert.match(independentMigration, /create or replace function public\.delete_virtual_exam/);
const deleteFunction = independentMigration.match(/create or replace function public\.delete_virtual_exam[\s\S]*?\n\$\$;/)?.[0] || "";
assert.match(deleteFunction, /e\.teacher_id<>auth\.uid\(\) or not public\.is_teacher\(\)/, "El borrado debe validar rol y propiedad del examen.");
assert.match(deleteFunction, /if exists\(select 1 from public\.virtual_exam_attempts where exam_id=e\.id\) then raise exception 'No se puede eliminar un examen con intentos; archívalo para conservar su historial\.'/i, "La RPC anterior protegia por diseño los exámenes con intentos.");
const historyDeletionMigration=readFileSync(new URL("../supabase/migrations/20261215000000_allow_confirmed_virtual_exam_history_deletion.sql",import.meta.url),"utf8");
assert.match(historyDeletionMigration,/e\.teacher_id <> auth\.uid\(\) or not public\.is_teacher\(\)/,"El borrado destructivo debe validar profesor y propiedad.");
assert.match(historyDeletionMigration,/if e\.course_id is not null then[\s\S]*?Solo se pueden eliminar exámenes independientes/);
assert.match(historyDeletionMigration,/delete from public\.virtual_exam_security_events where exam_id = e\.id/);
assert.match(historyDeletionMigration,/delete from public\.virtual_exam_attempts where exam_id = e\.id/);
assert.match(historyDeletionMigration,/delete from storage\.objects[\s\S]*?delete from public\.virtual_exams where id = e\.id/);
assert.match(historyDeletionMigration,/grant execute on function public\.delete_virtual_exam\(uuid\) to authenticated/);
const deleteDiagnosticsMigration=readFileSync(new URL("../supabase/migrations/20261215010000_virtual_exam_delete_auth_diagnostics.sql",import.meta.url),"utf8");
assert.match(deleteDiagnosticsMigration,/if auth\.uid\(\) is null then[\s\S]*?Sesión no válida/);
assert.match(deleteDiagnosticsMigration,/e\.teacher_id is distinct from auth\.uid\(\)[\s\S]*?No eres el propietario/);
assert.match(independentMigration, /create or replace function public\.set_independent_virtual_exam_assignments/);
assert.match(independentMigration, /e\.course_id is null and public\.is_virtual_exam_assigned/);
assert.match(independentMigration, /published_at timestamptz/);
assert.match(independentMigration, /p\.role='student'/);
const createGrant = independentMigration.match(/grant execute on function public\.create_independent_virtual_exam\(([^)]*)\)/)?.[1] || "";
assert.equal((createGrant.match(/boolean/g) || []).length, 9, "La firma de permisos debe coincidir con los nueve controles booleanos de creación.");
assert.match(source, /save_independent_virtual_exam_draft/);
assert.match(source, /function virtualOpenExamActionMenu\(/, "Las acciones administrativas se renderizan en un menú flotante.");
assert.match(source, /position=\"menu\"|setAttribute\("role","menu"\)/, "El portal de acciones expone semántica de menú accesible.");
assert.match(source, /data-exam-page/, "La lista administrativa ofrece paginación.");
assert.match(source, /data-exam-archived/, "Los indicadores incluyen archivados.");
assert.match(source, /function virtualConfirmTeacherAction\(/, "Las operaciones sensibles usan diálogo de confirmación.");
assert.match(source, /function virtualShowTeacherToast\(/, "Las operaciones administrativas notifican su resultado.");
assert.equal(context.virtualExamOperationError({ code: "55000", message: "El examen conserva historial protegido (4 intentos, 0 incidencias y 0 autorizaciones). Archívalo para conservar esos registros." }), "Este examen tiene historial académico o de seguridad. No se borró ningún dato; archívalo para conservarlo.");
assert.equal(context.virtualExamOperationError({ code: "42501", message: "Examen no autorizado." }), "Supabase denegó la operación. No se borró el examen; revisa el rol y los permisos indicados en el registro técnico.");
assert.equal(context.virtualExamOperationError({ code: "42501", message: "No eres el propietario de este examen." }), "Este examen pertenece a otra cuenta de profesor; no se eliminó ningún dato.");
assert.equal(context.virtualExamOperationError({ code: "28000", message: "Sesión no válida. Inicia sesión y vuelve a intentarlo." }), "Tu sesión venció. Vuelve a iniciar sesión y reintenta la eliminación.");
assert.doesNotMatch(source,/virtual-delete-confirm-word|Escribe <strong>ELIMINAR<\/strong>/,"El borrado directo no debe pedir una palabra de confirmación.");
const directDeleteSource=source.slice(source.indexOf("async function virtualDeleteExam("),source.indexOf("function virtualOpenExamActionMenu("));
assert.match(directDeleteSource,/sb\.rpc\("delete_virtual_exam"/);
assert.match(directDeleteSource,/virtualConfirmTeacherAction/,"La eliminación definitiva requiere una confirmación explícita.");
assert.match(directDeleteSource,/confirm_test_history:confirmTestHistory/);
assert.match(directDeleteSource,/kind:"delete-test"/);
assert.match(directDeleteSource,/virtualDeleteExam\(examId,true,true\)/,"Una sola confirmación autoriza el borrado del examen de prueba y su historial.");
assert.doesNotMatch(directDeleteSource,/requiresTestConfirmation/,"El borrado no debe abrir una segunda ventana de confirmación.");
assert.match(source,/kind==="delete-test"/);
assert.match(source,/Eliminar definitivamente/);
assert.match(source,/Solo continúa si este es un registro de prueba/);
assert.doesNotMatch(source,/Confirmar y borrar historial/);
assert.equal((source.match(/async function virtualDeleteExam\(/g)||[]).length,1,"La ruta de borrado segura no debe ser reemplazada por otra función homónima.");
assert.match(deleteDiagnosticsMigration,/No eres el propietario de este examen/);
const adminDeleteMigration=readFileSync(new URL("../supabase/migrations/20261215020000_allow_admin_virtual_exam_deletion.sql",import.meta.url),"utf8");
assert.match(adminDeleteMigration,/select p\.role into caller_role/);
assert.match(adminDeleteMigration,/if caller_role = 'admin' then[\s\S]*?elsif not public\.is_teacher\(\)[\s\S]*?elsif e\.teacher_id is distinct from auth\.uid\(\)/,"Los administradores pueden gestionar exámenes de otros profesores y los profesores solo los suyos.");
assert.doesNotMatch(adminDeleteMigration,/is_teacher\(auth\.uid\(\)\)/,"La función de rol usa la firma existente sin parámetros.");
const storageDeletionMigration=readFileSync(new URL("../supabase/migrations/20261215030000_secure_virtual_exam_pdf_deletion.sql",import.meta.url),"utf8");
const safeDeleteFunction=storageDeletionMigration.match(/create function public\.delete_virtual_exam[\s\S]*?\n\$\$;/)?.[0]||"";
assert.ok(safeDeleteFunction);
assert.doesNotMatch(safeDeleteFunction,/delete\s+from\s+storage\.objects/i,"La función SQL no debe eliminar archivos directamente de Storage.");
assert.doesNotMatch(safeDeleteFunction,/delete\s+from\s+public\.virtual_exam_attempts/i,"El borrado debe conservar el historial académico.");
assert.match(safeDeleteFunction,/El examen conserva historial protegido[\s\S]*?Archívalo para conservar esos registros/);
assert.match(safeDeleteFunction,/pg_advisory_xact_lock[\s\S]*?pdf_is_shared/);
assert.match(safeDeleteFunction,/virtual_exam_pdf_cleanup_jobs[\s\S]*?pdf_shared/);
assert.match(storageDeletionMigration,/create policy virtual_exam_pdf_cleanup_delete on storage\.objects[\s\S]*?for delete to authenticated/);
assert.match(storageDeletionMigration,/create policy virtual_exam_pdf_cleanup_select on storage\.objects[\s\S]*?for select to authenticated/);
assert.match(storageDeletionMigration,/finish_virtual_exam_pdf_cleanup/);
assert.match(storageDeletionMigration,/record_virtual_exam_pdf_cleanup_failure/);
assert.match(storageDeletionMigration,/prevent_reuse_of_pending_exam_pdf/);
const testHistoryDeletionMigration=readFileSync(new URL("../supabase/migrations/20261215040000_allow_confirmed_test_exam_history_deletion.sql",import.meta.url),"utf8");
const confirmedDeleteFunction=testHistoryDeletionMigration.match(/create function public\.delete_virtual_exam[\s\S]*?\n\$\$;/)?.[0]||"";
assert.ok(confirmedDeleteFunction,"La migración nueva debe definir la RPC de borrado confirmada.");
assert.match(confirmedDeleteFunction,/confirm_test_history boolean/);
assert.match(confirmedDeleteFunction,/if \(attempt_count > 0 or event_count > 0 or authorization_count > 0\) and not coalesce\(confirm_test_history,false\) then[\s\S]*?using errcode = '55000'/,"El borrado ordinario debe bloquear y explicar la conservación del historial.");
assert.match(confirmedDeleteFunction,/if confirm_test_history and \(attempt_count > 0 or event_count > 0 or authorization_count > 0\) then[\s\S]*?virtual_exam_test_deletion_audit[\s\S]*?delete from public\.virtual_exam_security_events[\s\S]*?delete from public\.virtual_exam_attempts/,"Solo la confirmación de registro de prueba puede borrar historial y debe auditarse.");
assert.match(confirmedDeleteFunction,/active_attempt_count > 0[\s\S]*?No se puede eliminar el examen mientras haya intentos activos/);
assert.doesNotMatch(confirmedDeleteFunction,/delete\s+from\s+storage\.objects/i,"La RPC nunca debe borrar objetos directamente en Storage.");
assert.match(testHistoryDeletionMigration,/enable row level security/);
assert.match(testHistoryDeletionMigration,/revoke all on public\.virtual_exam_test_deletion_audit from public, anon, authenticated/);
assert.match(testHistoryDeletionMigration,/grant execute on function public\.delete_virtual_exam\(uuid,boolean\) to authenticated/);
assert.match(source,/\.from\(VIRTUAL_EXAM_BUCKET\)\.remove\(\[job\.pdf_path\]\)/,"El frontend elimina archivos mediante la API de Storage.");
assert.match(source,/list_virtual_exam_pdf_cleanup_jobs/);
assert.match(source,/http_status:error\?\.status/);
assert.match(source,/details:error\?\.details/);
assert.match(source,/hint:error\?\.hint/);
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
assert.match(styles, /\.virtual-action-portal\{position:fixed;z-index:12000/, "El menú debe escapar del overflow de tabla mediante posicionamiento flotante.");
assert.match(styles, /\.virtual-exam-pagination\{display:flex/, "Los controles de paginación deben tener estilo y espacio propios.");
assert.match(styles, /@media\(max-width:600px\)\{\.virtual-list-heading/, "La página de administración adapta sus controles a móvil.");
assert.match(styles, /body\.teacher-shell-mode\.app-shell-mode:has\(\.shell-teacher-nav\) \.shell-nav-item\.active/, "El ajuste de navegación queda limitado al sidebar del profesor.");
assert.match(styles, /\.virtual-wizard-layout\{[^}]*grid-template-columns:260px minmax\(0,1fr\)/);
assert.match(styles, /@media\(max-width:820px\)\{\.virtual-wizard-layout\{grid-template-columns:minmax\(0,1fr\)/);
assert.match(styles, /@media\(max-width:560px\)/);
assert.match(styles, /#virtual-exam-editor-page textarea\{min-height:76px/);
assert.match(styles, /#teacher-view:has\(#teacher-exams\.active\) \.teacher-page-head\{display:none\}/);
assert.match(styles, /\.virtual-settings-row\{grid-template-columns:130px 170px 150px 120px\}/);
assert.match(styles, /\.virtual-score-grid input\{width:140px/);
assert.match(styles, /\.virtual-editor-shell\{width:100%;max-width:none/);
assert.match(readFileSync(new URL("../index.html", import.meta.url), "utf8"), /fonts\.googleapis\.com\/css2\?family=Inter/);
assert.match(readFileSync(new URL("../index.html", import.meta.url), "utf8"), /virtual-exams\.js\?v=20261216-13/);
const attemptNumberMigration=readFileSync(new URL("../supabase/migrations/20261216020000_virtual_exam_start_returns_attempt_number.sql",import.meta.url),"utf8");
assert.match(attemptNumberMigration,/return jsonb_build_object\('attempt_id', a\.id, 'attempt_number', a\.attempt_number[\s\S]*?'resumed', true/,"Al reanudar, el servidor devuelve el número cronológico del intento existente.");
assert.match(attemptNumberMigration,/return jsonb_build_object\('attempt_id', a\.id, 'attempt_number', a\.attempt_number[\s\S]*?'resumed', false/,"Al crear un intento, el servidor devuelve su número cronológico real.");
assert.match(attemptNumberMigration,/pg_advisory_xact_lock[\s\S]*?where exam_id = e\.id and student_id = auth\.uid\(\) and status = 'active'/,"La migración conserva el bloqueo contra dos intentos activos simultáneos.");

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
assert.doesNotMatch(studentCardSource,/grade|correct_count|incorrect_count|blank_count|completion_reason|attempt_number|elapsed_seconds|virtualFormatExamElapsedTime/);
assert.match(studentCardSource,/Apertura ·/);
assert.match(studentCardSource,/Continuar examen/);
const availableWithHistory=context.virtualStudentCard({id:"exam-available-with-history",title:"Examen con otro intento disponible",question_count:20,duration_minutes:45},null,"available",false,{id:"prior-attempt",attempt_number:1,status:"submitted"});
assert.match(availableWithHistory,/Ingresar al examen/,"El estudiante conserva el acceso al nuevo intento.");
assert.match(availableWithHistory,/data-virtual-results="exam-available-with-history" data-result-attempt="prior-attempt"[^>]*>.*?Ver mis resultados/,"El resultado anterior se puede abrir por separado sin acabar los intentos disponibles.");
assert.equal((availableWithHistory.match(/data-virtual-info=/g)||[]).length,1,"La tarjeta mantiene una única acción para iniciar el examen.");
const scheduledWithHistory=context.virtualStudentCard({id:"exam-scheduled-with-history",title:"Examen reprogramado",question_count:20,duration_minutes:45},null,"scheduled",false,{id:"scheduled-prior-attempt",status:"submitted"});
assert.match(scheduledWithHistory,/Ver mis resultados/,"También se pueden consultar resultados previos si el nuevo periodo aún no abre.");
const resultsOpens=[];
context.virtualPersistLastExamResult=attempt=>resultsOpens.push(["persist",attempt.id]);
context.virtualRenderStandaloneExamResult=(exam,attempt)=>resultsOpens.push(["render",exam.id,attempt.id]);
runInNewContext('virtualStudentExams=[{id:"exam-with-history",title:"Examen"}];virtualStudentAttempts=[{id:"prior-attempt",exam_id:"exam-with-history",status:"submitted"},{id:"active-attempt",exam_id:"exam-with-history",status:"active"}]',context);
assert.equal(context.virtualOpenStudentExamResults("exam-with-history","prior-attempt"),true);
assert.deepEqual(resultsOpens,[["persist","prior-attempt"],["render","exam-with-history","prior-attempt"]],"La acción abre directamente el historial del intento seleccionado sin iniciar otro.");
assert.equal(context.virtualOpenStudentExamResults("exam-with-history","active-attempt"),false,"La tarjeta no debe ofrecer como resultado un intento activo.");
const directResultsSource=source.slice(source.indexOf("function virtualOpenStudentExamResults("),source.indexOf("async function virtualStartStudentExam("));
assert.doesNotMatch(directResultsSource,/virtualStartStudentExam|start_virtual_exam/,"Abrir resultados no debe consumir un intento.");
const startInfoSource=source.slice(source.indexOf("async function renderVirtualExamInfoPage("),source.indexOf("function virtualAppendStudentGrades("));
assert.doesNotMatch(startInfoSource,/virtual-exam-accept-conditions|virtual-info-accept|Recomendaciones técnicas|Resumen de la evaluación/);
assert.match(startInfoSource,/data-can-start="\$\{canStart\}"/);
assert.match(startInfoSource,/check_virtual_exam_start/);
assert.match(startInfoSource,/virtual-info-instructions"><h2>Instrucciones<\/h2><ul>/);
assert.match(startInfoSource,/virtual-info-start-form/);
assert.match(startInfoSource,/<\/aside><form class="virtual-info-start-form">[\s\S]*?data-can-start=/,"El botón debe quedar dentro del contenedor cuya distribución responsive lo controla.");
assert.match(startInfoSource,/if\(securityPanel\)infoColumns\.after\(securityPanel\);[\s\S]*?\.after\(startForm\)/,"La seguridad y el botón de inicio se ubican debajo de las columnas principales.");
assert.match(startInfoSource,/instructionMarkup=instructionItems\.map\(item=>`<li><svg/,"Las instrucciones mantienen iconos lineales sin dependencias externas.");
assert.match(startInfoSource,/<button type="button" class="virtual-info-back" data-back-to-exams>[\s\S]*?<\/button><header class="virtual-exam-info-hero">/,"La navegación queda fuera de la cabecera institucional.");
assert.match(startInfoSource,/<h1>\$\{esc\(virtualDisplayExamTitle\(exam\.title\)\)\}<\/h1>/,"El encabezado muestra el título en estilo oración.");
assert.match(startInfoSource,/class="virtual-info-fact-label">Preguntas<\/span><strong>\$\{exam\.question_count\}<\/strong><small>en total/);
assert.match(startInfoSource,/class="virtual-info-fact-label">Duración<\/span><strong>\$\{exam\.duration_minutes\}<\/strong><small>minutos/);
assert.match(startInfoSource,/class="virtual-info-fact-label">\$\{attemptsLabel\}<\/span><strong>\$\{esc\(attemptValue\)\}<\/strong><small>de \$\{attemptsAllowed\} permitidos/);
assert.match(startInfoSource,/class="virtual-info-fact-label">Puntaje máximo<\/span><strong>\$\{scoreMax\}<\/strong><small>puntos/);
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
assert.match(context.virtualStudentCard({id:"exam-progress-history",title:"Examen en curso",question_count:10,duration_minutes:30},{id:"attempt-active",status:"active",attempt_number:2},"progress",false,{id:"attempt-finished",status:"submitted",attempt_number:1}),/Ver mis resultados/);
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
assert.match(selectedDetail,/data-virtual-retry="exam-1"[^>]*disabled aria-busy="true"/);
assert.match(selectedDetail,/M20 7v5h-5/);
assert.match(selectedDetail,/00:03:20/);
assert.equal(JSON.stringify(context.virtualRetryAttemptAvailability({allowed:true,active_attempt:false,attempts_remaining:2})),JSON.stringify({remaining:2,canRetry:true}));
assert.equal(JSON.stringify(context.virtualRetryAttemptAvailability({allowed:true,active_attempt:false,attempts_remaining:0})),JSON.stringify({remaining:0,canRetry:false}));
assert.equal(JSON.stringify(context.virtualRetryAttemptAvailability({allowed:true,active_attempt:true,attempts_remaining:2})),JSON.stringify({remaining:2,canRetry:false}));
assert.equal(JSON.stringify(context.virtualRetryAttemptAvailability({allowed:false,active_attempt:false,attempts_remaining:2})),JSON.stringify({remaining:2,canRetry:false}));
assert.equal(context.virtualRetryAvailabilityMessage({reason:"attempts_exhausted"},{remaining:0,canRetry:false}),"Alcanzaste el límite permitido de intentos.");
const canonicalAttempt=context.virtualNormalizeStudentAttemptResult({id:"exam-1"},{id:"a6",exam_id:"exam-1",attempt_number:null,status:"submitted"},[{id:"a6",exam_id:"exam-1",attempt_number:6,status:"submitted"}]);
assert.equal(canonicalAttempt.attempt_number,6,"Un dato de resultado incompleto no debe reemplazar el número cronológico guardado por el servidor.");
assert.equal(context.virtualStudentAttemptNumber({attempt_number:null}),null,"El sistema no debe inventar el número de intento desde la posición del ranking.");
const unpublishedDetail=context.virtualRenderAttemptDetail({id:"exam-1",grade_scale:20,show_answer_key:true,allow_download_after:false},{id:"hidden",attempt_number:5,status:"submitted",grade:20,publish_results:false,correct_count:10,incorrect_count:0,blank_count:0});
assert.match(unpublishedDetail,/se mostrará cuando sea publicado/);
assert.doesNotMatch(unpublishedDetail,/20 \/ 20|>10<|data-show-key="true"/,"La vista no debe publicar notas ni claves antes de que se autoricen.");
assert.match(unpublishedDetail,/Ver respuestas/,"El alumno puede consultar sus propias alternativas aunque la clave siga oculta.");
assert.match(unpublishedDetail,/Resultado del intento <span>5<\/span>/);
assert.match(unpublishedDetail,/data-virtual-retry="exam-1"/);
const performanceSource=source.slice(source.indexOf("function virtualRenderStandaloneExamResult("),source.indexOf("function virtualInfoDate("));
assert.doesNotMatch(performanceSource,/virtualRenderAttemptEvolutionChart|virtual-exam-evolution|virtual-performance-summary|ANÁLISIS DE RENDIMIENTO|Promedio de intentos|Ver resultado/);
assert.match(performanceSource,/is-single/);
assert.match(readFileSync(new URL("../styles.css",import.meta.url),"utf8"),/grid-template-columns:minmax\(0,2fr\) minmax\(0,3fr\)/);
assert.match(context.virtualExamCompletionLabel("tab_change"), /cambio de pestaña/i);
assert.equal(context.virtualExamCompletionLabel("Cambio de pestaña detectado."), "Finalizado por cambio de pestaña");
assert.equal(context.virtualExamCompletionLabel("focus_loss"), "Finalizado por cambio de ventana");
assert.equal(context.virtualExamCompletionLabel("Pérdida de foco detectada."), "Finalizado por cambio de ventana");
assert.equal(context.virtualExamCompletionLabel("Cambio de ventana detectado."), "Finalizado por cambio de ventana");
assert.equal(context.virtualExamCompletionLabel("fullscreen_exit"), "Finalizado por salir de pantalla completa");
assert.equal(context.virtualExamCompletionLabel("timeout"), "Finalizado por tiempo agotado");
assert.equal(context.virtualExamCompletionLabel("El tiempo terminó."), "Finalizado por tiempo agotado");
assert.equal(context.virtualExamCompletionLabel("manual_submit"), "Entregado voluntariamente");
assert.equal(context.virtualExamCompletionLabel("Entregado por el alumno."), "Entregado voluntariamente");
assert.equal(context.virtualExamCompletionLabel("submitted",true), "Finalizado por tiempo agotado");
assert.doesNotMatch(context.virtualExamCompletionLabel("tab_change"), /fraude/i);
assert.equal(context.virtualExamStatusLabel("submitted"), "Entregado");
assert.equal(context.virtualExamStatusLabel("terminated"), "Finalizado");
assert.equal(context.virtualExamStatusLabel("active"), "En curso");
assert.equal(context.virtualExamStatusLabel("unexpected"), "Estado no disponible", "Los códigos desconocidos tampoco deben mostrarse en inglés.");
assert.equal(context.virtualExamIncidentLabel("focus_loss"), "Cambio de ventana");
assert.equal(context.virtualExamIncidentLabel("tab_change"), "Cambio de pestaña");
assert.equal(context.virtualExamIncidentLabel("unexpected"), "Otro evento", "Los tipos desconocidos deben mostrarse en español.");
assert.match(source, /virtualExamStatusLabel\(attempt\.status\)/, "La tabla de resultados traduce los estados del servidor.");
assert.match(source, /virtualExamIncidentLabel\(event\.event_type\)/, "La tabla de incidencias traduce el tipo de evento.");
assert.match(source, /virtualExamCompletionLabel\(attempt\.completion_reason\)/, "La tabla traduce los motivos de finalización.");
const appSource=readFileSync(new URL("../app.js",import.meta.url),"utf8");
assert.match(appSource,/g\.completionReason \? virtualExamCompletionLabel\(g\.completionReason\)/,"Los reportes exportados usan las mismas etiquetas centralizadas.");
const availableCard=context.virtualStudentCard({id:"exam-info",title:"Examen",question_count:12,duration_minutes:30},null,"available");
assert.match(availableCard,/Ingresar al examen/);
assert.doesNotMatch(availableCard,/Examen independiente/);
assert.deepEqual(Array.from(context.virtualExamSecurityRules({end_on_tab_change:true,end_on_focus_loss:false,require_fullscreen:true,end_on_fullscreen_exit:false})), [
  "Si cambias de pestaña, el examen finalizará.",
  "Mantén el examen en pantalla completa.",
  "Rinde el examen desde una sola sesión."
]);
assert.deepEqual(Array.from(context.virtualExamSecurityRules({end_on_tab_change:true,end_on_focus_loss:true,require_fullscreen:true,end_on_fullscreen_exit:true})), [
  "No cambies a otra pestaña o ventana; el examen finalizará.",
  "Mantén el examen en pantalla completa; salir hará que finalice.",
  "Rinde el examen desde una sola sesión."
], "Las advertencias activas se agrupan y la pantalla completa explica su regla de salida.");
assert.deepEqual(Array.from(context.virtualExamSecurityRules({end_on_tab_change:false,end_on_focus_loss:false,require_fullscreen:false,end_on_fullscreen_exit:true})), [
  "Si entras en pantalla completa, salir hará que finalice el examen.",
  "Rinde el examen desde una sola sesión."
], "Solo se muestran reglas activas y la salida de pantalla completa conserva su independencia.");
assert.match(source,/aria-describedby="virtual-security-fullscreen-help"/);
assert.match(source,/id="virtual-security-fullscreen-help"/);
assert.match(source,/Estas reglas se aplican solo mientras el estudiante rinde el examen\./);
assert.match(source,/Reglas durante el examen<\/h2><p class="virtual-info-security-scope">Se aplican solo mientras rindes el examen\./);
assert.doesNotMatch(source,/Finalizar por pérdida de foco|detección de procesos externos|eventos de visibilidad/);
assert.match(styles,/\.virtual-security-rule-group input:focus-visible\+\.virtual-switch\{outline:3px solid/);
assert.match(styles,/@media\(forced-colors:active\)\{\.virtual-security-rule-group \.virtual-switch/);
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
assert.match(styles,/\.virtual-exam-info-page \.virtual-exam-info-content\{grid-template-columns:minmax\(0,3fr\) minmax\(260px,2fr\)/);
assert.match(styles,/\.virtual-exam-info-page>\.virtual-info-security\{/);
assert.match(styles,/--exam-start:#e52427/);
assert.match(styles,/\.virtual-exam-info-facts\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
assert.match(styles,/\.virtual-exam-info-page \.virtual-exam-info-facts\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/,"La sección superior usa cuatro tarjetas en escritorio.");
assert.match(styles,/@media\(max-width:900px\)\{\.virtual-exam-info-page \.virtual-exam-info-facts\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/,"Las tarjetas se redistribuyen en tablet.");
assert.match(styles,/@media\(max-width:380px\)\{\.virtual-exam-info-page \.virtual-exam-info-facts\{grid-template-columns:minmax\(0,1fr\)\}/,"En celulares pequeños las tarjetas se apilan en una columna.");
assert.match(styles,/\.virtual-exam-info-page \.virtual-exam-info-heading h1\{[^}]*font-weight:600/);
assert.match(styles,/\.virtual-exam-info-page\{[^}]*box-sizing:border-box/,"El contenedor no debe desbordar horizontalmente en celular al sumar el padding.");
assert.match(styles,/\.virtual-exam-info-content \.virtual-info-instructions ul\{[^}]*list-style:disc/);
assert.match(styles,/\.virtual-exam-info-content \.virtual-info-start-button svg\{display:block;width:18px;height:18px;flex:0 0 18px/);
assert.match(styles,/\.virtual-attempt-detail-actions \.virtual-retry-button\{border:1px solid #ad2f3d;background:#c33b4a;color:#fff/);
assert.match(styles,/#virtual-exam-result-content \.virtual-attempt-detail-actions \.virtual-retry-button:not\(:disabled\)\{border-color:#a72c3a;background:#c43143;color:#fff/);
assert.match(styles,/#virtual-exam-result-content \.virtual-attempt-detail-actions \.virtual-retry-button:not\(:disabled\)\{border-color:#a72c3a!important;background:#c43143!important;color:#fff!important/);
assert.match(styles,/\.virtual-attempt-detail-actions \.virtual-retry-button\[aria-busy="true"\] svg\{animation:virtual-retry-spin/);
const resultDetailSource=source.slice(source.indexOf("function virtualRenderAttemptDetail"),source.indexOf("function virtualRetryAvailabilityMessage"));
assert.ok(resultDetailSource.indexOf("data-virtual-pdf")<resultDetailSource.indexOf('class="virtual-retry-action"'),"Descargar PDF debe quedar antes de la acción principal.");
assert.ok(resultDetailSource.indexOf('class="virtual-retry-action"')<resultDetailSource.indexOf('id="virtual-retry-status"'),"Los intentos restantes deben mostrarse debajo del botón principal.");
assert.match(styles,/\.virtual-attempt-detail-actions \.virtual-retry-button\{box-sizing:border-box;height:48px;min-height:48px;[^}]*font-size:16px;font-weight:600/);
assert.match(styles,/\.virtual-attempt-detail-actions \.virtual-retry-button:hover:not\(:disabled\)\{border-color:#992936;background:#ad2f3d/);
assert.match(styles,/\.virtual-attempt-detail-actions \.virtual-retry-button:disabled\{border-color:#c9d3d8;background:#e8edef;color:#52636c/);
assert.match(styles,/\.virtual-attempt-detail-actions \.virtual-retry-button:active:not\(:disabled\)\{transform:none\}/);
assert.match(selectedDetail,/class="btn secondary result-action-download"/);
assert.match(selectedDetail,/class="btn secondary result-action-review"/);
assert.match(selectedDetail,/class="virtual-retry-arrow"/);
assert.match(styles,/\.virtual-attempt-detail-actions \.result-action-download\{order:1;border:1px solid #[0-9a-f]+;background:#[0-9a-f]+;color:#[0-9a-f]+\}/i);
assert.match(styles,/\.virtual-attempt-detail-actions \.result-action-review\{border:1px solid #[0-9a-f]+;background:#[0-9a-f]+;color:#[0-9a-f]+\}/i);
assert.match(styles,/\.virtual-attempt-detail-actions>\.virtual-retry-action\{order:3;[^}]*border-left:1px solid/);
assert.match(styles,/@media\(max-width:760px\)[\s\S]*?\.virtual-attempt-detail-actions>\.virtual-retry-action\{grid-column:1\/-1;grid-row:1/);
assert.match(styles,/@media\(max-width:420px\)[\s\S]*?\.virtual-attempt-detail-actions>\[data-review-container\]\{grid-row:3\}/);
assert.match(source,/virtualStartStudentExam\(retryButton\.dataset\.virtualRetry,\{direct:true,triggerButton:retryButton,statusNode:status\}\)/,"Realizar otro intento debe iniciar directamente el flujo seguro del examen.");
assert.match(source,/if\(direct\)\{virtualClearLastExamResult\(\);document\.body\.classList\.remove\("virtual-exam-result-mode"\);\}/,"La pantalla de resultados se cierra solo tras confirmar el inicio seguro del nuevo intento.");
assert.match(source,/check_virtual_exam_start",\{target_exam_id:exam\.id,target_session_token:null\}/);
assert.match(source,/eligibility\?\.attempts_remaining/);
assert.match(source,/data-close-editor aria-label="Cerrar editor"/,"El editor debe mostrar un control claro para cerrar.");
assert.match(source,/page\.querySelector\("\[data-close-editor\]"\)\.addEventListener\("click",virtualShowExamList\)/,"La X debe regresar a la lista de exámenes.");

{
  const storageCalls=[],rpcCalls=[];let fileExists=true;
  context.currentUser={id:"teacher-test",role:"teacher"};
  context.sb={
    storage:{from(bucket){assert.equal(bucket,"virtual-exam-pdfs");return {
      async list(folder,options){storageCalls.push(["list",folder,options]);return {data:fileExists?[{name:"test.pdf"}]:[],error:null};},
      async remove(paths){storageCalls.push(["remove",paths]);fileExists=false;return {data:[{name:"test.pdf"}],error:null};}
    };}},
    async rpc(name,args){rpcCalls.push([name,args]);return {data:{status:"completed"},error:null};}
  };
  const cleanup=await context.virtualProcessExamPdfCleanup({job_id:"job-test",pdf_path:"teacher-test/test.pdf"},{quiet:true});
  assert.equal(cleanup.status,"completed");
  assert.equal(
    JSON.stringify(storageCalls.filter(([operation])=>operation==="remove")),
    JSON.stringify([["remove",["teacher-test/test.pdf"]]]),
    "El PDF se elimina a través de la API oficial de Storage."
  );
  assert.equal(rpcCalls.at(-1)[0],"finish_virtual_exam_pdf_cleanup","El trabajo solo se completa después de confirmar la ausencia del archivo.");
}

console.log("Exámenes virtuales: claves, RLS y flujo independiente de cursos validados.");
