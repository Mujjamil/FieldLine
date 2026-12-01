import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import { version } from "@field/shared";

test("two organizations, one-time enrollment, consent and session lifecycle", async (t) => {
  const schema = "verify_" + randomUUID().replaceAll("-", "");
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query("CREATE SCHEMA " + schema);
  t.after(async () => {
    await admin.query("DROP SCHEMA " + schema + " CASCADE");
    await admin.end();
  });
  process.env.FIELDLINE_TEST_SCHEMA = schema;
  process.env.DEMO_PASSWORD = "test-password";
  for (const action of ["migrate", "seed"])
    execFileSync(process.execPath, ["scripts/database.mjs", action]);
  const { createApp, pool } = await import("../src/api");
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  const base = await app.getUrl();
  try {
    async function call(
      path: string,
      token = "",
      body?: unknown,
      status = body === undefined ? 200 : 201,
    ) {
      const r = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      assert.equal(r.status, status, path + " " + JSON.stringify(data.message));
      return data;
    }
    const sign = async (email: string) =>
      (await call("/login", "", { email, password: "test-password" })).token;
    const a = await sign("admin@north.test"),
      b = await sign("admin@south.test"),
      member = await sign("member@north.test");
    await call("/invitations", b, { email: "member@north.test" }, 404);
    const { code } = await call("/invitations", a, {
      email: "member@north.test",
    });
    const enrollment = { code, name: "Test handset" };
    const { token, device } = await call("/enroll", member, enrollment);
    await call("/enroll", member, enrollment, 409);
    const id = randomUUID(),
      path = "/sessions/" + id;
    await call("/sessions", token, { id }, 403);
    await call("/consent", token, { version });
    await call("/sessions", member, { id }, 403);
    await call("/sessions", token, { id });
    await call("/sessions", token, { id });
    const old = {
      id: randomUUID(),
      latitude: 20,
      longitude: 35,
      accuracy: 7,
      measured: new Date().toISOString(),
    };
    const recent = {
      batteryPercent: 0,
      ...old,
      id: randomUUID(),
      latitude: 21,
      measured: new Date(Date.now() + 1).toISOString(),
    };
    await t.test(
      "uploads are idempotent and late fixes preserve the newest map position",
      async () => {
        assert.equal(
          (await call(path + "/points", token, { points: [recent] })).inserted,
          1,
        );
        assert.equal(
          (await call(path + "/points", token, { points: [recent] })).inserted,
          0,
        );
        assert.equal(
          (await call(path + "/points", token, { points: [old] })).inserted,
          1,
        );
        const d = await call("/devices/" + device, a);
        assert.equal(d.latitude, 21);
        assert.equal(d.measured, recent.measured);
        assert.equal(d.accuracy, 7);
        assert.equal(d.battery_percent, 0);
        assert.equal(d.battery_measured, recent.measured);
        await call(path + "/points", token, {points:[{...recent,batteryPercent:101}]}, 400);
        const newer = {...old,id:randomUUID(),measured:new Date(Date.parse(recent.measured)+1).toISOString()};
        await call(path + "/points", token, {points:[newer]});
        const after = await call("/devices/"+device,a);
        assert.equal(after.battery_measured,recent.measured);
        assert.equal(after.battery_percent,0);
        assert.ok(d.received);
        await call(
          path + "/points",
          token,
          { points: [{ ...old, latitude: 91 }] },
          400,
        );
        await call(
          path + "/points",
          token,
          { points: [{ ...old, measured: "2000-01-01T00:00:00.000Z" }] },
          400,
        );
      },
    );
    await t.test(
      "tenant and role boundaries apply to list, detail and writes",
      async () => {
        await call("/devices/" + device, b, undefined, 404);
        assert.ok(
          !(await call("/devices", b)).some(
            (d: { id: string }) => d.id === device,
          ),
        );
        await call("/devices", member, undefined, 403);
        const other = await sign("member@south.test");
        const south = await call("/enroll", other, {
          code: "south-demo-invite",
          name: "South phone",
        });
        await call(path + "/points", south.token, { points: [old] }, 404);
        await call(path + "/close", south.token, { state: "stopped" }, 404);
        await call(
          path + "/points",
          token,
          { device: south.device, points: [old] },
          400,
        );
      },
    );
    await t.test(
      "Pause and Stop reject queued uploads and delayed Start",
      async () => {
        await call(path + "/close", token, { state: "paused" });
        await call(path + "/points", token, { points: [old] }, 409);
        await call(path + "/close", token, { state: "stopped" });
        await call(path + "/close", token, { state: "stopped" });
        await call("/sessions", token, { id }, 409);
        const next = randomUUID();
        await call("/sessions", token, { id: next });
        await call("/sessions/" + next + "/close", token, { state: "stopped" });
        await call(
          "/sessions/" + next + "/points",
          token,
          { points: [old] },
          409,
        );
        const delayed = randomUUID();
        await call("/sessions/" + delayed + "/close", token, {
          state: "paused",
        });
        await call("/sessions", token, { id: delayed }, 409);
      },
    );
  } finally {
    await app.close();
    await pool.end();
  }
});
