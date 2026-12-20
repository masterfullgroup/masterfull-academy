import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");
const finishLabel={textContent:"Finalizar examen"};
const submitButton={disabled:false,attributes:{},setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];},querySelector(selector){return selector==="span"?finishLabel:null;}},answerButton={disabled:false},status={textContent:"",dataset:{}};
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

{
  const classes=new Set();
  const body={classList:{add(name){classes.add(name);},remove(name){classes.delete(name);}}};
  const submit={disabled:false,setAttribute(){},removeAttribute(){},querySelector(){return null;}},answers={disabled:false,innerHTML:""},statusNode={textContent:"",dataset:{}};
  const pdfPages={innerHTML:"contenido"},pdfDownload={disabled:false};
  const button={handler:null,addEventListener(_name,handler){this.handler=handler;}};
  const resultContent={innerHTML:"",querySelector(selector){return selector==="#virtual-exam-final-return"?button:null;},querySelectorAll(){return [];}};
  const shown=[],clearedIntervals=[],clearedTimeouts=[],stored=new Map();
  const doc={body,visibilityState:"visible",fullscreenElement:null,onvisibilitychange(){},onfullscreenchange(){},querySelector(selector){return ({"#virtual-exam-submit":submit,"#virtual-exam-save-status":statusNode,"#virtual-pdf-pages":pdfPages,"#virtual-pdf-download":pdfDownload,"#virtual-exam-result-content":resultContent})[selector]||null;},querySelectorAll(selector){return selector==="#virtual-exam-answer-list button"?[answers]:[];}};
  const win={onblur(){},onpagehide(){},ononline(){},addEventListener(){}};
  let nextTimer=100;
  const resultContext={document:doc,window:win,navigator:{onLine:true},currentUser:{id:"student-1"},console:{warn(){},error(){}},
    setTimeout(){return nextTimer++;},clearTimeout(id){clearedTimeouts.push(id);},clearInterval(id){clearedIntervals.push(id);},setInterval(){return 1;},
    localStorage:{getItem(){return "[]";},removeItem(){}},sessionStorage:{getItem(key){return stored.get(key)||null;},setItem(key,value){stored.set(key,value);},removeItem(key){stored.delete(key);}},
    show(id){shown.push(id);},alert(){},esc:value=>String(value??""),translateError:error=>error?.message||"error",virtualFlushPending:async()=>{},
    virtualReleaseScreenWakeLock:async()=>{},renderVirtualExamStudentPage(){shown.push("student-exams-list");},IntersectionObserver:class{},URL:{},Blob:class{},File:class{},DataTransfer:class{}};
  vm.createContext(resultContext);vm.runInContext(source,resultContext);
  resultContext.renderVirtualExamStudentPage=()=>shown.push("student-exams-list");
  let serverFinish={attempt_id:"attempt-real",status:"submitted",grade:17.5,correct:14,incorrect:3,blank:3,completion_reason:"Entregado",finished_at:"2026-12-14T13:02:03Z"};
  resultContext.sb={rpc:async name=>name==="finish_virtual_exam"?{data:serverFinish,error:null}:{data:null,error:null}};
  vm.runInContext('activeVirtualExam={attempt:{attempt_id:"attempt-real",attempt_number:2,started_at:"2026-12-14T12:00:00Z"},exam:{id:"exam-real",title:"Examen UMBRAL",grade_scale:20,attempts_allowed:3,publish_results:true,show_answer_key:false}};virtualTimer=11;virtualHeartbeat=12;virtualSaveTimer=13;virtualFlushPending=async()=>{}',resultContext);
  assert.equal(await resultContext.virtualFinishStudentExam("submitted","Entregado"),true,"La vista solo cambia tras confirmación de cierre del servidor.");
  assert.deepEqual(shown,["virtual-exam-result-view"]);
  assert.match(resultContent.innerHTML,/Examen UMBRAL/);
  assert.match(resultContent.innerHTML,/Resultados del examen/);
  assert.match(resultContent.innerHTML,/17\.5/);
  assert.match(resultContent.innerHTML,/Tiempo empleado/);
  assert.match(resultContent.innerHTML,/01:02:03/);
  assert.match(resultContent.innerHTML,/14/);
  assert.match(resultContent.innerHTML,/class="incorrect"/);
  assert.match(resultContent.innerHTML,/class="blank"/);
  assert.match(resultContent.innerHTML,/Resultado del intento <span>2<\/span>/,"Un intento nuevo conserva el número real recibido al iniciarlo, aunque finalizarlo no lo devuelva de nuevo.");
  assert.doesNotMatch(resultContent.innerHTML,/Finalizar examen|EVALUACIÓN EN CURSO|TIEMPO RESTANTE|Ficha digital/);
  assert.match(resultContent.innerHTML,/Intento/);
  assert.ok(resultContent.innerHTML.indexOf("class=\"virtual-attempt-detail-score\"")<resultContent.innerHTML.indexOf("class=\"virtual-attempt-detail-meta\""),"El puntaje y el tiempo deben preceder los metadatos del intento.");
  assert.doesNotMatch(resultContent.innerHTML,/virtual-attempt-ranking|gráfic|Evolución|promedio|ANÁLISIS DE RENDIMIENTO|Resultado publicado/);
  assert.equal(answers.innerHTML,"","El resultado no se debe insertar en la ficha de respuestas.");
  assert.equal(doc.onvisibilitychange,null);
  assert.equal(doc.onfullscreenchange,null);
  assert.equal(win.onblur,null);
  assert.equal(win.onpagehide,null);
  assert.equal(win.ononline,null);
  assert.deepEqual([...new Set(clearedIntervals)],[11,12]);
  assert.ok(clearedTimeouts.includes(13));
  assert.equal(vm.runInContext("activeVirtualExam",resultContext),null);
  assert.equal(classes.has("virtual-exam-result-mode"),true);
  assert.ok(stored.has("masterfull_virtual_exam_last_result"),"Debe guardar una referencia al resultado para restaurarlo tras actualizar.");
  vm.runInContext('virtualStudentExams=[{id:"exam-real",title:"Examen UMBRAL",grade_scale:20,attempts_allowed:1}];virtualStudentAttempts=[{id:"attempt-real",exam_id:"exam-real",attempt_number:1,status:"submitted",started_at:"2026-12-14T12:00:00Z",finished_at:"2026-12-14T13:02:03Z",completion_reason:"Entregado",elapsed_seconds:3723,grade:17.5,correct_count:14,incorrect_count:3,blank_count:3,publish_results:true}]',resultContext);
  assert.equal(resultContext.virtualRestoreLastExamResult(),true,"Al recargar, se restaura el resultado desde el historial confirmado por Supabase.");
  assert.match(resultContent.innerHTML,/17\.5/);
  assert.match(resultContent.innerHTML,/01:02:03/);
  button.handler();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stored.has("masterfull_virtual_exam_last_result"),false,"Volver a exámenes debe cerrar la vista persistida.");
  assert.ok(shown.includes("student-exams-list"));

  serverFinish={attempt_id:"attempt-auto",status:"timed_out",grade:12,correct:10,incorrect:2,blank:4,completion_reason:"Tiempo agotado",finished_at:"2026-12-14T12:44:00Z"};
  vm.runInContext('virtualExamFinishBusy=false;activeVirtualExam={attempt:{attempt_id:"attempt-auto",started_at:"2026-12-14T12:00:00Z"},exam:{id:"exam-real",title:"Examen UMBRAL",grade_scale:20,publish_results:true,show_answer_key:false}};virtualTimer=21;virtualHeartbeat=22;virtualSaveTimer=23',resultContext);
  assert.equal(await resultContext.virtualFinishStudentExam("timed_out","Tiempo agotado",true),true,"El cierre automático debe usar los mismos datos de inicio y fin del servidor.");
  assert.match(resultContent.innerHTML,/00:44:00/);
}

