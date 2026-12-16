/* Canto en vivo - app offline. Change SHELL when releasing shell updates. */
const SHELL='canto-app-shell-v3', RUNTIME='canto-app-runtime-v1', META='canto-app-meta-v1';
const root=new URL(self.registration.scope);
const url=p=>new URL(p,root).href;
const appFiles=['Canto-voz.html','manifest.webmanifest','local-engine.js','phone-engine.js','icon-192.png','icon-512.png'];
const testKey=url('__canto_network_test__');
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const cache=await caches.open(SHELL);
 await cache.addAll(appFiles.map(p=>new Request(url(p),{cache:'reload'})));
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 const names=await caches.keys();
 await Promise.all(names.filter(n=>n.startsWith('canto-app-shell-')&&n!==SHELL).map(n=>caches.delete(n)));
 await self.clients.claim();
})()));
async function testActive(){
 const c=await caches.open(META),r=await c.match(testKey);
 return !!r&&Number(await r.text())>Date.now();
}
self.addEventListener('message',e=>{
 if(!e.ports[0])return;
 const port=e.ports[0];
 e.waitUntil((async()=>{
  try{
   const c=await caches.open(META);
   if(e.data?.type==='CANTO_TEST_ON')await c.put(testKey,new Response(String(Date.now()+300000)));
   if(e.data?.type==='CANTO_TEST_OFF')await c.delete(testKey);
   const shell=await caches.open(SHELL);
   port.postMessage({ok:true,test:await testActive(),shell:!!(await shell.match(url('Canto-voz.html')))});
  }catch(err){port.postMessage({ok:false,error:String(err)})}
 })());
});
function allowedExternal(u){
 return (u.hostname==='cdn.jsdelivr.net'&&u.pathname.startsWith('/npm/'))||
 (u.hostname==='huggingface.co'&&(/\/onnx-community\/(whisper-tiny|wav2vec2-lv-60-espeak-cv-ft-ONNX)\/resolve\//).test(u.pathname));
}
function offlineMiss(){return new Response('Recurso todavía no guardado sin conexión.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})}
self.addEventListener('fetch',e=>{
 const req=e.request,u=new URL(req.url);
 if(req.method!=='GET'||!/^https?:$/.test(u.protocol))return;
 const local=u.origin===root.origin&&u.pathname.startsWith(root.pathname);
 if(local){
  const name=u.pathname.slice(root.pathname.length),file=req.mode==='navigate'&&['','index.html','Canto-voz.html'].includes(name)?'Canto-voz.html':name;
  if(!appFiles.includes(file)){e.respondWith((async()=>await testActive()?offlineMiss():fetch(req))());return}
  e.respondWith((async()=>{
   const c=await caches.open(SHELL),hit=await c.match(url(file));
   if(hit)return hit;
   if(await testActive())return offlineMiss();
   try{const res=await fetch(url(file));if(res.ok)await c.put(url(file),res.clone());return res}catch{return offlineMiss()}
  })());
 }else if(allowedExternal(u)){
  e.respondWith((async()=>{
   const c=await caches.open(RUNTIME),hit=await c.match(req);
   if(hit)return hit;
   // Transformers.js already saves the ONNX weights in its own cache. Avoid a second huge copy.
   const weight=/\.onnx(?:_data)?$/.test(u.pathname);
   if(weight){const modelCache=await caches.open('transformers-cache'),modelHit=await modelCache.match(req);if(modelHit)return modelHit}
   if(await testActive())return offlineMiss();
   try{const res=await fetch(req);if(!weight&&(res.ok||res.type==='opaque')&&res.status!==206){try{await c.put(req,res.clone())}catch{}}return res}catch{return offlineMiss()}
  })());
 }else{e.respondWith((async()=>await testActive()?offlineMiss():fetch(req))())}
});
