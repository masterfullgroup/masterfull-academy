import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");

async function setup(eligibility){
  const routes=[],rpcCalls=[],stored=new Map(),status={textContent:"",dataset:{}},label={textContent:"Realizar otro intento"};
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
  vm.runInContext('virtualStudentAttempts=[]',context);
  context.virtualRenderStandaloneExamResult({id:"exam-retry",title:"Examen de práctica",attempts_allowed:3,grade_scale:20,allow_download_after:true},{id:"attempt-old",exam_id:"exam-retry",attempt_number:2,status:"submitted",publish_results:true,grade:15,finished_at:"2026-12-15T10:00:00Z"});
  await new Promise(resolve=>setImmediate(resolve));
  return {button,label,status,routes,rpcCalls,stored,context,bodyClasses,showCalls};
}

{
  const harness=await setup({allowed:true,active_attempt:false,attempts_used:2,attempts_allowed:3,attempts_remaining:1});
  assert.equal(harness.button.disabled,false,"El servidor habilita el reintento cuando queda un intento y no hay otro activo.");
  assert.equal(harness.button.dataset.canRetry,"true");
  assert.equal(harness.status.textContent,"1 intento restante.");
  harness.stored.set("masterfull_virtual_exam_last_result","previous-result");
  await harness.button.handlers.click();
  assert.deepEqual(harness.routes,["exam-retry"],"El botón abre la página informativa del mismo examen.");
  assert.deepEqual(harness.showCalls,["virtual-exam-result-view","student-view"],"La navegación debe sacar la pantalla de resultados y mostrar el panel donde se abre la ficha.");
  assert.equal(harness.bodyClasses.has("virtual-exam-result-mode"),false,"La pantalla de resultados debe ocultarse al abrir el reintento.");
  assert.deepEqual(harness.rpcCalls.map(([name])=>name),["check_virtual_exam_start"],"El botón no inicia ni consume un intento automáticamente.");
  assert.equal(harness.stored.has("masterfull_virtual_exam_last_result"),false,"Al navegar se limpia el retorno al resultado anterior.");
}

{
  const harness=await setup({allowed:false,active_attempt:false,attempts_used:3,attempts_allowed:3,attempts_remaining:0,reason:"attempts_exhausted"});
  assert.equal(harness.button.disabled,true,"El límite del servidor mantiene deshabilitado el reintento.");
  assert.equal(harness.status.textContent,"Alcanzaste el límite permitido de intentos.");
}

console.log("OK: disponibilidad real de reintentos, navegación informativa y bloqueo al alcanzar el límite");
