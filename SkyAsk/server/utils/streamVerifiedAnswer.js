const {setTimeout:delay}=require('node:timers/promises');
async function streamVerifiedAnswer(text,send,{signal,immediate=false}={}) {
  const chars=Array.from(text),size=Math.max(6,Math.ceil(chars.length/100));
  for(let i=0;i<chars.length;i+=size){
    signal?.throwIfAborted();send({type:'chunk',content:chars.slice(i,i+size).join('')});
    if(!immediate&&i+size<chars.length)await delay(24,undefined,{signal});
  }
}
module.exports={streamVerifiedAnswer};
