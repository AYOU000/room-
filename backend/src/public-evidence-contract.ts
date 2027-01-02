import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const webConsent='privacy-groq-evidence-v1';
const publishers=['who.int','un.org','worldbank.org','oecd.org','imf.org','europa.eu','rfc-editor.org','iana.org','w3.org','nature.com','science.org','acm.org','ieee.org'];
/** Only server-reviewed public publisher domains; no IPs, private URLs, userinfo, queries or redirects. */
export function approvedPublicUrl(raw:string) {
  try {
    const u=new URL(raw), h=u.hostname;
    if(raw.length>1000||u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||
       !/^[a-z0-9.-]+$/.test(h)||u.href!==raw||/%(?:2f|5c|00)/i.test(u.pathname))return false;
    return /\.(?:gov|edu|gov\.uk|ac\.uk|gov\.cn|edu\.cn)$/.test(h)||
      publishers.some(p=>h===p||h.endsWith('.'+p));
  } catch { return false; }
}
/** Conservative public paraphrase boundary, with separate model public-only selection. */
export function safePublicText(text:string,max=240) {
  return text.length>=8&&text.length<=max&&/^[\p{L}\p{M}\p{N} ,.:%()'’\-]+$/u.test(text)&&
    !/\d{7,}|\b(?:my|mine|our home|password|api key|phone|email|address|passport|private|account number|social security|contact details|lives at)\b/i.test(text)&&
    !/住址|身份证|电话号码|手机号|密码|我的|邮箱|رقم الهاتف|عنواني|كلمة المرور|بريدي/u.test(text);
}
const sourceSchema=z.strictObject({title:z.string().trim().min(1).max(300),url:z.string().refine(approvedPublicUrl),accessedAt:z.iso.datetime()});
export const webClaimSchema=z.strictObject({
  participantId:z.uuid(),claimParaphrase:z.string().refine(v=>safePublicText(v)),
  verdict:z.enum(['supported','contradicted','insufficient_evidence']),
  explanation:z.string().min(1).max(240),sources:z.array(sourceSchema).max(1),
}).refine(c=>c.verdict==='insufficient_evidence'?c.sources.length===0:c.sources.length===1);
export type WebClaim=z.infer<typeof webClaimSchema>;
const issued=new WeakSet<WebClaim>();
export function issueWebClaim(value:WebClaim):WebClaim{
  const claim=webClaimSchema.parse(value);
  claim.sources.forEach(Object.freeze);Object.freeze(claim.sources);Object.freeze(claim);issued.add(claim);return claim;
}
export function webClaimForWrite(value:unknown):WebClaim{
  if(!value||typeof value!=='object'||!issued.has(value as WebClaim))throw new Error('UNVERIFIED_WEB_CLAIM');
  return webClaimSchema.parse(value);
}
function signatureData(claim:WebClaim,session:string){
  return JSON.stringify([session,claim.participantId,claim.claimParaphrase,claim.verdict,claim.explanation,
    claim.sources.map(s=>[s.title,s.url,s.accessedAt])]);
}
export function signWebClaim(claim:WebClaim,session:string,secret:string):string{
  if(!secret)throw new Error('EVIDENCE_PROOF_KEY_MISSING');
  return createHmac('sha256',secret).update('room-public-evidence-v1\0'+signatureData(claim,session)).digest('hex');
}
export function storedWebClaim(value:unknown,session:string,proofs:readonly (string|null|undefined)[],secret=process.env.AUTH_JWT_SECRET??''):WebClaim|undefined{
  const decoded=webClaimSchema.safeParse(value);
  if(!decoded.success)return;
  const result=decoded.data;
  if(!result.sources.length)return result;
  if(!secret||proofs.length!==1||typeof proofs[0]!=='string'||!/^[a-f0-9]{64}$/.test(proofs[0]))return;
  const expected=signWebClaim(result,session,secret);
  return timingSafeEqual(Buffer.from(proofs[0],'hex'),Buffer.from(expected,'hex'))?result:undefined;
}
