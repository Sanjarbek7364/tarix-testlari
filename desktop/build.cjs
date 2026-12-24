const fs=require("node:fs"), crypto=require("node:crypto");
const read=p=>fs.readFileSync(p,"utf8");
const files=["app.js","style.css","data/books.js","data/config.js"];
const version=JSON.parse(read("www/version.json"));
const bundle={version:version.version};
version.sha256={};
for(const file of files){
 const raw=fs.readFileSync("www/"+file);
 version.sha256[file]=crypto.createHash("sha256").update(raw).digest("hex");
 bundle[file]=raw.toString("utf8");
}
fs.writeFileSync("www/version.json",JSON.stringify(version,null,2)+"\n");
const icon="data:image/png;base64,"+fs.readFileSync("www/icons/icon-192.png").toString("base64");
fs.mkdirSync("dist",{recursive:true});
fs.writeFileSync("dist/Tarixbek.html",`<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tarixbek</title><link rel="icon" href="${icon}"></head><body>
<div id="app">Tarixbek ochilmoqda…</div>
<script id="bundle" type="application/json">${JSON.stringify(bundle).replaceAll("<","\\u003c")}</script>
<script>${read("desktop/runtime.js")}</script></body></html>`);
