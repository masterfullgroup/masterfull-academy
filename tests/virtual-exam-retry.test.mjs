import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");

async function setup(eligibility){
  const routes=[],rpcCalls=[],startCalls=[],stored=new Map(),status={textContent:"",dataset:{}},label={textContent:"Realizar otro intento"};
  const button={disabled:true,isConnected:true,dataset:{virtualRetry:"exam-retry",canRetry:"false"},attributes:{},title:"",handlers:{},
    addEventListener(name,handler){this.handlers[name]=handler;},setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];},
    querySelector(selector){return selector==="span"?label:null;},closest(){return {querySelector:selector=>selector==="#virtual-retry-status"?status:null};}};
  const returnButton={addEventListener(){}};
  const content={innerHTML:"",querySelector(selector){if(selector==="#virtual-exam-final-return")return returnButton;if(selector==="#virtual-attempt-detail")return {innerHTML:""};if(selector==="#virtual-attempt-detail [data-virtual-retry]")return button;return null;},querySelectorAll(selector){return selector==="#virtual-attempt-detail [data-virtual-retry]"?[button]:[];}};
  const bodyClasses=new Set(["virtual-exam-result-mode"]),showCalls=[];
  const document={body:{classList:{add(name){bodyClasses.add(name);},remove(name){bodyClasses.delete(name);}}},querySelector(selector){return selector==="#virtual-exam-result-content"?content:null;},querySelectorAll(){return [];}};
  const context={document,window:{addEventListener(){}},navigator:{},console:{warn(){},error(){}},currentUser:{id:"student-1"},esc:value=>String(value??""),translateError:error=>error?.message||"error",show(name){showCalls.push(name);},
    sessionStorage:{setItem(key,value){stored.set(key,value);},removeItem(key){stored.delete(key);},getItem(key){return stored.get(key)||null;}},
    setTimeout,clearTimeout,setInterval,clearInterval,URL:{},Blob:class{},File:class{},DataTransfer:class{}};
  vm.createContext(context);vm.runInContext(source,context);
  context.sb={async rpc(name,args){rpcCalls.push([name,args]);return {data:eligibility,error:null};}};
  context.renderVirtualExamInfoPage=async id=>{routes.push(id);};
  context.virtualStartStudentExam=async(id,options)=>{startCalls.push([id,options]);};
  vm.runInContext('virtualStudentAttempts=[]',context);
  context.virtualRenderStandaloneExamResult({id:"exam-retry",title:"Examen de práctica",attempts_allowed:3,grade_scale:20,allow_download_after:true},{id:"attempt-old",exam_id:"exam-retry",attempt_number:2,status:"submitted",publish_results:true,grade:15,finished_at:"2026-12-15T10:00:00Z"});
  await new Promise(resolve=>setImmediate(resolve));
  return {button,label,status,routes,rpcCalls,startCalls,stored,context,bodyClasses,showCalls};
}

{
  const harness=await setup({allowed:true,active_attempt:false,attempts_used:2,attempts_allowed:3,attempts_remaining:1});
  assert.equal(harness.button.disabled,false,"El servidor habilita el reintento cuando queda un intento y no hay otro activo.");
  assert.equal(harness.button.dataset.canRetry,"true");
  assert.equal(harness.status.textContent,"1 intento restante.");
  harness.stored.set("masterfull_virtual_exam_last_result","previous-result");
  await harness.button.handlers.click();
  assert.deepEqual(harness.startCalls.map(([id,options])=>[id,options.direct,options.triggerButton===harness.button]),[["exam-retry",true,true]],"El botón inicia el reintento directamente desde la pantalla de resultados.");
  assert.deepEqual(harness.routes,[],"El botón omite la página informativa del examen.");
  assert.deepEqual(harness.showCalls,["virtual-exam-result-view"],"La pantalla de resultados permanece visible hasta que se inicie el examen.");
  assert.equal(harness.bodyClasses.has("virtual-exam-result-mode"),true,"No se cambia de vista a una ficha intermedia.");
  assert.deepEqual(harness.rpcCalls.map(([name])=>name),["check_virtual_exam_start"],"La disponibilidad sigue comprobándose en el servidor antes de iniciar.");
  assert.equal(harness.stored.has("masterfull_virtual_exam_last_result"),true,"El resultado anterior permanece recuperable mientras se valida el reintento.");
}

