import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");

{
  let monotonicNow=0,nextInterval=0;
  const intervals=new Map(),classes=new Set(),clock={textContent:"",classList:{toggle(name,on){on?classes.add(name):classes.delete(name);}},closest(){return {classList:this.classList};}};
  const context={performance:{now:()=>monotonicNow},window:{addEventListener(){}},document:{querySelector(selector){return selector==="#virtual-exam-clock"?clock:null;}},setInterval(callback,delay){const id=++nextInterval;intervals.set(id,{callback,delay});return id;},clearInterval(id){intervals.delete(id);},console:{error(){}}};
  vm.createContext(context);vm.runInContext(source,context);
  context.virtualFinishStudentExam=async()=>true;
  context.virtualSyncServerClock("2035-05-01T12:00:00.000Z",0,"attempt-1");
  vm.runInContext('activeVirtualExam={attempt:{attempt_id:"attempt-1"}};virtualStartAttemptCountdown({attempt_id:"attempt-1",expires_at:"2035-05-01T15:00:00.000Z"})',context);
  assert.equal(clock.textContent,"03:00:00","Un intento de tres horas comienza con la duración completa.");
  assert.equal(intervals.size,1,"Solo debe existir un temporizador activo.");
  const firstTimer=intervals.get(1).callback;
  monotonicNow=90_000;
  vm.runInContext('Date.now=()=>9999999999999',context);
  await firstTimer();
  assert.equal(clock.textContent,"02:58:30","El reloj del dispositivo no puede cambiar el tiempo del servidor.");

  context.virtualSyncServerClock("2035-05-01T12:01:30.000Z",0,"attempt-2");
  vm.runInContext('activeVirtualExam={attempt:{attempt_id:"attempt-2"}};virtualStartAttemptCountdown({attempt_id:"attempt-2",expires_at:"2035-05-01T15:01:30.000Z"})',context);
  assert.equal(clock.textContent,"03:00:00","Un nuevo intento debe comenzar con su duración completa.");
  assert.equal(intervals.size,1,"Al cambiar de intento, el temporizador anterior debe eliminarse.");
  await firstTimer();
  assert.equal(clock.textContent,"03:00:00","Una ejecución tardía del temporizador anterior no puede afectar el intento nuevo.");

  const reloadContext={performance:{now:()=>0},window:{addEventListener(){}},document:{querySelector(selector){return selector==="#virtual-exam-clock"?clock:null;}},setInterval(callback,delay){const id=++nextInterval;intervals.set(id,{callback,delay});return id;},clearInterval(id){intervals.delete(id);}};
  vm.createContext(reloadContext);vm.runInContext(source,reloadContext);
  reloadContext.virtualSyncServerClock("2035-05-01T12:02:00.000Z",0,"attempt-2");
  vm.runInContext('activeVirtualExam={attempt:{attempt_id:"attempt-2"}};virtualStartAttemptCountdown({attempt_id:"attempt-2",expires_at:"2035-05-01T15:01:30.000Z"})',reloadContext);
  assert.equal(clock.textContent,"02:59:30","Al recargar, el tiempo restante se recupera desde la expiración real del intento.");
  vm.runInContext("virtualStopAttemptIntervals()",reloadContext);
}

{
  const stored=new Map(),context={window:{addEventListener(){}},sessionStorage:{getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)}};
  vm.createContext(context);vm.runInContext(source,context);
  context.virtualPersistStudentSessionState("exam-1",{sessionToken:"session-1",attemptId:"attempt-1"});
  assert.equal(stored.get("masterfull_virtual_exam_session_exam-1"),'{"attemptId":"attempt-1"}',"El estado del examen solo apunta al intento activo.");
  assert.equal(stored.get("masterfull_virtual_exam_attempt_session_attempt-1"),'{"sessionToken":"session-1","attemptId":"attempt-1"}',"El token seguro se guarda bajo el ID del intento.");
  assert.deepEqual(JSON.parse(JSON.stringify(context.virtualStudentSessionState("exam-1"))),{sessionToken:"session-1",attemptId:"attempt-1"});
  context.virtualClearStudentSessionState("exam-1","attempt-1");
  assert.equal(stored.has("masterfull_virtual_exam_session_exam-1"),false,"Finalizar un intento limpia el puntero del examen.");
  assert.equal(stored.has("masterfull_virtual_exam_attempt_session_attempt-1"),false,"Finalizar un intento limpia su propio estado de sesión.");
  context.virtualPersistStudentSessionState("exam-1",{sessionToken:"session-2"});
  assert.equal(JSON.parse(stored.get("masterfull_virtual_exam_session_exam-1")).attemptId,undefined,"Una nueva sesión no hereda el ID del intento anterior.");
}

console.log("OK: cronómetro reiniciado por intento, resistente al reloj local y persistente al recargar");
