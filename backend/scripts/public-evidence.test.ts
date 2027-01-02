import { afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as web from '../src/public-evidence.js';
import * as proof from '../src/public-evidence-contract.js';
import type { Members } from '../src/evaluation-contracts.js';
const members:Members=[randomUUID(),randomUUID()];
const input=JSON.stringify({topic:'Energy',speech:[{speaker:'speaker1',text:'Solar power comes from sunlight.'},{speaker:'speaker2',text:'Hello world.'}]});
const assessment={findings:[{index:0,relation:'supports',quote:'Solar energy is energy from the sun.'}]};
const selected={claims:[{segment:0,anchor:'Solar power comes from sunlight.',claim:'Sunlight provides solar energy.',query:'solar energy from sunlight'}]};
const searchReply={results:[{title:'Solar Energy',url:'https://www.energy.gov/eere/solar/solar-energy'},{title:'Private',url:'http://127.0.0.1/admin'}]};
const fetchReply={url:searchReply.results[0].url,title:'Solar Energy',content:'Solar energy is energy from the sun.'};
function harness(selection=selected,verdict=assessment){
 const generate=vi.fn().mockResolvedValueOnce(selection).mockResolvedValueOnce(verdict);
 const search=vi.fn(async(_query:string,_signal:AbortSignal)=>searchReply);
 const fetchPage=vi.fn(async(_url:string,_signal:AbortSignal)=>fetchReply);
 const reserve=vi.fn(async()=>true);
 return {generate,search,fetchPage,reserve};
}
afterEach(()=>vi.unstubAllGlobals());
it('caps the estimated price under one dollar per calendar month',()=>{
 expect(web.monthlyRequestCap).toBe(1333);
 expect(web.monthlyRequestCap*0.00075).toBeLessThanOrEqual(1);
});
it('only accepts reviewed public HTTPS source destinations',()=>{
 expect(proof.approvedPublicUrl('https://www.energy.gov/eere/solar/solar-energy')).toBe(true);
 for(const url of ['http://www.energy.gov','https://127.0.0.1/','https://energy.gov.evil.example/','https://user@energy.gov/','https://energy.gov:8443/','https://energy.gov/?id=123'])expect(proof.approvedPublicUrl(url)).toBe(false);
});
it('searches the public paraphrase, fetches approved evidence, and assigns the source to the actual speaker',async()=>{
 const d=harness();const result=await web.checkPublicClaims(input,members,d,new AbortController().signal);
 expect(d.search).toHaveBeenCalledWith('solar energy from sunlight',expect.any(AbortSignal));
 expect(d.fetchPage).toHaveBeenCalledWith(fetchReply.url,expect.any(AbortSignal));
 expect(d.reserve).toHaveBeenCalledTimes(2);
 expect(result.mode).toBe('web');
 expect(result.claims[0]).toMatchObject({participantId:members[0],claimParaphrase:'Sunlight provides solar energy.',verdict:'supported',sources:[{url:fetchReply.url}]});
 const claim=proof.webClaimForWrite(result.claims[0]);
 const mac=proof.signWebClaim(claim,'session','synthetic-fixture');
 expect(proof.storedWebClaim(claim,'session',[mac],'synthetic-fixture')).toEqual(claim);
 expect(proof.storedWebClaim({...claim,verdict:'contradicted'},'session',[mac],'synthetic-fixture')).toBeUndefined();
 expect(proof.storedWebClaim(claim,'another-session',[mac],'synthetic-fixture')).toBeUndefined();
 expect(()=>proof.webClaimForWrite({...claim})).toThrow();
});
it('does not search when the budget reservation is denied',async()=>{
 const d=harness();d.reserve.mockResolvedValue(false);
 const result=await web.checkPublicClaims(input,members,d,new AbortController().signal);
 expect(d.search).not.toHaveBeenCalled();expect(result.claims[0].verdict).toBe('insufficient_evidence');
});
it('does not send private or ungrounded search text',async()=>{
 const d=harness({claims:[{segment:0,anchor:'not in transcript',claim:'Private information about user.',query:'private email person@example.com'}]});
 const result=await web.checkPublicClaims(input,members,d,new AbortController().signal);
 expect(result.claims).toEqual([]);expect(d.search).not.toHaveBeenCalled();expect(d.reserve).not.toHaveBeenCalled();
});
it('does not conclude evidence if the model quote was fabricated',async()=>{
 const d=harness(selected,{findings:[{index:0,relation:'supports',quote:'fabricated citation sentence'}]});
 const result=await web.checkPublicClaims(input,members,d,new AbortController().signal);
 expect(result.claims[0]).toMatchObject({verdict:'insufficient_evidence',sources:[]});
});
it('rejects fetched redirects even if they stay within a trusted host',async()=>{
 const d=harness();d.fetchPage.mockResolvedValue({url:'https://www.energy.gov/other',title:'Other page',content:fetchReply.content});
 const result=await web.checkPublicClaims(input,members,d,new AbortController().signal);
 expect(result.claims[0]).toMatchObject({verdict:'insufficient_evidence',sources:[]});
});

it('does not reserve more than one search and one fetch per claim, with five claims maximum',async()=>{
 const d=harness();
 const speech=Array.from({length:5},(_,i)=>({speaker:'speaker1',text:'Renewable energy public fact '+i+' can be checked.'}));
 d.generate.mockReset().mockResolvedValueOnce({claims:speech.map((x,i)=>({segment:i,anchor:x.text,claim:'Public energy observation number '+i,query:'public energy research number '+i}))}).mockResolvedValueOnce({findings:[]});
 const result=await web.checkPublicClaims(JSON.stringify({topic:'Energy',speech}),members,d,new AbortController().signal);
 expect(result.claims).toHaveLength(5);expect(d.reserve).toHaveBeenCalledTimes(10);
 expect(d.search).toHaveBeenCalledTimes(5);expect(d.fetchPage).toHaveBeenCalledTimes(5);
});
