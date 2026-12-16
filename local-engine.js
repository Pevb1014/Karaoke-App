const PHONETIC=new URL(self.location.href).searchParams.get('engine')==='phones';

(async()=>{
try{
 const {pipeline,env,AutoModelForCTC,AutoFeatureExtractor}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1');
 env.allowLocalModels=false;env.useBrowserCache=true;env.backends.onnx.wasm.numThreads=1;
 const progress_callback=p=>{if(p.status==='progress'&&p.total)postMessage({loading:p.file.split('/').pop()+' '+Math.round(p.progress)+'%'})};
 let model;
 if(PHONETIC){
 const name='onnx-community/wav2vec2-lv-60-espeak-cv-ft-ONNX';
 const response=await fetch('https://huggingface.co/'+name+'/resolve/main/vocab.json');
 if(!response.ok)throw Error('Vocabulario fonético no disponible ('+response.status+')');
 const vocab=await response.json(),labels=Object.fromEntries(Object.entries(vocab).map(([k,v])=>[v,k]));
 const extractor=await AutoFeatureExtractor.from_pretrained(name);
 const acoustic=await AutoModelForCTC.from_pretrained(name,{device:'wasm',dtype:'q8',progress_callback});
 model=async(audio)=>{
 const features=await extractor(audio);
 const {logits}=await acoustic(features);
 const width=logits.dims[logits.dims.length-1],values=logits.data;
 let prev=-1;const phones=[];
 for(let t=0;t<values.length;t+=width){
 let id=0;for(let j=1;j<width;j++)if(values[t+j]>values[t+id])id=j;
 if(id!==prev&&id!==0&&labels[id]&&!labels[id].startsWith('<'))phones.push(labels[id]);
 prev=id;
 }
 logits.dispose?.();return {text:phones.join(' ')};
 };
 }else model=await pipeline('automatic-speech-recognition','onnx-community/whisper-tiny',{device:'wasm',dtype:'q8',progress_callback});
 self.onmessage=async({data})=>{
 try{const out=await model(data.audio,PHONETIC?{}:{language:data.language,task:'transcribe',max_new_tokens:48});postMessage({id:data.id,text:out.text.trim()})}
 catch(e){postMessage({error:e.message})}
 };
 postMessage({loading:'Comprobando inferencia local…'});await model(new Float32Array(PHONETIC?16000:32000),PHONETIC?{}:{language:'es',task:'transcribe',max_new_tokens:4});
 postMessage({ready:true})
}catch(e){postMessage({error:e.message})}
})();
