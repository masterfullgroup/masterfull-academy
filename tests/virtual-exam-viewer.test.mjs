import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source=fs.readFileSync(new URL("../virtual-exams.js",import.meta.url),"utf8");
const css=fs.readFileSync(new URL("../styles.css",import.meta.url),"utf8");
const html=fs.readFileSync(new URL("../index.html",import.meta.url),"utf8");

function baseContext(document){
  const context={document,navigator:{},window:{addEventListener(){},getComputedStyle:()=>({paddingLeft:"12px",paddingRight:"12px"}),devicePixelRatio:2},console:{warn(){}},setTimeout,clearTimeout,confirm(){return true;},alert(){},IntersectionObserver:class{constructor(callback,options){this.callback=callback;this.options=options;}observe(){}disconnect(){}},URL:{},Blob:class{},File:class{},DataTransfer:class{}};
  vm.createContext(context);vm.runInContext(source,context);return context;
}

{
  const input={value:"4"},download={};
  const buttons=["zoom-in","zoom-out","fit"].map(action=>({dataset:{pdfAction:action}}));
  const document={querySelectorAll:()=>buttons,querySelector:selector=>selector==="#virtual-pdf-page"?input:selector==="#virtual-pdf-download"?download:null};
  const context=baseContext(document),renderCalls=[];
  context.recordRender=(fit,page)=>renderCalls.push([fit,page]);
  vm.runInContext("virtualRenderPdfPages=(fit,page)=>recordRender(fit,page)",context);
  context.virtualBindPdfToolbar();
  buttons[0].onclick();
  assert.equal(vm.runInContext("virtualPdfScale",context),1.15);
  assert.deepEqual(renderCalls.at(-1),[false,4],"Ampliar debe volver a dibujar conservando la página actual.");
  buttons[1].onclick();
  assert.equal(vm.runInContext("virtualPdfScale",context),1);
  assert.deepEqual(renderCalls.at(-1),[false,4],"Reducir debe aplicar la escala menor en la misma página.");
  vm.runInContext("virtualPdfScale=1.6",context);buttons[2].onclick();
  assert.equal(vm.runInContext("virtualPdfScale",context),1,"Ajustar debe restaurar la escala encajada.");
  assert.deepEqual(renderCalls.at(-1),[true,4]);
}

{
  const host={children:[],replaceChildren(fragment){this.children=fragment.children;},querySelectorAll(){return this.children;}};
  const scroll={clientWidth:800,scrollTop:510,scrollLeft:22};
  const pageInput={value:"2"};
  const document={querySelector:selector=>selector==="#virtual-pdf-pages"?host:selector==="#virtual-pdf-scroll"?scroll:selector==="#virtual-pdf-page"?pageInput:null,createElement:()=>({style:{},dataset:{},className:"",innerHTML:""}),createDocumentFragment:()=>({children:[],append(child){this.children.push(child);}})};
  const context=baseContext(document);
  vm.runInContext("virtualPdf={numPages:3,getPage:async()=>({getViewport:({scale})=>({width:600*scale,height:800*scale})})};virtualPdfScale=1.15",context);
  await context.virtualRenderPdfPages(false,2);
  assert.equal(host.children.length,3);
  assert.equal(host.children[0].style.width,"892.40px","El zoom al 115% debe escalar desde el 100% ajustado al ancho útil del visor.");
  assert.equal(host.children[0].style.maxWidth,"none","El visor no debe limitar la página ampliada al panel.");
  assert.equal(scroll.scrollTop,510,"El zoom debe conservar la posición vertical del documento.");
  assert.equal(scroll.scrollLeft,22,"El zoom debe conservar la posición horizontal del documento.");
  assert.equal(pageInput.value,2,"El zoom debe conservar la página seleccionada.");
  vm.runInContext("virtualPdfScale=1",context);
  await context.virtualRenderPdfPages(true,2);
  assert.equal(host.children[0].style.width,"776.00px","Ajustar debe ocupar el ancho útil del visor al 100%.");
  assert.equal(Number(host.children[0].dataset.scale),776/600,"Ajustar debe utilizar el ancho útil como escala base.");
  assert.equal(host.children[0].style.marginInline,"auto","La página debe centrarse cuando cabe en el visor y quedar accesible al ampliar.");
  assert.equal(vm.runInContext("virtualPdfBaseScale",context),776/600);
}

assert.match(css,/body\.exam-in-progress > main \{[^}]*max-width:none/,"El examen debe usar todo el ancho de la ventana.");
assert.match(html,/Marca preguntas para revisarlas después/,"La ficha debe explicar el propósito de la bandera.");
assert.match(source,/Marcar pregunta para revisar después/,"La bandera debe tener una etiqueta explícita.");
assert.match(source,/virtualReviewToggle|data-review-question/);
assert.match(html,/virtual-exams\.js\?v=20261215-10/);
assert.match(html,/styles\.css\?v=20261214-01/);
assert.match(html,/styles\.css\?v=20261214-01&virtual=20261215-04/);
assert.match(html,/virtual-pdf-page-count/);
assert.match(html,/virtual-pdf-zoom/);
assert.match(html,/virtual-pdf-toolbar-group/);
assert.match(css,/\.virtual-exam-pdf-toolbar[^}]*min-height:58px/);
assert.match(css,/\.virtual-pdf-zoom-group output[^}]*font-variant-numeric:tabular-nums/);
assert.match(css,/\.virtual-exam-topbar\{[^}]*grid-template-columns:minmax\(0,1\.45fr\) minmax\(180px,1\.15fr\) 124px minmax\(160px,180px\) 154px/,"La barra del intento debe reservar anchos estables para contador, cronómetro, guardado y entrega.");
assert.match(css,/grid-template-areas:"title progress clock saved finish"/,"Cada bloque superior debe ocupar un área fija.");
assert.match(css,/\.virtual-exam-clock strong[^}]*font-variant-numeric:tabular-nums/,"El cronómetro debe usar números tabulares.");
assert.match(css,/\.virtual-exam-save-status\{[^}]*min-width:160px/,"El mensaje de guardado debe conservar un ancho fijo.");
assert.match(css,/\.virtual-exam-topbar-progress,\.virtual-exam-save-status\{display:grid\}/,"Progreso y estado de guardado deben seguir visibles en tablet.");
assert.match(css,/grid-template-areas:"title clock" "progress progress" "saved saved" "finish finish"/,"En móvil, el cronómetro, progreso, guardado y entrega deben quedar en filas estables.");
assert.doesNotMatch(source.match(/function virtualAnswerClick\(event\)\{[\s\S]*?\n\}/)?.[0]||"",/virtualRenderAnswerSheet\(/,"Marcar una respuesta no debe reconstruir la pantalla ni tocar la barra superior.");

console.log("OK: controles del PDF, zoom, ajuste, posición y distribución de ancho completo");
