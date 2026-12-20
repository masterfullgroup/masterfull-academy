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
  assert.match(markup,/<strong>Pregunta 01<\/strong>/);
  assert.match(markup,/class="virtual-review-card-head"/);
  assert.match(markup,/class="virtual-review-answer is-key"/);
  assert.match(markup,/Marcada/);
  assert.match(markup,/Clave correcta/);
  assert.match(markup,/is-correct/);
  assert.match(markup,/is-incorrect/);
  assert.match(markup,/is-blank/);
}
const ownAnswers=context.virtualRenderStudentAnswersGrid([{question_number:3,selected_option:2},{question_number:1,selected_option:0}],4);
assert.deepEqual([...ownAnswers.matchAll(/<strong>Pregunta (\d+)<\/strong>/g)].map(match=>match[1]),["01","02","03","04"],"La ficha presenta todas las preguntas ordenadas, aunque algunas estén en blanco.");
assert.match(ownAnswers,/class="virtual-review-answer"><small>Marcada<\/small><strong>A<\/strong>/);
assert.match(ownAnswers,/Sin responder/);
assert.doesNotMatch(ownAnswers,/Clave:/,"La vista sin autorización no debe mostrar claves.");

const classes=new Set(),description={textContent:""},grid={innerHTML:"",querySelectorAll(){return[];}},close={focus(){this.focused=true;},classList:{contains(name){return name==="virtual-review-close";}}},backdrop={classList:{contains(){return false;}}},permissionNote={hidden:false};
const modal={hidden:true,handlers:{},querySelector(selector){return selector===".virtual-review-close"?close:selector===".virtual-review-permission-note"?permissionNote:null;},querySelectorAll(selector){return selector==="[data-review-dismiss]"?[close,backdrop]:[];},addEventListener(name,handler){this.handlers[name]=handler;},removeEventListener(name){delete this.handlers[name];}};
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
assert.match(grid.innerHTML,/aria-label="Pregunta 04\. Marcada C\./);
assert.doesNotMatch(grid.innerHTML,/Clave:/,"La revisión de respuestas propias no revela una clave no publicada.");
assert.equal(permissionNote.hidden,false,"Sin permiso de claves, se informa cuándo estarán disponibles sin revelar resultados.");

{
  const makeCell=(state)=>({hidden:false,classList:{contains(name){return state===name;}}});
  const cells=[makeCell("is-correct"),makeCell("is-correct"),makeCell("is-incorrect"),makeCell("is-blank")];
  const values=new Map(),segments=["correct","incorrect","blank"].map(data=>({dataset:{reviewSegment:data},style:{},hidden:false}));
  const makeButton=(filter)=>({dataset:{reviewFilter:filter},attrs:{"aria-pressed":"false"},setAttribute(name,value){this.attrs[name]=value;},getAttribute(name){return this.attrs[name]??null;},disabled:false});
  const filters=["all","is-correct","is-incorrect","is-blank"].map(makeButton),counts=["all","is-correct","is-incorrect","is-blank"].map(name=>({dataset:{reviewFilterCount:name},textContent:""}));
  counts.forEach(count=>values.set(`[data-review-filter-count="${count.dataset.reviewFilterCount}"]`,count));
  const summaryModal={querySelector(selector){return values.get(selector)||null;},querySelectorAll(selector){if(selector==="[data-review-segment]")return segments;if(selector==="[data-review-filter]")return filters;if(selector==='[data-review-filter="is-correct"],[data-review-filter="is-incorrect"]')return filters.slice(1,3);return[];}};
  for(const key of ["total","correct","incorrect","blank"])values.set(`[data-review-${key}]`,{textContent:""});
  const permissionNote={hidden:true,textContent:""};values.set(".virtual-review-permission-note",permissionNote);
  summaryModal.querySelectorAll=selector=>selector==="[data-review-segment]"?segments:selector==="[data-review-filter]"?filters:selector==='[data-review-filter="is-correct"],[data-review-filter="is-incorrect"]'?filters.slice(1,3):selector.includes("[data-review-filter-count=")?counts.filter(count=>selector.includes(`"${count.dataset.reviewFilterCount}"`)):[];
  const summaryGrid={querySelectorAll(){return cells;}};
  context.virtualUpdateReviewSummary(summaryModal,summaryGrid,true);
  assert.equal(values.get("[data-review-total]").textContent,"4");
  assert.equal(values.get("[data-review-correct]").textContent,"2");
  assert.equal(values.get("[data-review-incorrect]").textContent,"1");
  assert.equal(counts[3].textContent,"1");
  filters[2].onclick();
  assert.equal(cells[0].hidden,true);assert.equal(cells[2].hidden,false);assert.equal(filters[2].attrs["aria-pressed"],"true");
  context.virtualUpdateReviewSummary(summaryModal,summaryGrid,false);
  assert.equal(values.get("[data-review-correct]").textContent,"—");
  assert.equal(filters[1].disabled,false,"Correctas sigue siendo interactivo antes de publicar las claves.");
  assert.equal(filters[2].disabled,false,"Incorrectas sigue siendo interactivo antes de publicar las claves.");
  filters[2].onclick();
  assert.equal(filters[2].attrs["aria-pressed"],"true","El filtro seleccionado se refleja visualmente incluso si las claves no están publicadas.");
  assert.ok(cells.every(cell=>cell.hidden),"No se atribuyen respuestas correctas o incorrectas sin claves publicadas.");
  assert.match(permissionNote.textContent,/Incorrectas.*cuando se publiquen las claves/);
  filters[3].onclick();
  assert.ok(cells[3].hidden===false&&cells.slice(0,3).every(cell=>cell.hidden),"En blanco filtra las respuestas propias aunque las claves sigan protegidas.");
  filters[0].onclick();
  assert.ok(cells.every(cell=>!cell.hidden),"Todas restaura las respuestas propias antes de publicar claves.");
  assert.equal(filters[0].attrs["aria-pressed"],"true","El filtro Todas refleja su selección.");
  assert.equal(counts[3].textContent,"1");
}

const detailSource=source.slice(source.indexOf("function virtualRenderAttemptDetail("),source.indexOf("function virtualRenderStudentReviewGrid("));
assert.match(detailSource,/data-review-container><button class="btn secondary result-action-review" data-virtual-review=/,"Cada intento debe permitir consultar las respuestas propias.");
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
const reviewHtml=fs.readFileSync(new URL("../index.html",import.meta.url),"utf8");
assert.match(reviewHtml,/data-review-filter="is-correct"/);
assert.match(reviewHtml,/data-review-total/);
assert.match(css,/\.virtual-review-card-head/);
assert.match(css,/\.virtual-review-summary\{display:grid;grid-template-columns:repeat\(4/);
assert.match(css,/\.virtual-review-filters button:not\(:disabled\)\[aria-pressed="true"\]/);
assert.match(css,/\.virtual-review-filters button:disabled span\{background:#dfe8ec;color:#455f6b\}/);
assert.match(css,/@media\(max-width:560px\)[\s\S]*?\.virtual-review-summary\{grid-template-columns:repeat\(2/);
assert.match(css,/@media\(prefers-reduced-motion:reduce\)[\s\S]*?\.virtual-review-cell\{transition:none\}/);

console.log("OK: revisión en modal, por intento, con cuadrículas de 20, 50, 76 y 100 preguntas");