{
  const detail={innerHTML:""},bodyClasses=new Set(),saved=new Map(),shown=[];
  const makeControl=id=>({dataset:{selectAttempt:id},tagName:"BUTTON",handler:null,attributes:{},classes:new Set(),addEventListener(_name,handler){this.handler=handler;},setAttribute(name,value){this.attributes[name]=value;},classList:{toggle(name,enabled){this.classes??=new Set();enabled?this.classes.add(name):this.classes.delete(name);}}});
  const older=makeControl("attempt-older"),newer=makeControl("attempt-newer"),rows=["attempt-older","attempt-newer"].map(id=>({dataset:{attemptId:id},classList:{toggle(name,enabled){this[name]=enabled;}}}));
  const back={addEventListener(){}};
  const content={innerHTML:"",querySelector(selector){return ({"#virtual-attempt-detail":detail,"#virtual-exam-final-return":back})[selector]||null;},querySelectorAll(selector){if(selector==="[data-select-attempt]")return [older,newer];if(selector===".virtual-attempt-ranking-row")return rows;return [];}};
  const document={body:{classList:{add(name){bodyClasses.add(name);},remove(name){bodyClasses.delete(name);}}},querySelector(selector){return selector==="#virtual-exam-result-content"?content:null;},querySelectorAll(){return [];}};
  const context={document,currentUser:{id:"student-private"},window:{addEventListener(){}},console:{warn(){}},show(name){shown.push(name);},esc:value=>String(value??""),sessionStorage:{setItem(key,value){saved.set(key,value);},removeItem(key){saved.delete(key);}},renderVirtualExamStudentPage(){},URL:{},Blob:class{},File:class{},DataTransfer:class{}};
  vm.createContext(context);vm.runInContext(source,context);
  vm.runInContext('virtualStudentAttempts=[{id:"attempt-older",exam_id:"exam-multiple",attempt_number:1,status:"submitted",grade:14,publish_results:true,correct_count:14,incorrect_count:4,blank_count:2,elapsed_seconds:360,started_at:"2026-12-14T09:00:00Z",finished_at:"2026-12-14T09:06:00Z"},{id:"attempt-newer",exam_id:"exam-multiple",attempt_number:2,status:"submitted",grade:18,publish_results:true,correct_count:18,incorrect_count:1,blank_count:1,elapsed_seconds:400,started_at:"2026-12-14T10:00:00Z",finished_at:"2026-12-14T10:06:40Z"}]',context);
  const selectedResult={id:"attempt-newer",exam_id:"exam-multiple",attempt_number:2,status:"submitted",grade:18,publish_results:true,correct_count:18,incorrect_count:1,blank_count:1,elapsed_seconds:400,started_at:"2026-12-14T10:00:00Z",finished_at:"2026-12-14T10:06:40Z"};
  context.virtualRenderStandaloneExamResult({id:"exam-multiple",title:"Examen con varios intentos",grade_scale:20,attempts_allowed:2},selectedResult);
  assert.match(content.innerHTML,/attempt-older/);
  assert.match(content.innerHTML,/attempt-newer/);
  assert.match(content.innerHTML,/Intentos realizados/);
  assert.match(content.innerHTML,/class="virtual-performance-attempt-ratio">2<small> \/ 2<\/small>/,"La cabecera relaciona intentos realizados con el máximo permitido.");
  assert.match(content.innerHTML,/virtual-performance-title-icon/);
  assert.doesNotMatch(content.innerHTML,/Promedio|virtual-exam-evolution|Ver resultado/);
  assert.match(content.innerHTML,/Intento 2/);
  older.handler();
  assert.match(detail.innerHTML,/Resultado del intento <span>1/);
  assert.match(detail.innerHTML,/>14</);
  assert.equal(vm.runInContext("virtualStudentAttempts.length",context),2,"Seleccionar un intento previo no debe sobrescribir ni duplicar los registros.");
  assert.equal(vm.runInContext('virtualStudentAttempts.find(attempt=>attempt.id==="attempt-newer").grade',context),18);
  assert.equal(JSON.parse(saved.get("masterfull_virtual_exam_last_result")).attemptId,"attempt-older");
  assert.deepEqual(shown,["virtual-exam-result-view"]);
}

