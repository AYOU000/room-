# Live lobby integration

Open `/lobby`, also linked from the sample dashboard. The lobby uses authenticated API calls for create/join/read/update/ready/leave; it never substitutes sample rooms. The dashboard's existing cards remain explicitly sample data.

The authentication owner must call `setAuthSession({ userId, accessToken })` from `frontend/src/lib/auth-session.ts` on successful login and refresh, and `setAuthSession(null)` on logout. Tokens remain in memory. The backend validates the token independently. No login screen, credential storage, or browser token-pasting bypass is added. Until the account flow supplies a session, the lobby displays a sign-in requirement.

Both slots, connection status and readiness refresh every two seconds. Creator-only settings edits reset consent UI when settings change. Readiness requires explicit acknowledgement. Invite codes are kept in component memory only; reload cannot retrieve the one-time secret. Room IDs are preserved in the route query for reload. Guest departure releases the slot; creator departure cancels. This lobby covers admission and readiness only; audio preflight/start/live debate integration remains separate.

Backend create/join/update/ready routes and transactional two-account admission were already implemented. PostgreSQL room-row locks serialize join/start/leave/edit, with unique session/user and session/slot plus slot CHECK constraints. Existing service tests are not a substitute for a real PostgreSQL race test.

## AT-02 handoff for M1 and M3

Run `npm run db:generate`, `npm run db:deploy` and `npm run test:lobby` from `backend` with DATABASE_URL pointing to a disposable PostgreSQL database. The executable API fixture uses four synthetic accounts, a test-only authentication middleware, the actual HTTP routes and the production Prisma service. It removes its own records after the run.

| Request and identity | Expected response |
| --- | --- |
| Three different guests POST /api/rooms/join with the same valid inviteCode | One 200, two 409 ROOM_FULL. Slot 1 is the creator and slot 2 is the winning guest. |
| Winning guest retries join | 200 with the same two participants |
| Anonymous POST /api/rooms | 401 UNAUTHENTICATED |
| Nonmember GET /api/rooms/{id} | 404 NOT_FOUND |
| Guest PATCH /api/rooms/{id} | 403 FORBIDDEN |
| Creator changes duration after both are ready | 200 with both ready flags false |
| Guest leaves, then replacement joins | 204 followed by 200 |
| Join after creator leaves or invitation expires | 404 INVITE_INVALID |

For M3, the JSON error code is under `error.code`. The join form keeps the code available for correction. Successful create and join responses can be exercised with the fixture in `backend/scripts/lobby-acceptance.ts`.
