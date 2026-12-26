// A small stand-in for the Supabase API over the disposable databases made by
// setup.mjs: sign-in, PostgREST-style reads and writes under the caller's own
// role and RLS, and Realtime row changes. Loopback only, synthetic data only,
// never part of the app. It covers what the portal calls, not all of Supabase.
//   node scripts/stage/api.mjs <folder with node_modules/pg> <database> <port> [pg port]
// POST /__ctl {latency, slow: [[text, ms]], fail: [text], reset} changes delays and faults;
// GET /__ctl returns the request log. Any password signs in user<N>@example.test.
import { generateKeyPairSync, randomUUID, sign as signWith, verify } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const [, , pgRoot, database, port, pgPort = "56451"] = process.argv;
const pg = createRequire(resolve(pgRoot, "package.json"))("pg");
const { WebSocketServer } = createRequire(import.meta.url)("next/dist/compiled/ws");
pg.types.setTypeParser(114, (v) => v); // json stays text
const conn = { host: "127.0.0.1", port: Number(pgPort), user: "hdtest", database };
const pool = new pg.Pool({ ...conn, max: 12, idleTimeoutMillis: 0 }); // about what a small Supabase project has
const lit = pg.escapeLiteral, name = (s) => pg.escapeIdentifier(s.trim());
const MAX_ROWS = 1000;
// ES256 like the live project, so the app checks sessions itself instead of asking here each time.
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" }), KID = "stage";
const ctl = { latency: 0, slow: [], fail: [] };
let log = [];

const fks = (await pool.query(`select conname, conrelid::regclass::text t, confrelid::regclass::text f,
  (select attname from pg_attribute where attrelid = conrelid and attnum = conkey[1]) col,
  (select attname from pg_attribute where attrelid = confrelid and attnum = confkey[1]) ref
  from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`)).rows;
const procs = new Map((await pool.query(`select proname, proretset, t.typtype, t.typname, coalesce(proargnames,'{}') args from pg_proc p join pg_type t on t.oid = prorettype where pronamespace = 'public'::regnamespace`)).rows.map((r) => [r.proname, r]));
const columns = new Map();
for (const r of (await pool.query(`select table_name t, json_agg(json_build_object('name', column_name, 'type', udt_name) order by ordinal_position)::text c from information_schema.columns where table_schema = 'public' group by 1`)).rows) columns.set(r.t, JSON.parse(r.c));
const keys = new Map((await pool.query(`select conrelid::regclass::text t, array(select attname::text from unnest(conkey) k join pg_attribute on attrelid = conrelid and attnum = k) k from pg_constraint where contype = 'p' and connamespace = 'public'::regnamespace`)).rows.map((r) => [r.t, r.k]));

/** Splits on commas that are not inside brackets or quotes. */
function split(s) {
  const out = []; let depth = 0, quoted = false, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (quoted) { if (s[i] === "\\") i++; else if (s[i] === '"') quoted = false; }
    else if (s[i] === '"') quoted = true;
    else if ("({".includes(s[i])) depth++;
    else if (")}".includes(s[i])) depth--;
    else if (s[i] === "," && !depth) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out.map((x) => x.trim()).filter(Boolean);
}
const unquote = (s) => (s[0] === '"' ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s);
const OPS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", ilike: "ilike", cs: "@>" };
function condition(alias, column, expr) {
  if (expr.startsWith("not.")) return `not coalesce(${condition(alias, column, expr.slice(4))}, false)`;
  const dot = expr.indexOf("."), op = expr.slice(0, dot), raw = expr.slice(dot + 1), left = `${alias}.${name(column)}`;
  if (op === "in") return split(raw.slice(1, -1)).length ? `${left} in (${split(raw.slice(1, -1)).map((v) => lit(unquote(v))).join(",")})` : "false";
  if (op === "is") return `${left} is ${raw === "null" ? "null" : raw === "true" ? "true" : "false"}`;
  if (!OPS[op]) throw Object.assign(new Error("operator " + op), { code: "PGRST100" });
  const value = op.endsWith("like") ? unquote(raw).replace(/\*/g, "%") : raw;
  return `${left} ${OPS[op]} ${lit(op.endsWith("like") ? value : unquote(value))}`;
}
/** One member of or=(...) or and=(...). */
function member(alias, s) {
  const group = s.match(/^(or|and)\((.*)\)$/s);
  if (group) return `(${split(group[2]).map((x) => member(alias, x)).join(` ${group[1]} `)})`;
  const dot = s.indexOf(".");
  return condition(alias, s.slice(0, dot), s.slice(dot + 1));
}

