import { configureSchema } from "./search-path.mjs";
import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import { randomBytes, scryptSync, createHash } from "node:crypto";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await configureSchema(db);
const q = (sql, args) => db.query(sql, args);
try {
  await q("BEGIN");
  await q("SELECT pg_advisory_xact_lock(624015)");
  if (process.argv[2] === "migrate") {
    await q("CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY)");
    for (const file of (await readdir("db/migrations")).sort()) {
      if ((await q("SELECT 1 FROM migrations WHERE name=$1", [file])).rowCount)
        continue;
      await q(await readFile("db/migrations/" + file, "utf8"));
      await q("INSERT INTO migrations VALUES($1)", [file]);
    }
  } else if (process.argv[2] === "seed") {
    if (!process.env.DEMO_PASSWORD)
      throw Error("Set DEMO_PASSWORD for local seed accounts");
    for (const [slug, name, lat, lon] of [
      ["north", "North Survey", 37.7749, -122.4194],
      ["south", "South Survey", 34.0522, -118.2437],
    ]) {
      const org = (
        await q(
          "INSERT INTO organizations(name) VALUES($1) ON CONFLICT(name) DO UPDATE SET name=excluded.name RETURNING id",
          [name],
        )
      ).rows[0].id;
      const users = {};
      for (const role of ["admin", "member"]) {
        const salt = randomBytes(16).toString("hex");
        const hash =
          salt +
          ":" +
          scryptSync(process.env.DEMO_PASSWORD, salt, 64).toString("hex");
        users[role] = (
          await q(
            "INSERT INTO users(org,email,role,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO UPDATE SET email=excluded.email RETURNING id",
            [org, role + "@" + slug + ".test", role, hash],
          )
        ).rows[0].id;
      }
      const digest = createHash("sha256")
        .update(slug + "-demo-invite")
        .digest("hex");
      await q(
        "INSERT INTO invitations VALUES($1,$2,$3,now()+interval '7 days',NULL) ON CONFLICT DO NOTHING",
        [digest, users.member, users.admin],
      );
      if (
        !(
          await q(
            "SELECT 1 FROM devices WHERE owner=$1 AND name='Survey beacon (synthetic)'",
            [users.member],
          )
        ).rowCount
      ) {
        const dev = (
          await q(
            "INSERT INTO devices(owner,name) VALUES($1,'Survey beacon (synthetic)') RETURNING id",
            [users.member],
          )
        ).rows[0].id;
        const sess = (
          await q(
            "INSERT INTO sessions(id,device,state,started) VALUES(gen_random_uuid(),$1,'stopped',now()-interval '1 hour') RETURNING id",
            [dev],
          )
        ).rows[0].id;
        await q(
          "INSERT INTO points(session,id,position,measured,accuracy) VALUES($1,gen_random_uuid(),ST_MakePoint($2,$3)::geography,now()-interval '30 minutes',12)",
          [sess, lon, lat],
        );
      }
    }
  } else throw Error("Use migrate or seed");
  await q("COMMIT");
} finally {
  await db.end();
}
