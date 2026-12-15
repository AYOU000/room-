// Run against a migrated, disposable PostgreSQL database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { createApp } from "../src/app.js";
import { PrismaRoomLifecycleService } from "../src/room-lifecycle.js";
import { AppError } from "../src/security-errors.js";

async function main() {
  const prisma = new PrismaClient();
  const users: string[] = Array.from({ length: 4 }, () => randomUUID());
  const [creator, ...guests] = users;
  const tokens = new Map(users.map(id => [id, randomUUID()]));
  const service = new PrismaRoomLifecycleService(prisma);
  const app = createApp({
    roomService: service,
    audit: () => {},
    authenticateUser(req, res, next) {
      const identity = users.find(id => req.get("Authorization") === `Bearer ${tokens.get(id)}`);
      if (!identity) return next(new AppError(401, "UNAUTHENTICATED"));
      res.locals.authenticatedUserId = identity;
      next();
    },
  });
  const api = request(app);
  const auth = (id: string) => ({ Authorization: `Bearer ${tokens.get(id)}` });
  const create = () => api.post("/api/rooms").set(auth(creator)).send({ title: "Synthetic debate topic" }).expect(201);
  const join = (id: string, inviteCode: string) => api.post("/api/rooms/join").set(auth(id)).send({ inviteCode });
  try {
    await prisma.user.createMany({ data: users.map(id => ({ id })) });
    await api.post("/api/rooms").send({ title: "Synthetic debate topic" }).expect(401);
    const { body: room } = await create();
    const path = `/api/rooms/${room.room.id}`;
    const results = await Promise.all(guests.map(id => join(id, room.inviteCode)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409, 409]);
    for (const response of results.filter(r => r.status === 409)) assert.equal(response.body.error.code, "ROOM_FULL");
    const guest = guests[results.findIndex(r => r.status === 200)];
    const outsider = guests.find(id => id !== guest)!;
    await join(guest, room.inviteCode).expect(200);
    assert.deepEqual(await prisma.sessionParticipant.findMany({
      where: { sessionId: room.session.id }, orderBy: { slot: "asc" }, select: { slot: true, userId: true },
    }), [{ slot: 1, userId: creator }, { slot: 2, userId: guest }]);
    await api.get(path).set(auth(outsider)).expect(404);
    await api.patch(path).set(auth(guest)).send({ durationSeconds: 900 }).expect(403);
    for (const id of [creator, guest]) {
      await api.post(path + "/ready").set(auth(id)).send({ ready: true, consentVersion: "privacy-v1" }).expect(200);
    }
    const prepare = () => service.prepareStart(room.room.id, creator, "privacy-v1", new Date());
    await assert.rejects(prepare, {code: "AUDIO_NOT_CONNECTED"});
    const connectMics = () => prisma.sessionParticipant.updateMany({where:{sessionId:room.session.id},
      data:{audioConnected:true, microphoneReady:true, audioObservedAt:new Date()}});
    await connectMics();
    assert.equal((await prepare()).session.state, "waiting");
    const { body: edited } = await api.patch(path).set(auth(creator)).send({ durationSeconds: 900 }).expect(200);
    assert.deepEqual(edited.participants.map((p: {ready:boolean}) => p.ready), [false, false]);
    for (const id of [creator, guest]) {
      await api.post(path + "/ready").set(auth(id)).send({ready:true, consentVersion:"privacy-v1"}).expect(200);
    }
    await connectMics();
    const prepared = await prepare();
    await api.post(path + "/leave").set(auth(guest)).send({}).expect(204);
    await join(outsider, room.inviteCode).expect(200);
    for (const id of [creator, outsider]) {
      await api.post(path + "/ready").set(auth(id)).send({ready:true, consentVersion:"privacy-v1"}).expect(200);
    }
    await connectMics();
    assert.equal((await prepare()).participants[1]?.participantId, outsider);
    // Same room settings and fresh preflight, but the capture still belongs to the previous guest.
    await assert.rejects(service.startRoom(room.room.id, creator, "privacy-v1", new Date(),
      prepared), {code:"STATE_CONFLICT"});
    assert.equal((await prepare()).session.state, "waiting");
    await api.post(path + "/leave").set(auth(creator)).send({}).expect(204);
    assert.equal((await api.get(path).set(auth(outsider)).expect(200)).body.session.state, "cancelled");
    assert.equal((await join(guest, room.inviteCode).expect(404)).body.error.code, "INVITE_INVALID");
    const { body: expired } = await create();
    await prisma.room.update({ where: { id: expired.room.id }, data: { inviteExpiresAt: new Date(0) } });
    assert.equal((await join(guest, expired.inviteCode).expect(404)).body.error.code, "INVITE_INVALID");
    const {body: fresh} = await create();
    await join(guest, fresh.inviteCode).expect(200);
    for (const id of [creator,guest]) await service.setReady(fresh.room.id,id,"privacy-v1",true,new Date());
    await prisma.sessionParticipant.updateMany({where:{sessionId:fresh.session.id},
      data:{audioConnected:true,microphoneReady:true,audioObservedAt:new Date()}});
    const authorized = await service.prepareStart(fresh.room.id,creator,"privacy-v1",new Date());
    const active = await service.startRoom(fresh.room.id,creator,"privacy-v1",new Date(),authorized);
    assert.equal(active.session.state,"active");
    assert.equal(Number(active.session.endsAt)-Number(active.session.startedAt),fresh.room.durationSeconds*1000);
    console.log("Startup checks passed for current microphones, changed membership and the server timer.");
    console.log("AT-02 passed: racing guests 200/409/409, two distinct persisted slots. Permissions, retry, ready reset, replacement, cancellation and expiry passed.");
  } finally {
    try {
      await prisma.room.deleteMany({ where: { creatorId: creator } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await prisma.$disconnect();
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