let n = 0;
/** SQL for `select=` on `source` (a table or a CTE standing in for `table`). */
function selection(table, source, select, params, extra = {}) {
  const a = `t${n++}`, fields = [], where = [], embeds = new Map();
  for (const item of split(select || "*")) {
    const m = item.match(/^(?:([\w]+):)?([\w]+)(?:!([\w]+))?(?:!([\w]+))?\((.*)\)$/s);
    if (!m) { const [out, col] = item.includes(":") ? item.split(":") : [item, item]; fields.push(col === "*" ? `to_jsonb(${a})` : `jsonb_build_object(${lit(out)}, ${a}.${name(col)})`); continue; }
    const [, as, target, h1, h2, inner] = m, hints = [h1, h2].filter(Boolean), hint = hints.find((h) => h !== "inner");
    const fit = (k) => !hint || k.col === hint || k.conname === hint;
    const one = fks.find((k) => k.t === table && k.f === target && fit(k)), many = one ? null : fks.find((k) => k.t === target && k.f === table && fit(k));
    if (!one && !many) throw Object.assign(new Error(`no relationship ${table} ${target}`), { code: "PGRST200" });
    const label = as ?? target, sub = [...params].filter(([k]) => k.startsWith(label + ".")).map(([k, v]) => [k.slice(label.length + 1), v]);
    const link = (b) => (one ? `${b}.${name(one.ref)} = ${a}.${name(one.col)}` : `${b}.${name(many.col)} = ${a}.${name(many.ref)}`);
    const q = selection(target, name(target), inner, sub, { link });
    fields.push(`jsonb_build_object(${lit(label)}, (${one ? `select x.j from (${q.sql}) x limit 1` : `select coalesce(jsonb_agg(x.j), '[]') from (${q.sql}) x`}))`);
    if (hints.includes("inner")) where.push(`exists (${q.sql})`);
    if (one) embeds.set(label, { target, link });
  }
  if (extra.link) where.push(extra.link(a));
  let order = "", page = "";
  for (const [k, v] of params) {
    if (["select", "on_conflict", "columns"].includes(k) || k.includes(".")) continue;
    if (k === "order") {
      order = " order by " + split(v).map((o) => {
        const [, rel, col1, col2, rest] = o.match(/^(?:(\w+)\((\w+)\)|(\w+))((?:\.\w+)*)$/);
        const e = rel && embeds.get(rel), by = e ? `(select o.${name(col1)} from ${name(e.target)} o where ${e.link("o")})` : `${a}.${name(col2)}`;
        return by + (rest.includes(".desc") ? " desc" : "") + (rest.includes("nullsfirst") ? " nulls first" : rest.includes("nullslast") ? " nulls last" : "");
      }).join(", ");
    } else if (k === "limit") page += ` limit ${Number(v)}`;
    else if (k === "offset") page += ` offset ${Number(v)}`;
    else if (k === "or" || k === "and") where.push(member(a, `${k}${v}`));
    else where.push(condition(a, k, v));
  }
  const from = `from ${source} ${a}${where.length ? " where " + where.join(" and ") : ""}`;
  return { sql: `select ${fields.join(" || ")} j ${from}${order}${page}`, count: `select count(*) c ${from}`, where, a, from };
}

