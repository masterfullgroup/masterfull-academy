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

console.log("Exámenes virtuales: validación de claves e invariantes de seguridad aprobadas.");
