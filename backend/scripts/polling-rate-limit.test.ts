import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadSecurityConfig } from '../src/security-config.js';
import { AppError, errorHandler } from '../src/security-errors.js';
import { createRateLimiter, limitAuthenticatedReads } from '../src/security-rate-limit.js';
import type { RoomLifecycleService } from '../src/room-lifecycle.js';

const id = '54697904-eca1-41f5-956c-8a50a41fdba2';
const authenticate: RequestHandler = (req,res,next) => {
 if (req.get('Authorization') !== 'Bearer synthetic') return next(new AppError(401,'UNAUTHENTICATED'));
 res.locals.authenticatedUserId = id; next();
};
function fixture() {
 const service = {readRoom:vi.fn(async()=>({})),setReady:vi.fn(async()=>({}))} as unknown as RoomLifecycleService;
 return {service,app:createApp({config:loadSecurityConfig({NODE_ENV:'test'}),roomService:service,authenticateUser:authenticate,audit:()=>{}})};
}
describe('separate bounded polling budgets', () => {
 it('keeps Ready available after the read budget is exhausted', async () => {
  const {app} = fixture();
  for (let i=0;i<60;i++) expect((await request(app).get('/api/rooms/'+id).set('Authorization','Bearer synthetic')).status).toBe(200);
  const blocked = await request(app).get('/api/rooms/'+id).set('Authorization','Bearer synthetic');
  expect(blocked.status).toBe(429); expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  expect((await request(app).post('/api/rooms/'+id+'/ready').set('Authorization','Bearer synthetic').send({ready:true,consentVersion:'privacy-v1'})).status).toBe(200);
 });
 it('bounds unauthenticated reads before authentication and keeps general limits', async () => {
  const {app,service} = fixture();
  for (let i=0;i<120;i++) expect((await request(app).get('/api/rooms/'+id).set('X-Forwarded-For','192.0.2.'+(i%200))).status).toBe(401);
  expect((await request(app).get('/api/rooms/'+id)).status).toBe(429);
  expect(service.readRoom).not.toHaveBeenCalled();
  for (let i=0;i<60;i++) expect((await request(app).post('/api/auth/login').send({})).status).not.toBe(429);
  expect((await request(app).post('/api/auth/login').send({})).status).toBe(429);
 });
 it('supports two participants polling for thirty minutes without a growing window debt', async () => {
  let now = 0;
  const app = express();
  const perUser = createRateLimiter({limit:60,windowMs:60000,now:()=>now,key:(_req,res)=>res.locals.authenticatedUserId});
  app.use(createRateLimiter({limit:120,windowMs:60000,now:()=>now}));
  app.get('/api/rooms/:id',limitAuthenticatedReads((req,res,next)=>{res.locals.authenticatedUserId=req.get('X-Test-User');next();},perUser),(_req,res)=>res.sendStatus(200));
  app.use(errorHandler);
  for (;now<30*60000;now+=5000) for (const user of ['alice','bob']) {
   expect((await request(app).get('/api/rooms/'+id).set('X-Test-User',user)).status).toBe(200);
  }
 });
});
