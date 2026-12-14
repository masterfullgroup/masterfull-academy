import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../virtual-exams.js", import.meta.url), "utf8");
const context = { window: { addEventListener() {} }, console };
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
assert.match(readFileSync(new URL("../index.html", import.meta.url), "utf8"), /virtual-exams\.js\?v=20261213-04/);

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

console.log("Exámenes virtuales: claves, RLS y flujo independiente de cursos validados.");
