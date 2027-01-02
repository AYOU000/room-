// One-time provider smoke, synthetic public text only. Requests reserve from the durable counter.
const {PrismaClient}=require('@prisma/client');
const {randomUUID}=require('node:crypto');
const {configuredPublicEvidenceDependencies,checkPublicClaims}=require('../dist/public-evidence.js');
const {approvedPublicUrl}=require('../dist/public-evidence-contract.js');
// Only fixed stages, counts and allowlisted error classes are emitted.
const failureClass=e=>['AbortError','TimeoutError','TypeError','SyntaxError','PrismaClientKnownRequestError','ZodError'].includes(e?.name)?e.name:'Other';
async function main(){
 const db=new PrismaClient();
 try{
  const deps=configuredPublicEvidenceDependencies(db);
  if(!deps)throw Error('Evidence disabled');
  const actualGenerate=deps.generate,actualSearch=deps.search,actualFetch=deps.fetchPage;
  let searches=0,fetches=0,reservations=0,extract=true;
  const input=JSON.stringify({topic:'Public reference domains',speech:[{speaker:'speaker1',
    text:'Documentation authors use example.com because it is reserved for illustrative use and is not available for ordinary registration.'}]});
  const result=await checkPublicClaims(input,[randomUUID(),randomUUID()],{
    ...deps,generate:async(system,data,signal)=>{if(extract){extract=false;return {claims:[{segment:0,
      anchor:'example.com because it is reserved for illustrative use',claim:'IANA reserves example.com for documentation.',query:'site:iana.org example domains reserved documentation'}]};}
      return actualGenerate(system,data,signal);},
    reserve:async()=>{try{const ok=await deps.reserve();if(ok)reservations++;return ok;}catch(e){console.log('ROOM DeepSeek smoke: reservation failure '+failureClass(e));throw e;}},
    search:async(query,signal)=>{try{const r=await actualSearch(query,signal);searches++;const results=Array.isArray(r?.results)?r.results:[];console.log('ROOM DeepSeek smoke: search results='+results.length+' approved='+results.filter(row=>typeof row?.url==='string'&&approvedPublicUrl(row.url)).length);return r;}catch(e){console.log('ROOM DeepSeek smoke: search failure '+failureClass(e));throw e;}},
    fetchPage:async(url,signal)=>{try{const r=await actualFetch(url,signal);fetches++;return r;}catch(e){console.log('ROOM DeepSeek smoke: fetch failure '+failureClass(e));throw e;}}
  },AbortSignal.timeout(50000));
  console.log('ROOM DeepSeek smoke: attempts reserved='+reservations+' search accepted='+searches+' fetch accepted='+fetches);
  if(searches!==1||fetches!==1)throw Error('Search/fetch not both successful');
  console.log('ROOM DeepSeek smoke: budgeted public search and fetch accepted');
  if(result.claims[0]?.verdict==='supported'&&result.claims[0].sources.length===1)
    console.log('ROOM DeepSeek smoke: Groq verified the synthetic public-source claim');
  else console.log('ROOM DeepSeek smoke: public claim inconclusive; no fabricated evidence');
 }finally{await db.$disconnect();}
}
main().catch(()=>{console.error('ROOM DeepSeek smoke failed (no credential or content details logged)');process.exitCode=1;});
