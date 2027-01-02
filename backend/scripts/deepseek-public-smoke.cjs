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
  const actualGenerate=deps.generate,actualFetch=deps.fetchPage;
  // Direct search succeeded in the previous cloud check, but no returned URL
  // passed the publisher allowlist. Verify Fetch independently with an exact,
  // independently verified IANA public reference. The fixture never reaches users.
  const knownUrl='https://www.iana.org/help/example-domains';
  if(!approvedPublicUrl(knownUrl))throw Error('Unapproved smoke source');
  let fixtureSearches=0,fetches=0,reservations=0,extract=true,firstReservation=true;
  const input=JSON.stringify({topic:'Public reference domains',speech:[{speaker:'speaker1',
    text:'Documentation authors use example.com because it is reserved for illustrative use and is not available for ordinary registration.'}]});
  const result=await checkPublicClaims(input,[randomUUID(),randomUUID()],{
    ...deps,generate:async(system,data,signal)=>{if(extract){extract=false;return {claims:[{segment:0,
      anchor:'example.com because it is reserved for illustrative use',claim:'IANA reserves example.com for documentation.',query:'site:iana.org example domains reserved documentation'}]};}
      return actualGenerate(system,data,signal);},
    reserve:async()=>{if(firstReservation){firstReservation=false;return true;}try{const ok=await deps.reserve();if(ok)reservations++;return ok;}catch(e){console.log('ROOM DeepSeek smoke: reservation failure '+failureClass(e));throw e;}},
    search:async()=>{fixtureSearches++;return {results:[{title:'Example Domains',url:knownUrl}]};},
    fetchPage:async(url,signal)=>{try{const r=await actualFetch(url,signal);fetches++;return r;}catch(e){console.log('ROOM DeepSeek smoke: fetch failure '+failureClass(e));throw e;}}
  },AbortSignal.timeout(50000));
  console.log('ROOM DeepSeek smoke: attempts reserved='+reservations+' fixture search='+fixtureSearches+' fetch accepted='+fetches);
  if(fixtureSearches!==1||reservations!==1||fetches!==1)throw Error('Budgeted independent fetch not successful');
  console.log('ROOM DeepSeek smoke: budgeted independent public fetch accepted');
  if(result.claims[0]?.verdict==='supported'&&result.claims[0].sources.length===1)
    console.log('ROOM DeepSeek smoke: Groq verified the synthetic public-source claim');
  else console.log('ROOM DeepSeek smoke: public claim inconclusive; no fabricated evidence');
 }finally{await db.$disconnect();}
}
main().catch(()=>{console.error('ROOM DeepSeek smoke failed (no credential or content details logged)');process.exitCode=1;});
