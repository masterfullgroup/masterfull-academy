import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const appSource = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
const examSource = fs.readFileSync(new URL("../virtual-exams.js", import.meta.url), "utf8");
const authHelper = appSource.match(/function shouldIgnoreSupabaseAuthEvent\(event, session, user\) \{[\s\S]*?\n\}/)?.[0];
const routeHelper = examSource.match(/function shouldRestoreVirtualStudentExamInfo\(activeTab, examId\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(authHelper, "Debe existir una política explícita para eventos de sesión sin cambio de identidad.");
assert.ok(routeHelper, "Debe existir una política explícita para conservar la ruta informativa del examen.");

const context = vm.createContext({});
vm.runInContext(`${authHelper}\n${routeHelper}`, context);
for (const role of ["student", "teacher"]) {
  const user = { id: `user-${role}`, role };
  const session = { user: { id: user.id } };
  assert.equal(context.shouldIgnoreSupabaseAuthEvent("TOKEN_REFRESHED", session, user), true,
    `${role}: renovar el token no debe iniciar un render o una navegación.`);
  assert.equal(context.shouldIgnoreSupabaseAuthEvent("SIGNED_IN", session, user), true,
    `${role}: una notificación de inicio repetida para la misma identidad no debe reiniciar la vista.`);
  assert.equal(context.shouldIgnoreSupabaseAuthEvent("SIGNED_IN", { user: { id: "another-user" } }, user), false,
    `${role}: un cambio real de identidad debe actualizar el panel.`);
}
assert.equal(context.shouldIgnoreSupabaseAuthEvent("USER_UPDATED", { user: { id: "user-student" } }, { id: "user-student" }), false,
  "Los cambios reales de perfil deben actualizar la identidad visible.");
assert.equal(context.shouldIgnoreSupabaseAuthEvent("SIGNED_OUT", null, { id: "user-student" }), false,
  "El cierre de sesión debe limpiar y mostrar la pantalla de acceso.");
assert.equal(context.shouldRestoreVirtualStudentExamInfo("student-exams", "exam-1"), true,
  "La página informativa del examen debe restaurarse dentro de Exámenes.");
assert.equal(context.shouldRestoreVirtualStudentExamInfo("student-courses", "exam-1"), false,
  "La ruta interna del examen no debe reemplazar otra sección del alumno.");
assert.equal(context.shouldRestoreVirtualStudentExamInfo("student-exams", null), false,
  "Sin examen seleccionado, se conserva la lista de exámenes.");

assert.match(appSource, /onAuthStateChange\(\(event, session\) =>/,
  "El callback de Supabase debe ser síncrono para evitar retener el bloqueo de auth durante consultas.");
assert.match(examSource, /!activeVirtualExam&&!virtualStudentExamInfoId/,
  "La actualización periódica no debe reemplazar una página informativa abierta ni interferir con un intento activo.");
assert.match(examSource, /if\(viewVersion!==virtualStudentExamViewVersion\)return/,
  "Las respuestas tardías de una carga obsoleta no deben reemplazar la vista a la que navegó el alumno.");
assert.match(examSource, /virtualStudentExamFilter\s*=\s*\"all\"/,
  "El filtro de la lista mantiene su estado entre actualizaciones.");

console.log("OK: TOKEN_REFRESHED y SIGNED_IN repetido conservan el panel para alumnos y profesores; ruta y seguridad del examen preservadas");
