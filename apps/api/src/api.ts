import "reflect-metadata";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpException,
  Module,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { configureSchema } from "../../../scripts/search-path.mjs";
import pg, { type PoolClient } from "pg";
import { z } from "zod";
import { batch, enrollment, login, version } from "@field/shared";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  onConnect: configureSchema,
});
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException("Invalid request fields");
  return result.data;
}
async function transaction<T>(fn: (c: PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
async function identity(header: string, scope?: "device" | "admin" | "member") {
  const token = header?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) throw new UnauthorizedException();
  const {
    rows: [u],
  } = await pool.query(
    "SELECT u.id,u.org,u.role,c.device FROM credentials c JOIN users u ON u.id=c.owner WHERE c.digest=$1 AND expires>now()",
    [digest(token)],
  );
  if (!u) throw new UnauthorizedException();
  if (scope === "device" && (!u.device || u.role !== "member"))
    throw new ForbiddenException();
  if (scope && scope !== "device" && u.role !== scope)
    throw new ForbiddenException();
  return u;
}
async function issue(c: PoolClient, owner: string, device: string | null) {
  const token = randomBytes(32).toString("hex");
  await c.query(
    "INSERT INTO credentials VALUES($1,$2,$3,now()+interval '30 days')",
    [digest(token), owner, device],
  );
  return token;
}
const devicesSQL = `SELECT d.id,d.name,b.battery_percent,b.measured AS battery_measured,coalesce(last.state,'stopped') AS state,
  ST_Y(p.position::geometry) latitude,ST_X(p.position::geometry) longitude,p.accuracy,p.measured,p.received,coalesce(last.id=p.session,false) AS current_session
  FROM devices d JOIN users u ON u.id=d.owner
  LEFT JOIN LATERAL (SELECT id,state FROM sessions WHERE device=d.id ORDER BY started DESC LIMIT 1) last ON true
  LEFT JOIN LATERAL (SELECT p.battery_percent,p.measured FROM points p JOIN sessions s ON s.id=p.session WHERE s.device=d.id AND p.battery_percent IS NOT NULL ORDER BY p.measured DESC,p.received DESC,p.id DESC LIMIT 1) b ON true
  LEFT JOIN LATERAL (SELECT p.* FROM points p JOIN sessions s ON p.session=s.id WHERE s.device=d.id ORDER BY measured DESC,received DESC,p.id DESC LIMIT 1) p ON true WHERE u.org=$1`;
@Controller()
class Api {
  @Post("login") async login(@Body() body: unknown) {
    const b = parse(login, body);
    const {
      rows: [u],
    } = await pool.query("SELECT * FROM users WHERE email=$1", [b.email]);
    const [salt, hash] = (u?.password_hash ?? "dummy:" + "00".repeat(64)).split(
      ":",
    );
    const actual = (await promisify(scrypt)(b.password, salt, 64)) as Buffer;
    if (!timingSafeEqual(actual, Buffer.from(hash, "hex")) || !u)
      throw new UnauthorizedException("Invalid credentials");
    return {
      token: await transaction((c) => issue(c, u.id, null)),
      role: u.role,
    };
  }
  @Post("invitations") async invite(
    @Headers("authorization") h: string,
    @Body() body: unknown,
  ) {
    const u = await identity(h, "admin");
    const { email } = parse(login.pick({ email: true }), body);
    const code = randomBytes(24).toString("base64url");
    const r = await pool.query(
      "INSERT INTO invitations(digest,recipient,issuer,expires) SELECT $1,id,$2,now()+interval '7 days' FROM users WHERE org=$3 AND role='member' AND email=$4",
      [digest(code), u.id, u.org, email],
    );
    if (!r.rowCount) throw new NotFoundException("Member unavailable");
    return { code };
  }
  @Post("enroll") async enroll(
    @Headers("authorization") h: string,
    @Body() body: unknown,
  ) {
    const u = await identity(h, "member"),
      b = parse(enrollment, body);
    return transaction(async (c) => {
      const r = await c.query(
        "UPDATE invitations SET redeemed=now() WHERE digest=$1 AND recipient=$2 AND redeemed IS NULL AND expires>now()",
        [digest(b.code), u.id],
      );
      if (!r.rowCount) throw new ConflictException("Invitation unavailable");
      const {
        rows: [d],
      } = await c.query(
        "INSERT INTO devices(owner,name) VALUES($1,$2) RETURNING id",
        [u.id, b.name],
      );
      return { token: await issue(c, u.id, d.id), device: d.id };
    });
  }
  @Get("device") async device(@Headers("authorization") h: string) {
    const u = await identity(h, "device");
    return (
      await pool.query(
        "SELECT EXISTS(SELECT FROM consents WHERE device=$1 AND version=$2) accepted",
        [u.device, version],
      )
    ).rows[0];
  }
  @Post("consent") async consent(
    @Headers("authorization") h: string,
    @Body() body: unknown,
  ) {
    const u = await identity(h, "device");
    parse(z.object({ version: z.literal(version) }).strict(), body);
    await transaction(async (c) => {
      const r = await c.query(
        "INSERT INTO consents(device,version) VALUES($1,$2) ON CONFLICT DO NOTHING",
        [u.device, version],
      );
      if (r.rowCount)
        await c.query(
          "INSERT INTO events(device,action) VALUES($1,'consent')",
          [u.device],
        );
    });
    return { version };
  }
  @Post("sessions") async start(
    @Headers("authorization") h: string,
    @Body() body: unknown,
  ) {
    const u = await identity(h, "device"),
      { id } = parse(z.object({ id: z.string().uuid() }).strict(), body);
    return transaction(async (c) => {
      await c.query("SELECT FROM devices WHERE id=$1 FOR UPDATE", [u.device]);
      if (
        !(
          await c.query("SELECT FROM consents WHERE device=$1 AND version=$2", [
            u.device,
            version,
          ])
        ).rowCount
      )
        throw new ForbiddenException("Accept disclosure first");
      const r = await c.query(
        "INSERT INTO sessions(id,device) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id",
        [id, u.device],
      );
      if (
        !r.rowCount &&
        !(
          await c.query(
            "SELECT FROM sessions WHERE id=$1 AND device=$2 AND state='active'",
            [id, u.device],
          )
        ).rowCount
      )
        throw new ConflictException("Session unavailable");
      if (r.rowCount)
        await c.query(
          "INSERT INTO events(device,session,action) VALUES($1,$2,'start')",
          [u.device, id],
        );
      const session = await c.query(
        "SELECT started FROM sessions WHERE id=$1",
        [id],
      );
      return { id, started: session.rows[0].started };
    });
  }
  @Post("sessions/:id/close") async close(
    @Headers("authorization") h: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const u = await identity(h, "device");
    parse(z.string().uuid(), id);
    const { state } = parse(
      z.object({ state: z.enum(["paused", "stopped"]) }).strict(),
      body,
    );
    return transaction(async (c) => {
      // Serialize even if a delayed Start has not reached the API yet.
      await c.query("SELECT FROM devices WHERE id=$1 FOR UPDATE", [u.device]);
      const inserted = await c.query(
        "INSERT INTO sessions(id,device,state) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [id, u.device, state],
      );
      const {
        rows: [s],
      } = await c.query(
        "SELECT state FROM sessions WHERE id=$1 AND device=$2 FOR UPDATE",
        [id, u.device],
      );
      if (!s) throw new NotFoundException();
      if (
        inserted.rowCount ||
        s.state === "active" ||
        (s.state === "paused" && state === "stopped")
      ) {
        await c.query(
          "UPDATE sessions SET state=$2,changed=clock_timestamp() WHERE id=$1",
          [id, state],
        );
        await c.query(
          "INSERT INTO events(device,session,action) VALUES($1,$2,$3)",
          [u.device, id, state],
        );
      }
      return { closed: true };
    });
  }
  @Post("sessions/:id/points") async points(
    @Headers("authorization") h: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const u = await identity(h, "device");
    parse(z.string().uuid(), id);
    const { points } = parse(batch, body);
    return transaction(async (c) => {
      const {
        rows: [s],
      } = await c.query(
        "SELECT state,started FROM sessions WHERE id=$1 AND device=$2 FOR UPDATE",
        [id, u.device],
      );
      if (!s) throw new NotFoundException();
      if (s.state !== "active") throw new ConflictException("Session closed");
      if (points.some(p => p.batteryPercent !== undefined)) {
        const consent = await c.query("SELECT FROM consents WHERE device=$1 AND version=$2", [u.device, version]);
        if (!consent.rowCount) throw new ForbiddenException("Accept the updated battery disclosure");
      }
      let inserted = 0;
      for (const p of points) {
        const t = Date.parse(p.measured);
        if (t < s.started.getTime() || t > Date.now() + 30000)
          throw new BadRequestException(
            "Measurement outside session or device clock ahead",
          );
        const r = await c.query(
          "INSERT INTO points(session,id,position,measured,accuracy,battery_percent) VALUES($1,$2,ST_MakePoint($3,$4)::geography,$5,$6,$7) ON CONFLICT DO NOTHING",
          [id, p.id, p.longitude, p.latitude, p.measured, p.accuracy, p.batteryPercent ?? null],
        );
        inserted += r.rowCount ?? 0;
      }
      return { inserted };
    });
  }
  @Get("devices") async list(@Headers("authorization") h: string) {
    const u = await identity(h, "admin");
    return transaction(async c => {
      const { rows } = await c.query(devicesSQL + " ORDER BY d.name,d.id", [u.org]);
      await c.query("INSERT INTO location_access(actor,organization,action,device_ids) VALUES($1,$2,'map',$3)", [u.id,u.org,rows.filter(d => d.measured).map(d => d.id)]);
      return rows;
    });
  }
  @Get("devices/:id") async detail(
    @Headers("authorization") h: string,
    @Param("id") id: string,
  ) {
    const u = await identity(h, "admin");
    parse(z.string().uuid(), id);
    const {
      rows: [d],
    } = await pool.query(devicesSQL + " AND d.id=$2", [u.org, id]);
    if (!d) throw new NotFoundException();
    await pool.query("INSERT INTO location_access(actor,organization,action,device_ids) VALUES($1,$2,'detail',$3)", [u.id,u.org,[id]]);
    return d;
  }
}
@Module({ controllers: [Api] })
class AppModule {}
export async function createApp() {
  const app = await NestFactory.create(AppModule, { logger: false });
  app.enableCors({
    origin: process.env.ADMIN_ORIGIN ?? "http://localhost:5173",
  });
  app.useGlobalFilters({
    catch(error: unknown, host) {
      const res = host.switchToHttp().getResponse();
      res
        .status(error instanceof HttpException ? error.getStatus() : 500)
        .json({
          message:
            error instanceof HttpException
              ? error.message
              : "Internal server error",
        });
    },
  });
  return app;
}
