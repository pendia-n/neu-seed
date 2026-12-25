import {offer,lifetime} from './handoff.js';
interface AppEnv {
  ACCOUNTS: {
    issue(marker:string,target:string):Promise<string|null>;
    redeem(code:string,target:string):Promise<{id:number,username:string}|null>;
    provisionNeu(name:string,pwd:string):Promise<number|null>;
    available(name:string):Promise<boolean>;
    register(name:string,password:string,recovery:{hash:string|null,salt:string|null}):Promise<{id?:number,error?:string}>;
    authenticate(name:string,password:string,marker:string):Promise<boolean>;
    recoverNeu(id:string,password:string,proof:string):Promise<boolean>;
  };
  DB: D1Database;
  IMAGES: R2Bucket;
  JWT_SECRET: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}
const encoder = new TextEncoder();
const b64 = (v: Uint8Array) =>
  btoa(String.fromCharCode(...v))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
const encode = (v: unknown) => b64(encoder.encode(JSON.stringify(v)));
async function signature(value: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return b64(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", key, encoder.encode(value)),
    ),
  );
}
async function token(id: string, secret: string, version = 0) {
  const body = encode({
    sub: id,
    version,
    exp: Math.floor(Date.now() / 1000) + lifetime(),
  });
  const value = encode({ alg: "HS256", typ: "JWT" }) + "." + body;
  return value + "." + (await signature(value, secret));
}
async function identity(request: Request, secret: string) {
  const jwt = request.headers
    .get("Cookie")
    ?.match(/(?:^|; )session=([^;]+)/)?.[1];
  if (!jwt) return null;
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  const value = parts[0] + "." + parts[1];
  const expected = await signature(value, secret);
  if (expected.length !== parts[2].length) return null;
  let difference = 0;
  for (let i = 0; i < expected.length; i++)
    difference |= expected.charCodeAt(i) ^ parts[2].charCodeAt(i);
  if (difference) return null;
  try {
    const body = JSON.parse(
      atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")),
    );
    return body.exp > Date.now() / 1000 ? body : null;
  } catch {
    return null;
  }
}
async function hashPassword(password: string, salt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return b64(
    new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: "PBKDF2",
          hash: "SHA-256",
          salt: encoder.encode(salt),
          iterations: 100000,
        },
        key,
        256,
      ),
    ),
  );
}
const reply = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(data, { status, headers });
async function serveSoundtrack(request: Request, bucket: R2Bucket) {
  const key = "soundtrack/neu_of_jothable.mp3";
  const file = await bucket.head(key);
  if (!file) return new Response(null, { status: 404 });

  const headers = new Headers({
    "Content-Type": "audio/mpeg",
    "Accept-Ranges": "bytes",
    "Content-Length": String(file.size),
    "Cache-Control": "public, max-age=86400",
    ETag: file.httpEtag,
  });
  if (request.method === "HEAD") return new Response(null, { headers });

  const rangeHeader = request.headers.get("Range");
  if (!rangeHeader) {
    const audio = await bucket.get(key);
    return audio ? new Response(audio.body, { headers }) : new Response(null, { status: 404 });
  }

  const range = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
  const start = range?.[1] ? Number(range[1]) : Math.max(0, file.size - Number(range?.[2]));
  const end = range?.[1] && range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
  if (!range || (!range[1] && !range[2]) || !Number.isSafeInteger(start) || start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
  }
  const length = end - start + 1;
  const audio = await bucket.get(key, { range: { offset: start, length } });
  if (!audio) return new Response(null, { status: 404 });
  headers.set("Content-Length", String(length));
  headers.set("Content-Range", `bytes ${start}-${end}/${file.size}`);
  return new Response(audio.body, { status: 206, headers });
}