assert.match(fs.readFileSync(new URL("../index.html",import.meta.url),"utf8"),/id="virtual-exam-result-view"/);
assert.match(fs.readFileSync(new URL("../styles.css",import.meta.url),"utf8"),/body\.virtual-exam-result-mode>main\{[^}]*display:block/);
const finishStyles=fs.readFileSync(new URL("../styles.css",import.meta.url),"utf8");
assert.match(finishStyles,/\.virtual-performance-main\{display:grid;grid-template-columns:minmax\(0,2fr\) minmax\(0,3fr\)/);
assert.match(finishStyles,/\.virtual-performance-heading-metrics\{gap:12px\}/,"Las métricas superiores deben tener separación visual suficiente.");
assert.match(finishStyles,/\.virtual-performance-heading-metrics>div\{min-width:136px;gap:5px;padding:10px 14px;border:1px solid #[a-f0-9]+;border-radius:8px;background:#[a-f0-9]+\}/,"Cada métrica debe distinguirse con espacio y contenedor propio.");
assert.match(finishStyles,/@media\(max-width:620px\)\{\.virtual-performance-heading-metrics\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/,"Las métricas deben redistribuirse en dos bloques al usar móvil.");
assert.match(finishStyles,/\.virtual-performance-title-icon\{display:grid;width:48px;height:48px/,"El título usa un icono de evaluación alineado y no decorativo.");
assert.match(finishStyles,/background:linear-gradient\(112deg,#103447 0%,#123b50 62%,#16475c 100%\)/,"El degradado conserva una transición sutil dentro del azul petróleo institucional.");
assert.match(finishStyles,/\.virtual-performance-heading-metrics\{gap:20px\}/,"Los indicadores deben tener más espacio entre sí.");
assert.match(finishStyles,/\.virtual-performance-back::before\{position:absolute;top:50%;left:-24px;width:1px;height:42px/,"El botón de regreso queda separado de las métricas por un divisor discreto.");
assert.match(finishStyles,/@media\(max-width:620px\)[\s\S]*?\.virtual-performance-back::before\{display:none\}/,"El divisor desaparece en móvil para conservar una distribución limpia.");
const finishSource=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");
const openAttemptSource=finishSource.slice(finishSource.indexOf("async function virtualOpenStudentExam("),finishSource.indexOf("function virtualRenderAnswerSheet("));
assert.match(openAttemptSource,/virtualExamFinishBusy=false[\s\S]*?virtualEnableFinishButton\(\)/,"Cada intento nuevo debe reactivar el botón, incluso si el navegador conserva el estado del intento anterior.");
assert.match(finishSource,/virtual-exam-submit"\)\.onclick=\(\)=>\{void virtualFinishStudentExam\("submitted","Entregado por el alumno"\);\}/,"Finalizar debe enviar directamente al flujo de cierre del servidor.");
assert.doesNotMatch(finishSource,/if\(confirm\("¿Finalizar y enviar tus respuestas\?/,"El botón no debe mostrar el aviso nativo de confirmación.");
assert.equal(context.virtualExamElapsedSeconds("2026-12-14T12:00:00Z","2026-12-14T13:02:03Z"),3723);
assert.equal(context.virtualFormatExamElapsedTime(360000),"100:00:00");
assert.equal(context.virtualFormatExamElapsedTime(null),"--:--:--");
assert.match(finishSource,/virtualFetchStudentExamHistory\(\)[\s\S]*?elapsed_seconds/);
const elapsedMigration=fs.readFileSync(new URL("../supabase/migrations/20261214010000_virtual_exam_elapsed_time.sql",import.meta.url),"utf8");
assert.match(elapsedMigration,/elapsed_seconds integer generated always as/);
assert.match(elapsedMigration,/finished_at - started_at/);
assert.match(elapsedMigration,/a\.elapsed_seconds/);

console.log("OK: cierre confirmado muestra resultados aislados, detiene vigilancia y se restaura tras recargar");
