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
assert.match(source, /create_independent_virtual_exam/);
assert.match(source, /\.is\("course_id",null\)/);
assert.match(source, /Seleccionar todos los estudiantes autorizados/);
assert.match(source, /set_independent_virtual_exam_assignments/);
assert.doesNotMatch(source.slice(source.indexOf('id="virtual-exam-create-form"'), source.indexOf('</form>')), /name="course_id"/);
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
assert.doesNotMatch(html, /Cursos con evaluaciones|teacher-exam-course-list/);

console.log("Exámenes virtuales: claves, RLS y flujo independiente de cursos validados.");