export default {
  async fetch(request: Request, env: AppEnv) {
    const url = new URL(request.url);
    const path = url.pathname;
    if(path==="/api/shared" && ["GET","POST"].includes(request.method)){
      const body=await env.DB.prepare("SELECT body FROM garden_shares WHERE id=? AND expires>?").bind(url.searchParams.get("id")||"",Date.now()).first<string>("body");
      if(!body)return reply({error:"Link unavailable"},404);
      const {lock,...garden}=JSON.parse(body);
      if(lock){
        const pass=request.method==="POST"?await request.text():"";
        if(!pass||pass.length>128||await hashPassword(pass,url.searchParams.get("id")!)!==lock)return reply({error:"Passphrase required"},401);
      }
      return reply(garden,200,{"Cache-Control":"private, no-store"});
    }
    if(path==="/api/count"&&request.method==="POST"){
      const event=url.searchParams.get("event");
      if(!event||!["first","ten","eleven","checkout","registered","return"].includes(event))return reply({},400);
      await env.DB.prepare("INSERT INTO garden_counts VALUES(date('now'),?,1) ON CONFLICT(day,event) DO UPDATE SET n=n+1").bind(event).run();
      return reply({ok:true});
    }
    if(path==="/api/auth/offer")return offer(request,async()=>{
      const session=await identity(request,env.JWT_SECRET);
      if(!session)return null;
      return env.DB.prepare("SELECT CASE WHEN username LIKE '@shared:%' THEN substr(username,9) ELSE username END AS username,password_salt AS marker FROM users WHERE id=? AND session_version=?").bind(session.sub,session.version).first<{username:string,marker:string}>();
    },(marker,target)=>env.ACCOUNTS.issue(marker,target));
    if (!path.startsWith("/api/"))
      return new Response("Not found", { status: 404 });
    if (path === "/api/soundtrack" && (request.method === "GET" || request.method === "HEAD"))
      return serveSoundtrack(request, env.IMAGES);
    if (path === "/api/community-stats" && request.method === "GET") {
      if (!env.DB) return reply({ error: "Community stats unavailable" }, 503);
      try {
        const counts = await env.DB.prepare(
          "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM boards) AS boards, (SELECT COUNT(*) FROM seeds) AS seeds",
        ).first<{ users: number; boards: number; seeds: number }>();
        return reply(counts, 200, { "Cache-Control": "public, max-age=60" });
      } catch {
        return reply({ error: "Community stats unavailable" }, 503);
      }
    }
    if (!env.DB || !env.JWT_SECRET)
      return reply({ error: "Account service unavailable" }, 503);
    if (path === "/api/stripe/webhook" && request.method === "POST") {
      if (!env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_SECRET_KEY)
        return reply({ error: "Billing unavailable" }, 503);
      const payload = await request.text();
      const header = request.headers.get("Stripe-Signature") || "";
      const fields = header.split(",");
      const timestamp = fields.find((v) => v.startsWith("t="))?.slice(2);
      const signatures = fields
        .filter((v) => v.startsWith("v1="))
        .map((v) => v.slice(3));
      if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300)
        return reply({ error: "Invalid signature" }, 400);
      const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(env.STRIPE_WEBHOOK_SECRET),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const digest = Array.from(
        new Uint8Array(
          await crypto.subtle.sign(
            "HMAC",
            key,
            encoder.encode(timestamp + "." + payload),
          ),
        ),
      )
        .map((n) => n.toString(16).padStart(2, "0"))
        .join("");
      if (
        !signatures.some((candidate) => {
          if (candidate.length !== digest.length) return false;
          let diff = 0;
          for (let i = 0; i < digest.length; i++)
            diff |= candidate.charCodeAt(i) ^ digest.charCodeAt(i);
          return diff === 0;
        })
      )
        return reply({ error: "Invalid signature" }, 400);
      const event = JSON.parse(payload) as {
        type: string;
        data: { object: { id: string; subscription?: string } };
      };
      let subscriptionId: string | undefined;
      if (event.type.startsWith("customer.subscription."))
        subscriptionId = event.data.object.id;
      if (event.type === "checkout.session.completed")
        subscriptionId = event.data.object.subscription;
      if (subscriptionId) {
        const response = await fetch(
          "https://api.stripe.com/v1/subscriptions/" +
            encodeURIComponent(subscriptionId),
          { headers: { Authorization: "Bearer " + env.STRIPE_SECRET_KEY } },
        );
        if (!response.ok) return reply({ error: "Stripe unavailable" }, 502);
        const subscription = (await response.json()) as {
          id: string;
          customer: string;
          status: string;
          metadata: { user_id?: string };
          current_period_end?: number;
          items?: { data?: Array<{ current_period_end?: number }> };
        };
        const periodEnd =
          subscription.current_period_end ??
          subscription.items?.data?.[0]?.current_period_end;
        const owner = subscription.metadata?.user_id;
        if (owner)
          await env.DB.prepare(
            "INSERT INTO subscriptions (user_id,stripe_customer_id,stripe_subscription_id,status,period_end) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET stripe_customer_id=excluded.stripe_customer_id,stripe_subscription_id=excluded.stripe_subscription_id,status=excluded.status,period_end=excluded.period_end",
          )
            .bind(
              owner,
              subscription.customer,
              subscription.id,
              subscription.status,
              periodEnd || null,
            )
            .run();
      }
      return reply({ received: true });
    }
    if (
      request.method !== "GET" &&
      request.headers.get("Origin") !== url.origin
    )
      return reply({ error: "Invalid origin" }, 403);
    try {
      if (
        (path === "/api/auth/login" ||
          path === "/api/auth/reset" ||
          path === "/api/auth/register" || path === "/api/auth/available") &&
        request.method === "POST"
      ) {
        const ip = request.headers.get("CF-Connecting-IP") || "local";
        const now = Date.now();
        const attempt = await env.DB.prepare(
          "INSERT INTO auth_attempts (key,attempts,window_start) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN window_start<? THEN 1 ELSE attempts+1 END,window_start=CASE WHEN window_start<? THEN excluded.window_start ELSE window_start END RETURNING attempts",
        )
          .bind(path.endsWith("/available") ? "lookup:"+ip : ip, now, now - 900000, now - 900000)
          .first<{ attempts: number }>();
        if ((attempt?.attempts || 0) > 25)
          return reply(
            { error: "Too many attempts. Please try again later." },
            429,
          );
      }
      if(path==="/api/auth/continue" && request.method==="POST"){
        const {code}=await request.json() as {code:string};
        const linked=await env.ACCOUNTS.redeem(code,url.origin);
        if(!linked)return reply({error:"Expired sign-in."},401);
        const row=await env.DB.prepare("SELECT id,username,session_version FROM users WHERE username IN (?,?) AND password_salt=?").bind(linked.username,"@shared:"+linked.username,"j:"+linked.id).first<{id:string,username:string,session_version:number}>();
        if(!row)return reply({error:"Account not linked."},403);
        return reply({username:linked.username},200,{"Set-Cookie":`session=${await token(row.id,env.JWT_SECRET,row.session_version)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${lifetime()}`});
      }
      if(path==="/api/auth/available" && request.method==="POST"){
        const {username}=await request.json() as {username:string};
        return reply({available:await env.ACCOUNTS.available(username.trim())});
      }
      if (path === "/api/auth/register" && request.method === "POST") {
        const body = (await request.json()) as {
          username: string;
          password: string;
          recovery?: string;
        };
        const username = body.username?.trim();
        if (
          !/^[a-zA-Z0-9_]{3,24}$/.test(username || "") ||
          !body.password ||
          Array.from(body.password).length < 6 || !/[0-9]/.test(body.password) ||
          encoder.encode(body.password).length > 72
        )
          return reply(
            {
              error:
                "Use a 3–24 character username and a password of at least 6 characters including a digit (max 72 bytes).",
            },
            400,
          );
        if (body.recovery && body.recovery.length < 12)
          return reply(
            { error: "Recovery code must have at least 12 characters." },
            400,
          );
        const rs=body.recovery?crypto.randomUUID():null;
        const hash=rs?await hashPassword(body.recovery!,rs):null;
        const account=await env.ACCOUNTS.register(username!,body.password,{hash,salt:rs});
        if(!account.id)return reply({error:account.error},409);
        const row=await env.DB.prepare("SELECT id FROM users WHERE password_salt=? AND username=?").bind("j:"+account.id,username).first<{id:string}>();
        if(!row)return reply({error:"Please retry sign-in."},503);
        const id=row.id;
        return reply({ username }, 200, {
          "Set-Cookie": `session=${await token(id, env.JWT_SECRET)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${lifetime()}`,
        });
      }
      if (path === "/api/auth/login" && request.method === "POST") {
        const body = (await request.json()) as {
          username: string;
          password: string;
        };
        const name=typeof body.username==="string"?body.username.trim():"";
        const invalid=()=>reply({error:"Incorrect username or password."},401);
        if(!name || name.startsWith("@") || typeof body.password!=="string" || !body.password)return invalid();
        type Profile={id:string;username:string;password_hash:string;password_salt:string;session_version:number};
        const find=(key:string)=>env.DB.prepare("SELECT id,username,password_hash,password_salt,session_version FROM users WHERE username=? COLLATE NOCASE").bind(key).first<Profile>();
        const local=await find(name);
        let user=local;
        if(local?.password_salt.startsWith("j:")){
          if(!await env.ACCOUNTS.authenticate(name,body.password,local.password_salt))return invalid();
        }else if(!local || await hashPassword(body.password,local.password_salt)!==local.password_hash){
          // A legacy profile is never reused as proof of ownership of a shared account.
          const uid=await env.ACCOUNTS.provisionNeu(name,body.password);
          if(!uid)return invalid();
          user=await find(local?"@shared:"+name:name);
          if(user?.password_salt!=="j:"+uid)return invalid();
        }
        if(!user)return invalid();
        return reply({ username: user.username.replace(/^@shared:/,"") }, 200, {
          "Set-Cookie": `session=${await token(user.id, env.JWT_SECRET, user.session_version)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${lifetime()}`,
        });
      }
      if (path === "/api/auth/reset" && request.method === "POST") {
        const body = (await request.json()) as {
          username: string;
          recovery: string;
          password: string;
        };
        const user = await env.DB.prepare(
          "SELECT * FROM users WHERE username = ? COLLATE NOCASE",
        )
          .bind(body.username?.trim())
          .first<{
            id: string;
            password_salt:string;
            recovery_hash: string;
            recovery_salt: string;
          }>();
        if (
          !user?.recovery_hash ||
          (await hashPassword(body.recovery || "", user.recovery_salt)) !==
            user.recovery_hash
        )
          return reply({ error: "Invalid username or recovery code." }, 400);
        if (
          !body.password ||
          Array.from(body.password).length < 6 || !/[0-9]/.test(body.password) ||
          encoder.encode(body.password).length > 72
        )
          return reply(
            { error: "Password must be at least 6 characters including a digit (max 72 bytes)." },
            400,
          );
        if(user.password_salt.startsWith("j:")){
          const ok=await env.ACCOUNTS.recoverNeu(user.id,body.password,user.recovery_hash);
          return ok?reply({ok:true}):reply({error:"Unable to reset."},400);
        }
        const salt = crypto.randomUUID();
        await env.DB.prepare(
          "UPDATE users SET password_hash=?,password_salt=?,session_version=session_version+1 WHERE id=?",
        )
          .bind(await hashPassword(body.password, salt), salt, user.id)
          .run();
        return reply({ ok: true });
      }
      if (path === "/api/auth/logout" && request.method === "POST")
        return reply({ ok: true }, 200, {
          "Set-Cookie":
            "session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
        });
      const session = await identity(request, env.JWT_SECRET);
      if (!session) return reply({ error: "Sign in required." }, 401);
      const current = await env.DB.prepare(
        "SELECT session_version FROM users WHERE id=?",
      )
        .bind(session.sub)
        .first<{ session_version: number }>();
      if (!current || current.session_version !== session.version)
        return reply({ error: "Session expired." }, 401);
      const userId = session.sub as string;
      const subscription = await env.DB.prepare(
        "SELECT status,period_end FROM subscriptions WHERE user_id=?",
      )
        .bind(userId)
        .first<{ status: string; period_end: number | null }>();
      const paidThrough = Boolean(
        subscription?.period_end && subscription.period_end * 1000 > Date.now(),
      );
      const paid = Boolean(
        subscription &&
          ((["active", "trialing"].includes(subscription.status) &&
            (!subscription.period_end || paidThrough)) ||
            (subscription.status === "canceled" && paidThrough)),
      );
      if (path === "/api/me") {
        const user = await env.DB.prepare(
          "SELECT CASE WHEN username LIKE '@shared:%' THEN substr(username,9) ELSE username END AS username FROM users WHERE id=?",
        )
          .bind(userId)
          .first();
        return user
          ? reply({ ...user, paid })
          : reply({ error: "Not found" }, 401);
      }
      if (path === "/api/checkout" && request.method === "POST") {
        if (!env.STRIPE_SECRET_KEY)
          return reply({ error: "Subscriptions are not configured yet." }, 503);
        if (paid) return reply({ error: "Subscription already active." }, 409);
        const body = (await request.json()) as { term: string };
        if (body.term !== "month" && body.term !== "year" && body.term !== "two-year")
          return reply({ error: "Invalid subscription" }, 400);
        const params = new URLSearchParams({
          mode: "subscription",
          success_url: url.origin + "/?checkout=success",
          cancel_url: url.origin + "/?checkout=cancelled",
          client_reference_id: userId,
          "metadata[name]": "myneu",
          "metadata[user_id]": userId,
          "subscription_data[metadata][name]": "myneu",
          "subscription_data[metadata][user_id]": userId,
          "line_items[0][quantity]": "1",
          "line_items[0][price_data][currency]": "usd",
          "line_items[0][price_data][unit_amount]":
            body.term === "month" ? "900" : body.term === "year" ? "8800" : "10000",
          "line_items[0][price_data][recurring][interval]": body.term === "month" ? "month" : "year",
          "line_items[0][price_data][recurring][interval_count]":
            body.term === "two-year" ? "2" : "1",
          "line_items[0][price_data][product_data][name]": "myneu subscription",
        });
        const result = await fetch(
          "https://api.stripe.com/v1/checkout/sessions",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: params,
          },
        );
        const data = (await result.json()) as { url?: string };
        return result.ok
          ? reply({ url: data.url })
          : reply({ error: "Could not start checkout." }, 502);
      }
      if (path === "/api/billing-portal" && request.method === "POST") {
        if (!env.STRIPE_SECRET_KEY)
          return reply({ error: "Billing is not configured yet." }, 503);
        const account = await env.DB.prepare(
          "SELECT stripe_customer_id FROM subscriptions WHERE user_id=?",
        )
          .bind(userId)
          .first<{ stripe_customer_id: string }>();
        if (!account?.stripe_customer_id)
          return reply({ error: "No billing account found." }, 404);
        const params = new URLSearchParams({
          customer: account.stripe_customer_id,
          return_url: url.origin + "/",
        });
        const response = await fetch(
          "https://api.stripe.com/v1/billing_portal/sessions",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: params,
          },
        );
        const data = (await response.json()) as { url?: string };
        return response.ok
          ? reply({ url: data.url })
          : reply({ error: "Could not open billing." }, 502);
      }
      if (path === "/api/images" && request.method === "POST") {
        if (!paid)
          return reply({ error: "Image seeds require a subscription." }, 403);
        const type = request.headers.get("Content-Type") || "";
        if (!["image/jpeg", "image/png", "image/webp"].includes(type))
          return reply({ error: "Choose a JPEG, PNG or WebP image." }, 400);
        const bytes = await request.arrayBuffer();
        if (bytes.byteLength > 5 * 1024 * 1024)
          return reply({ error: "Image must be 5 MB or less." }, 400);
        const key = userId + "/" + crypto.randomUUID();
        await env.IMAGES.put(key, bytes, {
          httpMetadata: { contentType: type },
        });
        return reply({ key });
      }
      if (path.startsWith("/api/images/") && request.method === "GET") {
        const key = decodeURIComponent(path.slice("/api/images/".length));
        if (!key.startsWith(userId + "/"))
          return reply({ error: "Not found" }, 404);
        const image = await env.IMAGES.get(key);
        if (!image) return reply({ error: "Not found" }, 404);
        return new Response(image.body, {
          headers: {
            "Content-Type":
              image.httpMetadata?.contentType || "application/octet-stream",
            "Cache-Control": "private, max-age=300",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      if (path === "/api/boards" && request.method === "GET") {
        const rows = await env.DB.prepare(
          "SELECT b.id,b.name,b.revision,(SELECT COUNT(*) FROM seeds WHERE board_id=b.id) AS seed_count FROM boards b WHERE b.owner_id=? ORDER BY b.updated_at DESC",
        )
          .bind(userId)
          .all();
        return reply(rows.results);
      }
      if (path === "/api/boards" && request.method === "POST") {
        const body = (await request.json()) as { id: string; name: string };
        if (!/^[a-f0-9-]{36}$/.test(body.id))
          return reply({ error: "Invalid board" }, 400);
        const result = await env.DB.prepare(
          "INSERT INTO boards (id,owner_id,name,updated_at) SELECT ?,?,?,? WHERE ? OR (SELECT count(*) FROM boards WHERE owner_id=?)<2",
        )
          .bind(
            body.id,
            userId,
            (body.name || "My garden").slice(0, 100),
            Date.now(),
            paid ? 1 : 0,
            userId,
          )
          .run();
        if (!result.meta.changes)
          return reply(
            { error: "Free accounts can create up to 2 boards." },
            403,
          );
        return reply({ ok: true });
      }
      if(path==="/api/slots" && request.method==="POST"){
          const {ids}=await request.json() as {ids:string[]};
          if(!Array.isArray(ids)||ids.length!==2||new Set(ids).size!==2)return reply({error:"Choose two boards"},400);
          const owned=await env.DB.prepare("SELECT count(*) n FROM boards WHERE owner_id=? AND id IN (?,?)").bind(userId,...ids).first<number>("n");
          if(owned!==2)return reply({error:"Choose your own boards"},403);
          await env.DB.prepare("INSERT INTO garden_slots VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET boards=excluded.boards").bind(userId,JSON.stringify(ids)).run();
          return reply({ok:true});
        }
        const match = path.match(/^\/api\/boards\/([a-z0-9-]+)$/);
      if (match) {
        const board = await env.DB.prepare(
          "SELECT id,name,revision FROM boards WHERE id=? AND owner_id=?",
        )
          .bind(match[1], userId)
          .first();
        if (!board) return reply({ error: "Board not found" }, 404);
        const bid=match[1];
          const frozen=!paid && !(await env.DB.prepare("SELECT id FROM boards WHERE owner_id=? ORDER BY CASE WHEN id IN (SELECT value FROM json_each(COALESCE((SELECT boards FROM garden_slots WHERE owner=?),'[]'))) THEN 0 ELSE 1 END,updated_at DESC,id LIMIT 2").bind(userId,userId).all<{id:string}>()).results.some(r=>r.id===bid);
          const details=await env.DB.prepare("SELECT body FROM garden_details WHERE board=?").bind(bid).first<string>("body");
          if (request.method === "GET") {
          const seeds = await env.DB.prepare(
            "SELECT id,text,x,y,image_key AS image FROM seeds WHERE board_id=?",
          )
            .bind(match[1])
            .all();
          const versions=paid? (await env.DB.prepare("SELECT id,label,stamp FROM garden_versions WHERE board=? ORDER BY stamp DESC LIMIT 100").bind(bid).all()).results:[];
          return reply({ ...board, frozen, versions, details:JSON.parse(details||"{}"), seeds: seeds.results });
        }
        if(request.method==="POST" && paid){
            const b=await request.json() as {version?:string,label?:string,share?:boolean,pass?:string,revoke?:boolean};
            if(b.revoke){await env.DB.prepare("DELETE FROM garden_shares WHERE board=?").bind(bid).run();return reply({ok:true})}
            if(b.version){
              const data=await env.DB.prepare("SELECT body FROM garden_versions WHERE board=? AND id=?").bind(bid,b.version).first<string>("body");
              return data?reply(JSON.parse(data)):reply({error:"Missing snapshot"},404);
            }
            const seeds=(await env.DB.prepare("SELECT id,text,x,y,image_key AS image FROM seeds WHERE board_id=?").bind(bid).all()).results;
            const id=crypto.randomUUID();
            if(b.share){
              if(b.pass && (typeof b.pass!=="string"||b.pass.length<8||b.pass.length>128))return reply({error:"Use 8–128 characters."},400);
              await env.DB.prepare("INSERT INTO garden_shares VALUES(?,?,?,?)").bind(id,bid,Date.now()+604800000,JSON.stringify({lock:b.pass?await hashPassword(b.pass,id):null,name:board.name,seeds:seeds.map(({text,x,y})=>({text,x,y}))})).run();
            }else await env.DB.prepare("INSERT INTO garden_versions VALUES(?,?,?,?,?)").bind(id,bid,Date.now(),String(b.label||"Snapshot").slice(0,100),JSON.stringify({seeds,details:JSON.parse(details||"{}")})).run();
            return reply({id});
          }
          if (request.method === "PUT") {
          if(frozen)return reply({error:"Read-only garden. Select two editable gardens."},403);
          const body = (await request.json()) as {
            name: string;
            revision: number;
            details?:unknown;
            seeds: {
              id: string;
              text: string;
              x: number;
              y: number;
              image?: string;
            }[];
          };
          if (!Array.isArray(body.seeds) || body.seeds.length > 1000)
            return reply({ error: "Invalid board" }, 400);
          if (
            !Number.isInteger(body.revision) ||
            body.seeds.some(
              (seed) =>
                !Number.isFinite(seed.x) ||
                !Number.isFinite(seed.y) ||
                typeof seed.id !== "string" ||
                (seed.image != null && typeof seed.image !== "string"),
            )
          )
            return reply({ error: "Invalid board" }, 400);
          if(!paid){
            const old=(await env.DB.prepare("SELECT id,image_key FROM seeds WHERE board_id=?").bind(bid).all<{id:string,image_key:string|null}>()).results;
            if(body.seeds.length>11 && body.seeds.some(s=>!old.some(o=>o.id===s.id)))return reply({error:"Free gardens allow 11 seeds."},403);
            if(body.seeds.some(s=>s.image&&!old.some(o=>o.id===s.id&&o.image_key===s.image)))return reply({error:"Subscribe for images"},403);
          }
          const extra=JSON.stringify(body.details||{});
          if(extra.length>200000)return reply({error:"Garden metadata too large"},400);
          const writeToken = crypto.randomUUID();
          const queries = [
            env.DB.prepare(
              "UPDATE boards SET name=?,updated_at=?,revision=revision+1,write_token=? WHERE id=? AND owner_id=? AND revision=?",
            ).bind(
              (body.name || "My garden").slice(0, 100),
              Date.now(),
              writeToken,
              match[1],
              userId,
              body.revision,
            ),
            env.DB.prepare(
              "DELETE FROM seeds WHERE board_id=? AND EXISTS (SELECT 1 FROM boards WHERE id=? AND write_token=?)",
            ).bind(match[1], match[1], writeToken),
            ...body.seeds.map((seed) =>
              env.DB.prepare(
                "INSERT INTO seeds (id,board_id,text,x,y,image_key,kind) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM boards WHERE id=? AND write_token=?)",
              ).bind(
                seed.id,
                match[1],
                String(seed.text).slice(0, 5000),
                seed.x,
                seed.y,
                seed.image?.startsWith(userId + "/") ? seed.image : null,
                seed.image ? "image" : "text",
                match[1],
                writeToken,
              ),
            ),
          ];
          if(paid&&body.seeds.length)queries.push(env.DB.prepare("INSERT INTO garden_versions SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM boards WHERE id=? AND write_token=?) AND NOT EXISTS(SELECT 1 FROM garden_versions WHERE board=? AND stamp>?)").bind(crypto.randomUUID(),bid,Date.now(),"Automatic",JSON.stringify({seeds:body.seeds,details:body.details||{}}),bid,writeToken,bid,Date.now()-900000));
          if(paid)queries.push(env.DB.prepare("INSERT OR REPLACE INTO garden_details SELECT ?,? WHERE EXISTS(SELECT 1 FROM boards WHERE id=? AND write_token=?)").bind(bid,extra,bid,writeToken));
          const result = await env.DB.batch(queries);
          if (!result[0].meta.changes)
            return reply(
              {
                error: "This board changed elsewhere. Reopen it before saving.",
              },
              409,
            );
          return reply({ ok: true, revision: body.revision + 1 });
        }
      }
      return reply({ error: "Not found" }, 404);
    } catch {
      return reply({ error: "Unable to complete request" }, 500);
    }
  },
} satisfies ExportedHandler<AppEnv>;
