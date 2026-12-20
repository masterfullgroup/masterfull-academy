import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");

function setup({supported=true,reject=false}={}){
  const requests=[],locks=[],warnings=[],timers=[];
  const document={visibilityState:"visible",fullscreenElement:null,documentElement:{}};
  const navigator=supported?{wakeLock:{request(type){requests.push(type);if(reject)return Promise.reject(new Error("denied"));const lock={released:false,addEventListener(name,handler){if(name==="release")this.onrelease=handler;},release(){if(this.released)return Promise.resolve();this.released=true;this.onrelease?.();return Promise.resolve();}};locks.push(lock);return Promise.resolve(lock);}}}:{};
  const context={navigator,document,window:{addEventListener(){}},console:{warn(){}},confirm(){warnings.push("confirm called");return false;},setTimeout(callback){timers.push(callback);return timers.length;},clearTimeout(){},alert(){},
    IntersectionObserver:class{},URL:{},Blob:class{},File:class{},DataTransfer:class{}};
  vm.createContext(context);vm.runInContext(source,context);
  return {context,requests,locks,warnings,timers,document};
}

{
  const harness=setup();
  vm.runInContext('activeVirtualExam={attempt:{attempt_id:"attempt-1"},exam:{end_on_tab_change:false}}',harness.context);
  let violations=0;harness.context.recordViolation=()=>violations++;vm.runInContext("virtualViolation=()=>recordViolation()",harness.context);
  assert.equal(await harness.context.virtualRequestScreenWakeLock(),true);
  assert.deepEqual(harness.requests,["screen"],"Al iniciar debe solicitarse el bloqueo de pantalla.");
  harness.context.virtualBindSecurity({});
  harness.locks[0].release();
  assert.equal(violations,0,"La liberación automática del Wake Lock no es una infracción.");
  assert.equal(harness.timers.length,1,"El bloqueo liberado en una página visible debe intentar recuperarse.");
  harness.timers[0]();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(harness.requests,["screen","screen"],"El Wake Lock debe recuperarse mientras el intento siga activo.");
}

{
  const harness=setup();
  vm.runInContext('activeVirtualExam={attempt:{attempt_id:"attempt-2"},exam:{end_on_tab_change:false}}',harness.context);
  let violations=0;harness.context.recordViolation=()=>violations++;vm.runInContext("virtualViolation=()=>recordViolation()",harness.context);
  harness.context.virtualBindSecurity({});
  harness.document.visibilityState="hidden";harness.document.onvisibilitychange();
  assert.equal(violations,0,"La inactividad o liberación por ocultar la página no agrega una infracción por sí sola.");
  harness.document.visibilityState="visible";harness.document.onvisibilitychange();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(harness.requests,["screen"],"Al volver a la página se debe solicitar el Wake Lock.");
}

{
  const harness=setup();
  vm.runInContext('activeVirtualExam={attempt:{attempt_id:"attempt-3"},exam:{end_on_tab_change:true}}',harness.context);
  let violationReason="";harness.context.recordViolation=reason=>{violationReason=reason;};vm.runInContext("virtualViolation=(reason)=>recordViolation(reason)",harness.context);
  harness.context.virtualBindSecurity({});
  harness.document.visibilityState="hidden";harness.document.onvisibilitychange();
  assert.equal(violationReason,"tab_change","La regla antitrampas de cambio de pestaña debe seguir funcionando.");
}

{
  const harness=setup({supported:false});
  assert.equal(await harness.context.virtualPrepareScreenWakeLock(),false,"Si el navegador no admite Wake Lock, la vista debe solicitar una decisión en pantalla antes del inicio.");
  assert.equal(harness.warnings.length,0,"El flujo no debe abrir confirmaciones nativas.");
  assert.match(source,/Este navegador no admite mantener la pantalla encendida[\s\S]*?Continuar sin bloqueo/);
}

{
  const harness=setup({reject:true});
  assert.equal(await harness.context.virtualPrepareScreenWakeLock(),false,"Si el navegador rechaza el bloqueo, la vista debe advertir antes de empezar.");
  assert.equal(harness.warnings.length,0,"La advertencia debe pertenecer a la página y no ser nativa.");
  assert.match(source,/El navegador no permitió mantener la pantalla encendida[\s\S]*?Continuar sin bloqueo/);
}

{
  const harness=setup();
  await harness.context.virtualRequestScreenWakeLock();
  await harness.context.virtualReleaseScreenWakeLock();
  assert.equal(harness.locks[0].released,true,"Al finalizar se debe liberar el Wake Lock.");
  assert.ok(source.indexOf("virtualPrepareScreenWakeLock())")<source.indexOf('sb.rpc("start_virtual_exam"'),"La advertencia y activación deben ocurrir antes de iniciar el intento.");
  assert.match(fs.readFileSync(new URL("../index.html",import.meta.url),"utf8"),/virtual-exams\.js\?v=20261216-14/);
}

assert.match(source,/async function virtualPrepareScreenWakeLock\(\)\{[^}]*return virtualRequestScreenWakeLock\(\);/);
assert.match(source,/function virtualStudentCard\([\s\S]*?data-virtual-info="\$\{exam\.id\}"/);
assert.doesNotMatch(source,/data-virtual-start=/,"Las tarjetas no deben iniciar intentos directamente.");
assert.match(source,/virtualExamEntryBusy=true[\s\S]*?sb\.rpc\("check_virtual_exam_start"[\s\S]*?sb\.rpc\("start_virtual_exam"/);
assert.match(source,/let sessionToken=state\?\.sessionToken\|\|crypto\.randomUUID\(\);\s*if\(!state\?\.sessionToken\)\{state=\{sessionToken\};virtualPersistStudentSessionState/);
assert.match(source,/eligibility\.active_attempt===true[\s\S]*?sessionToken=crypto\.randomUUID\(\)/,"Un intento activo conserva su token y un intento nuevo obtiene otro token seguro.");
assert.match(source,/virtualSyncServerClock\(data\.server_now,requestRoundTrip,data\.attempt_id\)/,"El cronómetro se sincroniza con el servidor para el intento confirmado.");
const entryFlow=source.match(/async function virtualStartStudentExam\([\s\S]*?\n\}/)?.[0]||"";
assert.ok(entryFlow);
assert.doesNotMatch(entryFlow,/\b(?:alert|confirm|prompt)\s*\(/,"El ingreso interno no debe mostrar diálogos nativos.");

console.log("OK: Wake Lock se solicita, recupera, advierte y libera sin marcar fraude");
