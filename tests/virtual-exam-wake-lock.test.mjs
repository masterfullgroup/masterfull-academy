import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");

function setup({supported=true,reject=false,confirmResult=true}={}){
  const requests=[],locks=[],warnings=[],timers=[];
  const document={visibilityState:"visible",fullscreenElement:null,documentElement:{}};
  const navigator=supported?{wakeLock:{request(type){requests.push(type);if(reject)return Promise.reject(new Error("denied"));const lock={released:false,addEventListener(name,handler){if(name==="release")this.onrelease=handler;},release(){if(this.released)return Promise.resolve();this.released=true;this.onrelease?.();return Promise.resolve();}};locks.push(lock);return Promise.resolve(lock);}}}:{};
  const context={navigator,document,window:{addEventListener(){}},console:{warn(){}},confirm(message){warnings.push(message);return confirmResult;},setTimeout(callback){timers.push(callback);return timers.length;},clearTimeout(){},alert(){},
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
  const harness=setup({supported:false,confirmResult:false});
  assert.equal(await harness.context.virtualPrepareScreenWakeLock(),false,"Si no se admite y el estudiante rechaza la advertencia, el examen no empieza.");
  assert.match(harness.warnings[0],/no admite mantener la pantalla encendida/i);
}

{
  const harness=setup({reject:true,confirmResult:false});
  assert.equal(await harness.context.virtualPrepareScreenWakeLock(),false,"Si el navegador rechaza el bloqueo, debe advertir antes de empezar.");
  assert.match(harness.warnings[0],/rechazó mantener la pantalla encendida/i);
}

{
  const harness=setup();
  await harness.context.virtualRequestScreenWakeLock();
  await harness.context.virtualReleaseScreenWakeLock();
  assert.equal(harness.locks[0].released,true,"Al finalizar se debe liberar el Wake Lock.");
  assert.ok(source.indexOf("virtualPrepareScreenWakeLock())")<source.indexOf('sb.rpc("start_virtual_exam"'),"La advertencia y activación deben ocurrir antes de iniciar el intento.");
  assert.match(fs.readFileSync(new URL("../index.html",import.meta.url),"utf8"),/virtual-exams\.js\?v=20261214-02/);
}

console.log("OK: Wake Lock se solicita, recupera, advierte y libera sin marcar fraude");
