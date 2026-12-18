// Motor fonético experimental: compara fonemas reconocidos (IPA) con la
// pronunciación aproximada de cada verso en español latinoamericano.

// Spanish (Latin American) approximate grapheme-to-phoneme mapping.
// Shared symbols with the acoustic IPA stream; no service is called.
export function spanishPhones(text){
 return text.toLowerCase().normalize('NFC').replace(/[áà]/g,'a').replace(/[éè]/g,'e').replace(/[íì]/g,'i').replace(/[óò]/g,'o').replace(/[úù]/g,'u')
 .replace(/ch/g,'C').replace(/ll/g,'Y').replace(/rr/g,'R').replace(/ñ/g,'N')
 .replace(/qu(?=[ei])/g,'k').replace(/gü(?=[ei])/g,'gw').replace(/gu(?=[ei])/g,'g')
 .replace(/g(?=[ei])/g,'j').replace(/c(?=[ei])/g,'s').replace(/c/g,'k').replace(/z/g,'s')
 .replace(/j/g,'J').replace(/v/g,'b').replace(/h/g,'').replace(/x/g,'ks').replace(/\by\b/g,'i').replace(/y/g,'Y')
 .replace(/ü/g,'u').replace(/q/g,'k').replace(/[^a-zCYRNJ]/g,'').replace(/(.)\1+/g,'$1');
}
function acousticPhones(text){
 return text.toLowerCase().replace(/<[^>]*>/g,'').normalize('NFD')
 .replace(/t\s*[͜͡]?\s*[ʃɕ]/g,'C').replace(/d\s*[͜͡]?\s*[ʒʑ]/g,'Y')
 .replace(/ɲ/g,'N').replace(/[ʎɟʝʒ]/g,'Y').replace(/[ɡɣɢ]/g,'g').replace(/[βʋv]/g,'b').replace(/[ðɖ]/g,'d')
 .replace(/[ɾɹɻ]/g,'r').replace(/r̄/g,'R').replace(/[xχhɦ]/g,'J').replace(/[θʃʂʒz]/g,'s')
 .replace(/[ŋɱ]/g,'n').replace(/[ɑɐæ]/g,'a').replace(/[ɛəɜɘ]/g,'e').replace(/[ɪɨɩ]/g,'i')
 .replace(/[ɔɒɵ]/g,'o').replace(/[ʊʉ]/g,'u').replace(/[ʔ]/g,'').replace(/j/g,'Y').replace(/w/g,'u')
 .replace(/[\u0300-\u036f]/g,'').replace(/[^a-zCYRNJ]/g,'').replace(/(.)\1+/g,'$1');
}
const vowel=c=>'aeiou'.includes(c);
function phoneSimilarity(a,b){
 if(a===b)return 1;
 if(['rR','iY','uwh','sJ','bd','mn','kg'].some(group=>group.includes(a)&&group.includes(b)))return .45;
 if(vowel(a)&&vowel(b))return .15;
 return 0;
}
// Local alignment, weighted substitutions and gaps. Require the observed
// suffix to end near the latest acoustic frame; silence never advances.
function alignPhones(obs,ref){
 const n=obs.length,m=ref.length,w=m+1;
 const score=new Float32Array((n+1)*w),matches=new Uint16Array(score.length),cons=new Uint16Array(score.length),length=new Uint16Array(score.length),used=new Uint16Array(score.length);
 let best=null;
 for(let i=1;i<=n;i++)for(let j=1;j<=m;j++){
  const k=i*w+j,sim=phoneSimilarity(obs[i-1],ref[j-1]);
  const diag=score[k-w-1]+(sim===1?2:sim>.3?.7:-1.4),up=score[k-w]-1.05,left=score[k-1]-1.05;
  const max=Math.max(0,diag,up,left);if(max===0)continue;
  const isDiag=max===diag,p=isDiag?k-w-1:max===up?k-w:k-1;
  score[k]=max;matches[k]=matches[p]+(isDiag&&sim===1?1:0);
  cons[k]=cons[p]+(isDiag&&sim===1&&!vowel(ref[j-1])?1:0);
  length[k]=length[p]+1;used[k]=used[p]+(max===left&&!isDiag?0:1);
  const exact=matches[k],quality=exact/length[k];
  if(i<n-3||exact<7||quality<.72||cons[k]<2||used[k]<7)continue;
  const rank=max-1.5*(n-i);
  if(!best||rank>best.rank)best={rank,exact,quality,cons:cons[k],end:i};
 }
 return best;
}
export function locatePhones(raw,reference,current){
 const obs=acousticPhones(raw).slice(-64);
 if(obs.length<7||new Set(obs).size<4)return null;
 const candidates=[];
 reference.forEach((ref,index)=>{
  const hit=alignPhones(obs,ref);if(!hit)return;
  const delta=index-current,near=delta>=0&&delta<=2;
  if(!near&&(hit.exact<11||hit.quality<.79))return;
  candidates.push({...hit,index,rank:hit.rank-(delta<0?2:0)-Math.min(12,Math.abs(delta))*.32});
 });
 candidates.sort((a,b)=>b.rank-a.rank);
 const first=candidates[0],next=candidates[1];
 if(!first||first.index===current)return null;
 if(next&&first.rank-next.rank<1.9)return null;
 return first;
}
