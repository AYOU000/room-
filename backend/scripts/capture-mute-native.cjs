// Short, isolated native RTC shutdown fixture. Never calls scoring or stores speech.
// Run with tsx after mounting/copying this script and ../src into the backend image.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {dirname, join} = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const {AccessToken,RoomServiceClient,TrackSource} = require('livekit-server-sdk');
const {LiveKitTranscription} = require('../src/livekit-transcription.ts');
const {finalizeCapture} = require('../src/capture-finalization.ts');
const {whisperLiveKit} = require('../src/whisper-livekit.ts');

async function main() {
  assert.equal(process.env.EVALUATION_APPROVED,'false');
  assert.equal(process.env.EVIDENCE_LIVE_APPROVED,'false');
  const rtc = await import('@livekit/rtc-node');
  const {FfiClient} = require(join(dirname(require.resolve('@livekit/rtc-node')),'ffi_client.cjs'));
  const {LocalTrackMuteRequest} = require('@livekit/rtc-ffi-bindings');
  const url = process.env.LIVEKIT_INTERNAL_URL ?? 'http://livekit:7880';
  assert.ok(['livekit','127.0.0.1','localhost'].includes(new URL(url).hostname));
  const media = new RoomServiceClient(url,process.env.LIVEKIT_API_KEY,process.env.LIVEKIT_API_SECRET);
  const id = randomUUID(), members=[randomUUID(),randomUUID()], roomName='capture_fixture_'+id;
  const mode=process.argv[2] ?? 'finish-muted';
  const real=process.argv.includes('--asr');
  const soak=process.argv.includes('--soak');
  if(soak) assert.ok(real && mode==='automatic-disconnect');
  let clips=[];
  if(real) {
    const chunks=[];for await(const chunk of process.stdin) chunks.push(chunk);
    clips=JSON.parse(Buffer.concat(chunks).toString()).map(x=>Buffer.from(x,'base64'));
    assert.equal(clips.length,2);
    if(soak) clips=clips.map((clip,index)=>{
      const pcm=Buffer.alloc(185480*32);
      for(const start of [5000,65000,125000]) clip.copy(pcm,(start+(index===1?27000:0))*32);
      return pcm;
    });
  }
  const token=async(identity,canPublish,canSubscribe)=>{
    const grant=new AccessToken(process.env.LIVEKIT_API_KEY,process.env.LIVEKIT_API_SECRET,{identity,ttl:'2m'});
    grant.addGrant({room:roomName,roomJoin:true,canPublish,canSubscribe,canPublishData:false,
      canPublishSources:[TrackSource.MICROPHONE]});
    return grant.toJwt();
  };
  const clients=[],sources=[],tracks=[];
  let capture, feeding=true, activeAt=null, pumpFailed=false;
  const pumps=[];
  try {
    for(const owner of members) {
      const room=new rtc.Room();clients.push(room);
      await room.connect(url.replace(/^http/,'ws'),await token(owner,false,false),{autoSubscribe:false});
      const before=await media.getParticipant(roomName,owner);
      assert.equal(before.permission.canPublish,false);assert.equal(before.permission.canSubscribe,false);
      const prepared=await media.updateParticipant(roomName,owner,{permission:{canPublish:true,canSubscribe:false,
        canPublishData:false,canPublishSources:[TrackSource.MICROPHONE]}});
      assert.equal(prepared.permission.canPublish,true);assert.equal(prepared.permission.canSubscribe,false);
      assert.deepEqual(prepared.permission.canPublishSources,[TrackSource.MICROPHONE]);
      const source=new rtc.AudioSource(16000,1,100);sources.push(source);
      const track=rtc.LocalAudioTrack.createAudioTrack('synthetic',source);tracks.push(track);
      await room.localParticipant.publishTrack(track,new rtc.TrackPublishOptions({source:rtc.TrackSource.SOURCE_MICROPHONE}));
    }
    const asrUrl=process.env.WHISPERLIVEKIT_URL || 'ws://transcription:8000';
    assert.ok(['transcription','127.0.0.1','localhost'].includes(new URL(asrUrl).hostname));
    const open=real?whisperLiveKit(asrUrl):async receive=>{
      let ms=0, sent=false;
      return {write:async frame=>{
        ms+=frame.byteLength/32;
        if(!sent) {sent=true;receive({segmentId:randomUUID(),revision:0,startMs:0,endMs:20,text:'fixture '.repeat(49),isFinal:true});}
      },close:async()=>{receive({segmentId:randomUUID(),revision:0,startMs:Math.max(20,ms-120),endMs:Math.max(40,ms-100),text:'tail',isFinal:true});}};
    };
    const duration=real?Math.ceil(Math.max(...clips.map(x=>x.length/32)))+6000:6000;
    const now=Date.now();
    capture=new LiveKitTranscription(id,members,now,now+duration,open,()=>{},()=>{},true);
    await capture.connect(url.replace(/^http/,'ws'),()=>token('asr_'+id,false,true));
    for(const [i,source] of sources.entries()) pumps.push((async()=>{
      let nextAt=Date.now(),offset=0;
      while(feeding) {
        await delay(Math.max(0,nextAt-Date.now()));nextAt+=20;
        if(!feeding) break;
        const data=new Int16Array(320);
        if(real && activeAt!==null && offset<clips[i].length) {
          const clip=clips[i].subarray(offset,offset+640);
          for(let j=0;j<clip.length/2;j++)data[j]=clip.readInt16LE(j*2);
          offset+=clip.length;
        }
        await source.captureFrame(new rtc.AudioFrame(data,16000,1,320));
      }
    })().catch(()=>{if(feeding)pumpFailed=true;}));
    await capture.waitUntilReady();
    activeAt=Date.now();capture.activate(activeAt,activeAt+duration);
    for(const owner of members) {
      const active=await media.updateParticipant(roomName,owner,{permission:{canPublish:true,canSubscribe:true,
        canPublishData:false,canPublishSources:[TrackSource.MICROPHONE]}});
      assert.equal(active.permission.canSubscribe,true);assert.equal(active.permission.canPublishData,false);
    }
    const mute=(value)=>tracks.forEach(track=>FfiClient.instance.request({message:{case:'localTrackMute',
      value:new LocalTrackMuteRequest({trackHandle:track.ffi_handle.handle,mute:value})}}));
    await delay(soak?Math.max(0,activeAt+185480-1200-Date.now()):real?duration-5000:1000);
    if(mode!=='automatic-disconnect') mute(true);
    await delay(400);
    if(mode!=='automatic-disconnect') mute(false);
    await delay(600);
    if(mode!=='automatic-disconnect') mute(true);
    await delay(200);
    const end=Date.now();
    if(mode==='disconnect-before') {feeding=false;await Promise.all(clients.map(room=>room.disconnect()));}
    const finishing=finalizeCapture(capture,end,'Synthetic fixture',members);
    feeding=false;
    if(mode==='disconnect-after' || mode==='automatic-disconnect') await Promise.all(clients.map(room=>room.disconnect()));
    // Stop supplying frames too: drain must not depend on a later PCM frame.
    feeding=false;
    const result=await finishing;
    console.log(JSON.stringify({event:'capture.native.mute',mode,realASR:real,drainMs:Date.now()-end,
      transportPassed:!result.diagnostics.reasons.includes('ASR_DRAIN_TIMEOUT'),acceptancePassed:result.diagnostics.eligible,
      ...result.diagnostics}));
    assert.ok(!result.diagnostics.reasons.includes('ASR_DRAIN_TIMEOUT'));
    assert.equal(pumpFailed,false);
    if(mode!=='disconnect-before') assert.equal(result.captureComplete,true);
    if(process.argv.includes('--require-eligible')) assert.equal(result.diagnostics.eligible,true);
  } finally {
    feeding=false;capture?.dispose();
    await Promise.allSettled(clients.map(room=>room.disconnect()));
    await Promise.allSettled(sources.map(source=>source.close()));
    await media.deleteRoom(roomName).catch(()=>{});
    await rtc.dispose();
    await Promise.allSettled(pumps);
  }
}
main().catch(()=>{console.error('Synthetic mute fixture failed; no exception payload logged.');process.exitCode=1;});
