// Credential/remote integration check on synthetic input only; never prints provider content.
const {configuredGroqRecognizer}=require('../dist/groq-transcription.js');
const {configuredProvider}=require('../dist/evaluation-provider.js');
const {scoreOutput}=require('../dist/evaluation-contracts.js');
const {randomUUID}=require('node:crypto');
async function main() {
  const open=configuredGroqRecognizer(), provider=configuredProvider();
  if(!open || !provider) throw new Error('Disabled');
  const controller=new AbortController();
  let failed=false;
  const recognizer=await open(()=>{},controller.signal,()=>{failed=true;});
  // A low-amplitude synthetic waveform (not a recording), solely for format/API validation.
  const frame=Buffer.alloc(6400);
  for(let i=0;i<3200;i++)frame.writeInt16LE(Math.round(20*Math.sin(i/10)),i*2);
  for(let i=0;i<10;i++) await recognizer.write(frame);
  await recognizer.close();
  if(failed || !recognizer.diagnostics().summaryReceived) throw new Error('Transcription');
  console.log('ROOM Groq smoke: synthetic audio accepted');
  const input=JSON.stringify({topic:'Should a library open longer?',
    speech:[{speaker:'speaker1',text:'Longer hours can help students study after class. The library already provides quiet space and materials.'},
      {speaker:'speaker2',text:'Extended hours require staffing and energy. A pilot with measured use would help decide.'}]});
  scoreOutput(await provider.evaluate(input,AbortSignal.timeout(25_000)),[randomUUID(),randomUUID()]);
  console.log('ROOM Groq smoke: validated synthetic scores');
}
main().catch(()=>{console.error('ROOM Groq smoke: provider check failed (no details logged)');process.exitCode=1;});
