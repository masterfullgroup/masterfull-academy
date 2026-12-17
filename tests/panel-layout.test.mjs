import assert from "node:assert/strict";
import fs from "node:fs";

const css=fs.readFileSync(new URL("../styles.css",import.meta.url),"utf8");
const html=fs.readFileSync(new URL("../index.html",import.meta.url),"utf8");

assert.match(css,/body\.app-shell-mode:not\(\.teacher-shell-mode\)>main\{width:calc\(100% - 230px\);max-width:none;[^}]*padding:24px/);
assert.match(css,/body\.teacher-shell-mode\.app-shell-mode>main\{width:calc\(100% - 248px\);max-width:none;[^}]*padding:24px/);
assert.match(css,/body\.app-shell-mode>main:has\(\.virtual-exam-info-page\)\{padding:0\}/);
assert.match(css,/body\.teacher-shell-mode #teacher-view\{width:100%;max-width:none/);
assert.match(css,/\.virtual-exam-info-page\{width:100%;max-width:none;margin:0;padding:24px;gap:16px\}/);
assert.match(css,/\.virtual-info-start-button:not\(:disabled\)\{border-color:#103447!important;background:#103447!important;color:#fff!important/);
assert.match(css,/@media\(max-width:900px\)[\s\S]*?body\.teacher-shell-mode\.app-shell-mode>main\{width:100%;margin:0;padding:18px/);
assert.match(css,/@media\(max-width:600px\)[\s\S]*?\.virtual-exam-info-page\{padding:16px;gap:12px\}/);
assert.match(html,/styles\.css\?v=20261216-06&virtual=20261216-08/);

console.log("OK: paneles ocupan el ancho disponible y ajustan sus márgenes en desktop, tablet y móvil");