const b64 = (x) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
const sign = (s) => signWith("sha256", Buffer.from(s), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
const signed = (s, sig) => verify("sha256", Buffer.from(s), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"));
function jwt(user) {
  const now = Math.floor(Date.now() / 1000), body = `${b64({ alg: "ES256", typ: "JWT", kid: KID })}.${b64({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", session_id: randomUUID(), amr: [{ method: "password", timestamp: now }], iat: now, exp: now + 36000 })}`;
  return `${body}.${sign(body)}`;
}
function identity(token) {
  if (token === "service") return { role: "service_role", sub: "" };
  const [h, p, s] = (token ?? "").split(".");
  if (!s || !signed(`${h}.${p}`, s)) return { role: "anon", sub: "" };
  return { role: "authenticated", ...JSON.parse(Buffer.from(p, "base64url")) };
}
async function as(who, sql) {
  const c = await pool.connect();
  try {
    const r = await c.query(`begin; set local role ${who.role}; select set_config('request.jwt.claim.sub', ${lit(who.sub ?? "")}, true); ${sql}; commit`);
    return r.at(-2);
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}

async function rest(req, url, body, who) {
  const path = url.pathname.slice("/rest/v1/".length), params = [...url.searchParams], prefer = req.headers.prefer ?? "", select = url.searchParams.get("select");
  const single = (req.headers.accept ?? "").includes("pgrst.object"), ok = req.method === "POST" ? 201 : 200;
  if (path.startsWith("rpc/")) {
    const fn = path.slice(4), p = procs.get(fn), args = body ? JSON.parse(body) : {};
    if (!p) return [404, { code: "PGRST202", message: `Could not find the function ${fn}` }];
    const call = `${name(fn)}(${Object.entries(args).map(([k, v]) => `${name(k)} => ${v === null ? "null" : lit(typeof v === "object" ? JSON.stringify(v) : String(v))}`).join(", ")})`;
    const composite = p.typtype === "c" || p.typname === "record";
    const r = await as(who, p.typname === "void" ? `select ${call}` : p.proretset ? `select coalesce(jsonb_agg(to_jsonb(x)), '[]')::text j from ${call} x` : composite ? `select to_jsonb(x)::text j from ${call} x` : `select to_jsonb(${call})::text j`);
    return p.typname === "void" ? [204] : [200, r.rows[0].j ?? "null", {}, true];
  }
  const table = path;
  if (!columns.has(table)) return [404, { code: "PGRST205", message: "no table " + table }];
  let sql, count;
  if (req.method === "GET" || req.method === "HEAD") {
    const q = selection(table, name(table), select, params);
    const limit = Math.min(Number(url.searchParams.get("limit") ?? MAX_ROWS), MAX_ROWS), offset = Number(url.searchParams.get("offset") ?? 0);
    count = prefer.includes("count=exact") ? `(select c from (${q.count}) c)` : "null";
    sql = `select ${req.method === "HEAD" ? "'[]'" : `(select coalesce(jsonb_agg(j), '[]')::text from (select j from (${q.sql}) p limit ${limit}) z)`} j, ${count}::int total`;
    const { j, total } = (await as(who, sql)).rows[0], length = req.method === "HEAD" ? 0 : JSON.parse(j).length;
    if (total !== null && offset > 0 && offset >= total) return [416, { code: "PGRST103", message: "Requested range not satisfiable" }];
    const range = { "content-range": `${length ? `${offset}-${offset + length - 1}` : "*"}/${total ?? "*"}` };
    if (single) return length === 1 ? [200, JSON.stringify(JSON.parse(j)[0]), range, true] : [406, { code: "PGRST116", message: "not one row", details: `The result contains ${length} rows` }];
    return [200, j, range, true];
  }
  let write;
  if (req.method === "DELETE" || req.method === "PATCH") {
    const q = selection(table, name(table), "*", params.filter(([k]) => !["select", "order", "limit"].includes(k)));
    const cond = q.where.length ? ` where ${q.where.join(" and ")}` : "";
    const patch = body ? JSON.parse(body) : {};
    write = req.method === "DELETE" ? `delete from ${name(table)} ${q.a}${cond}`
      : `update ${name(table)} ${q.a} set ${Object.keys(patch).map((k) => `${name(k)} = v.${name(k)}`).join(", ")} from (select * from jsonb_populate_record(null::${name(table)}, ${lit(body)}::jsonb)) v${cond}`;
    write += ` returning ${q.a}.*`;
  } else {
    const rows = [JSON.parse(body)].flat(), cols = [...new Set(rows.flatMap(Object.keys))], known = new Set(columns.get(table).map((c) => c.name));
    const missing = cols.find((c) => !known.has(c));
    if (missing) return [400, { code: "PGRST204", message: `Could not find the '${missing}' column` }];
    const target = url.searchParams.get("on_conflict") ?? keys.get(table).join(","), list = cols.map(name).join(", ");
    write = `insert into ${name(table)}(${list}) select ${list} from jsonb_populate_recordset(null::${name(table)}, ${lit(JSON.stringify(rows))}::jsonb)`;
    if (prefer.includes("resolution=")) write += ` on conflict (${target.split(",").map(name).join(", ")}) do ${prefer.includes("ignore") ? "nothing" : `update set ${cols.map((c) => `${name(c)} = excluded.${name(c)}`).join(", ")}`}`;
    if (prefer.includes("return=representation")) write += " returning *";
  }
  if (!prefer.includes("return=representation")) { await as(who, write.replace(/ returning [^ ]+$/, "")); return [req.method === "POST" ? 201 : 204]; }
  const out = selection(table, "w", select, params.filter(([k]) => k === "order"));
  const { j } = (await as(who, `with w as (${write}) select coalesce(jsonb_agg(j), '[]')::text j from (${out.sql}) z`)).rows[0], rows = JSON.parse(j);
  if (single) return rows.length === 1 ? [ok, rows[0]] : [406, { code: "PGRST116", message: "not one row", details: `The result contains ${rows.length} rows` }];
  return [ok, rows];
}

const userOf = async (where) => (await pool.query(`select id, email, raw_user_meta_data::text m, created_at from auth.users where ${where}`)).rows[0];
const publicUser = (u) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, email_confirmed_at: u.created_at, app_metadata: {}, user_metadata: JSON.parse(u.m), created_at: u.created_at, identities: [] });
async function handle(req, url, body) {
  const token = (req.headers.authorization ?? "").replace("Bearer ", ""), who = identity(token);
  if (url.pathname.startsWith("/rest/v1/")) return rest(req, url, body, who);
  if (url.pathname === "/auth/v1/token") {
    const b = JSON.parse(body), u = await userOf(b.refresh_token ? `id = ${lit(b.refresh_token)}` : `email = ${lit(String(b.email))}`);
    return u ? [200, { access_token: jwt(u), token_type: "bearer", expires_in: 36000, expires_at: Math.floor(Date.now() / 1000) + 36000, refresh_token: u.id, user: publicUser(u) }] : [400, { error_code: "invalid_credentials", msg: "Invalid login credentials" }];
  }
  if (url.pathname === "/auth/v1/.well-known/jwks.json") return [200, { keys: [{ ...publicKey.export({ format: "jwk" }), alg: "ES256", use: "sig", key_ops: ["verify"], kid: KID }] }];
  if (url.pathname === "/auth/v1/user") { const u = who.sub && await userOf(`id = ${lit(who.sub)}`); return u ? [200, publicUser(u)] : [401, { msg: "no user" }]; }
  if (url.pathname.startsWith("/storage/v1/object/sign/")) { const { paths = [] } = JSON.parse(body); return [200, paths.map((path) => ({ path, error: null, signedURL: `/object/sign/x/${path}?token=t` }))]; }
  if (url.pathname.startsWith("/storage/v1/")) return [404, { message: "not found" }];
  return [204];
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString(), cors = { "access-control-allow-origin": req.headers.origin ?? "*", "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range", "access-control-max-age": "7200" };
  if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
  if (url.pathname === "/__ctl") {
    if (req.method === "POST") { const b = JSON.parse(body); Object.assign(ctl, b); if (b.reset) log = []; if (b.drop) for (const s of sockets.keys()) s.terminate(); }
    return res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify(log));
  }
  const line = `${req.method} ${decodeURIComponent(req.url)}`, start = performance.now();
  const wait = ctl.latency + (ctl.slow.find(([t]) => line.includes(t))?.[1] ?? 0);
  if (wait) await new Promise((r) => setTimeout(r, wait));
  let out;
  try { out = ctl.fail.some((t) => line.includes(t)) ? [500, { code: "XX000", message: "injected failure" }] : await handle(req, url, body); }
  catch (e) { out = [e.code === "42501" ? 403 : e.code === "23505" ? 409 : 400, { code: e.code, message: e.message, details: null, hint: null }]; if (process.env.STAGE_DEBUG) console.error(line, e.message); }
  const [status, data, headers = {}, raw] = out;
  log.push({ line: line.slice(0, 400), from: req.headers.origin ? "browser" : "server", status, ms: Math.round(performance.now() - start), at: Date.now() });
  if (log.length > 60000) log = log.slice(-30000);
  res.writeHead(status, { ...cors, ...headers, "content-type": "application/json" });
  res.end(data === undefined || req.method === "HEAD" ? undefined : raw ? data : JSON.stringify(data));
});

