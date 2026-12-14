import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");
const submitButton={disabled:false},answerButton={disabled:false},status={textContent:"",dataset:{}};
const document={querySelector(selector){if(selector==="#virtual-exam-submit")return submitButton;if(selector==="#virtual-exam-save-status")return status;return null;},querySelectorAll(){return [answerButton];}};
const alerts=[];
const intervals=[];
const context={document,navigator:{onLine:true},window:{addEventListener(){}},console:{warn(){},error(){}},setTimeout,clearTimeout,clearInterval,setInterval(_callback,milliseconds){intervals.push(milliseconds);return intervals.length;},
  localStorage:{getItem(){return "[]";}},confirm(){return true;},alert(message){alerts.push(message);},IntersectionObserver:class{},URL:{},Blob:class{},File:class{},DataTransfer:class{}};
vm.createContext(context);vm.runInContext(source,context);
context.sb={rpc:async(name)=>({data:null,error:new Error(name==="finish_virtual_exam"?"temporary network error":"unexpected RPC")})};
vm.runInContext('activeVirtualExam={attempt:{attempt_id:"attempt-1"},exam:{id:"exam-1",show_answer_key:false}};virtualExamTick=()=>{};virtualFlushPending=async()=>{}',context);

const closed=await context.virtualFinishStudentExam("submitted","Entregado por el alumno");
assert.equal(closed,false,"Un error del servidor debe dejar el intento abierto para reintentar.");
assert.equal(submitButton.disabled,false,"El botón de finalización debe reactivarse tras un error.");
assert.equal(answerButton.disabled,false,"El alumno debe poder revisar/corregir las respuestas mientras el intento siga abierto.");
assert.deepEqual(intervals,[1000,15000],"Si no se confirma el cierre, el cronómetro y el heartbeat deben reanudarse.");
assert.equal(vm.runInContext("virtualExamFinishBusy",context),false);
assert.match(status.textContent,/temporary network error/,"La interfaz debe mostrar el motivo del fallo.");
assert.match(status.textContent,/volver a intentarlo/i);
assert.equal(alerts.length,1);

console.log("OK: si falla el cierre, el examen conserva las respuestas y permite reintentar");