{
  const clock=new Set(),status={textContent:"",dataset:{}},label={textContent:"Realizar otro intento"},stored=new Map([
    ["masterfull_virtual_exam_session_exam-retry",JSON.stringify({attemptId:"attempt-old"})],
    ["masterfull_virtual_exam_attempt_session_attempt-old",JSON.stringify({sessionToken:"token-old",attemptId:"attempt-old"})],
    ["masterfull_virtual_exam_last_result","previous-result"]
  ]),calls=[],opened=[];
  const button={disabled:false,dataset:{canRetry:"true"},attributes:{},setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];},querySelector(selector){return selector==="span"?label:null;}};
  const context={window:{addEventListener(){}},document:{body:{classList:{remove(name){clock.add(`removed:${name}`);}}},querySelector(selector){if(selector==="#virtual-exam-result-content")return null;if(selector==="#student-virtual-exams")return null;if(selector==="[data-wake-continue]")return null;return null;}},navigator:{},console:{warn(){},error(){}},crypto:{randomUUID:()=>"token-new"},performance:{now:()=>100},sessionStorage:{getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)},setInterval(){return 1;},clearInterval(){},clearTimeout(){},setTimeout,esc:value=>String(value??""),translateError:error=>error?.message||"Error"};
  vm.createContext(context);vm.runInContext(source,context);
  vm.runInContext('virtualStudentExams=[{id:"exam-retry",title:"Examen de práctica",duration_minutes:180,question_count:76,option_count:5,require_fullscreen:false}]',context);
  context.sb={async rpc(name,args){calls.push([name,args]);if(name==="check_virtual_exam_start")return {data:{allowed:true,active_attempt:false,attempts_remaining:1},error:null};if(name==="start_virtual_exam")return {data:{attempt_id:"attempt-new",status:"active",started_at:"2035-05-01T12:00:00Z",expires_at:"2035-05-01T15:00:00Z",server_now:"2035-05-01T12:00:00Z"},error:null};throw new Error(`RPC inesperada ${name}`);}};
  context.virtualOpenStudentExam=async(exam,attempt,state)=>opened.push({exam,attempt,state});
  await context.virtualStartStudentExam("exam-retry",{direct:true,triggerButton:button,statusNode:status,wakeLockAcknowledged:true});
  assert.deepEqual(calls.map(([name])=>name),["check_virtual_exam_start","start_virtual_exam"],"El inicio directo conserva la validación y crea el nuevo intento en el servidor.");
  assert.equal(calls[0][1].target_session_token,"token-old");
  assert.equal(calls[1][1].target_session_token,"token-new","El intento nuevo debe recibir un token distinto, aunque quede estado antiguo en el navegador.");
  assert.equal(opened[0].attempt.attempt_id,"attempt-new","Tras la confirmación del servidor, la interfaz entra al intento recién creado.");
  assert.equal(stored.has("masterfull_virtual_exam_last_result"),false,"El resultado anterior deja de ser la vista activa tras confirmar el nuevo intento.");
  assert.ok(clock.has("removed:virtual-exam-result-mode"),"La vista de resultados se cierra al entrar directamente al examen.");
  assert.equal(stored.get("masterfull_virtual_exam_attempt_session_attempt-new"),JSON.stringify({sessionToken:"token-new",attemptId:"attempt-new"}));
}

{
  const harness=await setup({allowed:false,active_attempt:false,attempts_used:3,attempts_allowed:3,attempts_remaining:0,reason:"attempts_exhausted"});
  assert.equal(harness.button.disabled,true,"El límite del servidor mantiene deshabilitado el reintento.");
  assert.equal(harness.status.textContent,"Alcanzaste el límite permitido de intentos.");
}

console.log("OK: inicio directo de reintentos, verificación de disponibilidad y bloqueo al alcanzar el límite");
