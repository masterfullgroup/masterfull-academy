import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");
const context={window:{addEventListener(){}},console:{warn(){}},esc:value=>String(value??""),translateError:error=>error?.message||"Error"};
vm.createContext(context);vm.runInContext(source,context);

for(const count of [20,50,76,100]){
  const review=Object.fromEntries(Array.from({length:count},(_,index)=>[String(index+1),{selected:index%4===0?null:index%4===1?0:1,correct:index%2}]));
  const markup=context.virtualRenderStudentReviewGrid(review);
  assert.equal((markup.match(/class="virtual-review-cell /g)||[]).length,count,`Debe mostrar las ${count} preguntas sin paginación.`);
  assert.match(markup,/<strong>01<\/strong>/);
  assert.match(markup,/Marcada: <strong>—<\/strong>/);
  assert.match(markup,/Clave: <strong>[AB]<\/strong>/);
  assert.match(markup,/is-correct/);
  assert.match(markup,/is-incorrect/);
  assert.match(markup,/is-blank/);
}
const ownAnswers=context.virtualRenderStudentAnswersGrid([{question_number:3,selected_option:2},{question_number:1,selected_option:0}],4);
assert.deepEqual([...ownAnswers.matchAll(/Pregunta<\/span><strong>(\d+)<\/strong>/g)].map(match=>match[1]),["01","02","03","04"],"La ficha presenta todas las preguntas ordenadas, aunque algunas estén en blanco.");
assert.match(ownAnswers,/Marcada: <strong>A<\/strong>/);
assert.match(ownAnswers,/Sin responder/);
assert.doesNotMatch(ownAnswers,/Clave:/,"La vista sin autorización no debe mostrar claves.");

const classes=new Set(),description={textContent:""},grid={innerHTML:""},close={focus(){this.focused=true;},classList:{contains(name){return name==="virtual-review-close";}}},backdrop={classList:{contains(){return false;}}};
const legend={hidden:false};
const modal={hidden:true,handlers:{},querySelector(selector){return selector===".virtual-review-close"?close:selector===".virtual-review-legend"?legend:null;},querySelectorAll(selector){return selector==="[data-review-dismiss]"?[close,backdrop]:[];},addEventListener(name,handler){this.handlers[name]=handler;},removeEventListener(name){delete this.handlers[name];}};
const document={activeElement:null,body:{classList:{add(name){classes.add(name);},remove(name){classes.delete(name);}}},querySelector(selector){return ({"#virtual-review-modal":modal,"#virtual-review-grid":grid,"#virtual-review-description":description})[selector]||null;}};
const trigger={disabled:false,dataset:{examTitle:"Examen de prueba",attemptNumber:"3",questionCount:"2",showKey:"true"},attributes:{},addEventListener(){},setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];},focus(){this.focused=true;}};
const rpcCalls=[];
context.document=document;context.sb={rpc:async(name,args)=>{rpcCalls.push([name,args]);return {data:{"1":{selected:1,correct:1},"2":{selected:0,correct:1}},error:null};}};
await context.virtualOpenAttemptReview("selected-attempt-id",trigger);
assert.equal(rpcCalls[0][0],"get_virtual_exam_review");
assert.equal(rpcCalls[0][1].target_attempt_id,"selected-attempt-id","La revisión pide las respuestas del intento seleccionado, no las del último intento.");
assert.equal(modal.hidden,false);
assert.equal(classes.has("virtual-review-open"),true);
assert.match(description.textContent,/Examen de prueba · Intento 3 · 2 preguntas/);
assert.equal((grid.innerHTML.match(/class="virtual-review-cell /g)||[]).length,2);
assert.equal(trigger.disabled,true);
close.onclick({target:close});
assert.equal(modal.hidden,true);
assert.equal(classes.has("virtual-review-open"),false);
assert.equal(trigger.disabled,false);
assert.equal(trigger.focused,true);

trigger.dataset.showKey="false";trigger.dataset.questionCount="4";const ownResponseQueries=[];
context.sb={from(table){assert.equal(table,"virtual_exam_responses");const query={select(columns){ownResponseQueries.push(["select",columns]);return query;},eq(column,value){ownResponseQueries.push(["eq",column,value]);return query;},order(column,options){ownResponseQueries.push(["order",column,options]);return Promise.resolve({data:[{question_number:4,selected_option:2}],error:null});}};return query;}};
await context.virtualOpenAttemptReview("attempt-two",trigger);
assert.ok(ownResponseQueries.some(([operation,column,value])=>operation==="eq"&&column==="attempt_id"&&value==="attempt-two"),"La consulta de respuestas usa el ID del intento seleccionado.");
assert.equal((grid.innerHTML.match(/class="virtual-review-cell /g)||[]).length,4,"La revisión sin clave también lista todas las preguntas del intento.");
assert.match(grid.innerHTML,/Marcada: <strong>C<\/strong>/);
assert.doesNotMatch(grid.innerHTML,/Clave:/,"La revisión de respuestas propias no revela una clave no publicada.");
assert.equal(modal.querySelector(".virtual-review-legend").hidden,true,"Sin permiso de claves, la leyenda académica permanece oculta.");

const detailSource=source.slice(source.indexOf("function virtualRenderAttemptDetail("),source.indexOf("function virtualRenderStudentReviewGrid("));
assert.match(detailSource,/data-review-container><button class="btn secondary" data-virtual-review=/,"Cada intento debe permitir consultar las respuestas propias.");
assert.match(detailSource,/data-show-key="\$\{showAnswerKey\}"/,"La clave se habilita solo de acuerdo con el permiso del examen.");
assert.match(fs.readFileSync(new URL("../index.html",import.meta.url),"utf8"),/id="virtual-review-modal"[^>]*role="dialog" aria-modal="true"/);
const css=fs.readFileSync(new URL("../styles.css",import.meta.url),"utf8");
assert.match(css,/width:min\(88vw,1680px\)/);
assert.match(css,/grid-template-columns:repeat\(12,minmax\(0,1fr\)\)/);
assert.match(css,/grid-template-columns:repeat\(8,minmax\(0,1fr\)\)/);
assert.match(css,/grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
assert.match(css,/grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
assert.match(css,/grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
assert.match(css,/\.virtual-attempt-detail-actions \.btn\{box-sizing:border-box;height:46px;min-height:46px/);

console.log("OK: revisión en modal, por intento, con cuadrículas de 20, 50, 76 y 100 preguntas");