// Realtime: the Phoenix framing the client speaks, for postgres_changes only.
const sockets = new Map();
new WebSocketServer({ server }).on("connection", (ws) => {
  const state = { who: { role: "anon", sub: "" }, topics: new Map() };
  sockets.set(ws, state);
  ws.on("close", () => sockets.delete(ws));
  ws.on("message", (m) => {
    const raw = JSON.parse(m), array = Array.isArray(raw), [join_ref, ref, topic, event, payload] = array ? raw : [raw.join_ref, raw.ref, raw.topic, raw.event, raw.payload];
    const say = (t, e, p, r = null) => ws.send(JSON.stringify(array ? [join_ref, r, t, e, p] : { join_ref, ref: r, topic: t, event: e, payload: p }));
    if (payload?.access_token) state.who = identity(payload.access_token);
    if (event === "phx_leave") state.topics.delete(topic);
    let response = {};
    if (event === "phx_join") {
      const changes = (payload.config?.postgres_changes ?? []).map((c) => ({ ...c, id: ++n }));
      state.topics.set(topic, { changes, say });
      response = { postgres_changes: changes };
    }
    if (event !== "access_token") say(topic, "phx_reply", { status: "ok", response }, ref);
    if (event === "phx_join") say(topic, "system", { status: "ok", message: "Subscribed to PostgreSQL", extension: "postgres_changes", channel: topic });
  });
});
const listener = new pg.Client(conn);
await listener.connect();
await listener.query("listen stage");
listener.on("notification", async ({ payload }) => {
  const { table, type, row: old, key } = JSON.parse(payload), cols = columns.get(table);
  const row = old ?? JSON.parse((await pool.query(`select to_jsonb(t)::text j from ${name(table)} t where ctid = ${lit(key)}`)).rows[0]?.j ?? "null");
  if (!row) return; // changed again since; that change has its own event
  const seen = new Map();
  for (const { who, topics } of sockets.values()) for (const [topic, { changes, say }] of topics) {
    const ids = changes.filter((c) => {
      if (c.table !== table || !["*", type].includes(c.event)) return false;
      const [, col, op, v] = c.filter?.match(/^(\w+)=(eq|in)\.(.*)$/) ?? [];
      return !col || (op === "eq" ? String(row[col]) === v : v.slice(1, -1).split(",").includes(String(row[col])));
    }).map((c) => c.id);
    if (!ids.length) continue;
    if (type !== "DELETE" && !seen.has(who.sub)) seen.set(who.sub, as(who, `select 1 from ${name(table)} where ${keys.get(table).map((k) => `${name(k)} = ${lit(String(row[k]))}`).join(" and ")}`).then((r) => r.rowCount > 0, () => false));
    if (type === "DELETE" || await seen.get(who.sub)) say(topic, "postgres_changes", { ids, data: { schema: "public", table, type, commit_timestamp: new Date().toISOString(), columns: cols, record: type === "DELETE" ? {} : row, old_record: type === "DELETE" ? Object.fromEntries(keys.get(table).map((k) => [k, row[k]])) : {}, errors: null } });
  }
});
server.listen(Number(port), "127.0.0.1", () => console.log(`stage api: ${database} on http://127.0.0.1:${port}`));
