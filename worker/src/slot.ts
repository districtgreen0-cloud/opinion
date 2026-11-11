/**
 * 🎰 Slot machine (admin only): picks one person at random with crypto randomness. Roll as many times as you like:
 * every roll is logged, nobody is ever taken out of the pool, and you can confirm any roll as the winner.
 * Pools: 'all' = every registered user · 'opinions' = everyone who left an OPINION · 'entries' = draw entrants.
 * House accounts (HIDDEN) never appear in any pool.
 */
import { isAdmin } from "./earn";
import { err, json, readJson, str, clean } from "./http";
import { current, mailWinner, type DrawRow } from "./draw";

interface PoolRow { id: string; handle: string; avatar: string; email: string | null; x_handle: string | null; cell: string | null; opinion: string | null; created_at: number }
const HIDDEN = ["@useopinion"];
const HIDE_SQL = `a.handle NOT IN (${HIDDEN.map(() => "?").join(",")})`;
type Pool = "all" | "opinions" | "entries";
const asPool = (v: unknown): Pool => (v === "opinions" || v === "entries" ? v : "all");

async function pool(env: Env, d: DrawRow, which: Pool): Promise<PoolRow[]> {
  if (which === "entries") {
    const r = await env.DB.prepare(`SELECT a.id, a.handle, a.avatar, a.email, e.x_handle, e.cell, e.created_at,
         (SELECT COALESCE(NULLIF(p.text, ''), p.title) FROM post_log p WHERE p.id = e.comment_id) AS opinion
       FROM draw_entries e JOIN accounts a ON a.id = e.account_id WHERE e.draw_id = ? AND ${HIDE_SQL} ORDER BY e.created_at`).bind(d.id, ...HIDDEN).all<PoolRow>();
    return r.results;
  }
  const r = await env.DB.prepare(`SELECT a.id, a.handle, a.avatar, a.email, a.x_handle, a.opinion_cell AS cell, a.created_at,
       (SELECT COALESCE(NULLIF(p.text, ''), p.title) FROM post_log p WHERE p.id = a.opinion_comment) AS opinion
     FROM accounts a WHERE ${which === "opinions" ? "a.opinion_at IS NOT NULL AND " : ""}a.handle IS NOT NULL AND ${HIDE_SQL} ORDER BY a.created_at`).bind(...HIDDEN).all<PoolRow>();
  return r.results;
}
const spinsOf = (env: Env, id: string) =>
  env.DB.prepare("SELECT * FROM draw_spins WHERE draw_id = ? ORDER BY at DESC LIMIT 200").bind(id).all<{ id: number; account_id: string; handle: string; verdict: string | null; note: string | null; at: number; pool: string; pool_size: number }>().then((r) => r.results);

/** Uniform pick in [0, n) without modulo bias. */
function fairIndex(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  for (;;) {
    const v = crypto.getRandomValues(new Uint32Array(1))[0]!;
    if (v < limit) return v % n;
  }
}

async function state(req: Request, env: Env, url: URL): Promise<Response> {
  const d = await current(env);
  if (!d) return json(req, { draw: null, pool: [], spins: [], rolls: 0 });
  const [rows, spins, n] = await Promise.all([
    pool(env, d, asPool(url.searchParams.get("pool"))), spinsOf(env, d.id),
    env.DB.prepare("SELECT COUNT(*) AS n FROM draw_spins WHERE draw_id = ?").bind(d.id).first<{ n: number }>(),
  ]);
  return json(req, {
    draw: { id: d.id, title: d.title, prize: d.prize, endsAt: d.ends_at, drawnAt: d.drawn_at, winnerAccount: d.winner_account },
    pool: rows, spins, rolls: n?.n ?? 0,
  });
}

async function spin(req: Request, env: Env): Promise<Response> {
  const d = await current(env);
  if (!d) return err(req, "no_draw", 404);
  const b = await readJson(req);
  const which = asPool(b?.pool);
  const rows = await pool(env, d, which);
  if (!rows.length) return err(req, "pool_empty", 409);
  const pick = rows[fairIndex(rows.length)]!;
  const r = await env.DB.prepare("INSERT INTO draw_spins (draw_id, account_id, handle, pool, pool_size, at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(d.id, pick.id, pick.handle, which, rows.length, Date.now()).first<{ id: number }>();
  return json(req, { spinId: r?.id, pick, poolSize: rows.length });
}

/** Confirm a roll as the winner (optional; rolling never needs a decision). */
async function verdict(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const d = await current(env);
  if (!d) return err(req, "no_draw", 404);
  const b = await readJson(req);
  const id = Number(b?.spinId);
  if (!Number.isInteger(id) || b?.verdict !== "winner") return err(req, "invalid", 400);
  const s = await env.DB.prepare("SELECT * FROM draw_spins WHERE id = ? AND draw_id = ?").bind(id, d.id).first<{ account_id: string }>();
  if (!s) return err(req, "not_found", 404);
  const note = clean(str(b?.note) ?? "").slice(0, 200) || null;
  const done = await env.DB.prepare("UPDATE draws SET winner_account = ?, drawn_at = ?, anchor = 'manual' WHERE id = ? AND drawn_at IS NULL").bind(s.account_id, Date.now(), d.id).run();
  if (!done.meta.changes) return err(req, "already_drawn", 409);
  if (b?.email === true) ctx.waitUntil(mailWinner(env, d, s.account_id, true));
  await env.DB.prepare("UPDATE draw_spins SET verdict = 'winner', note = ? WHERE id = ?").bind(note, id).run();
  return json(req, { ok: true });
}

/** Undo a confirmed winner (e.g. they could not travel after all). The roll stays in the log. */
async function reopen(req: Request, env: Env): Promise<Response> {
  const d = await current(env);
  if (!d?.drawn_at || d.anchor !== "manual") return err(req, "not_manual_winner", 409);
  await env.DB.batch([
    env.DB.prepare("UPDATE draws SET winner_account = NULL, drawn_at = NULL, anchor = NULL WHERE id = ?").bind(d.id),
    env.DB.prepare("UPDATE draw_spins SET verdict = 'withdrawn' WHERE draw_id = ? AND verdict = 'winner'").bind(d.id),
  ]);
  return json(req, { ok: true });
}

export async function handleSlot(req: Request, env: Env, ctx: ExecutionContext, path: string, m: string): Promise<Response | null> {
  if (path === "/api/draw/admin/slot" && m === "GET")
    return new Response(SLOT_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Content-Security-Policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:" } });
  if (!path.startsWith("/api/draw/admin/slot/")) return null;
  if (!isAdmin(req, env)) return err(req, "forbidden", 403);
  if (path === "/api/draw/admin/slot/state" && m === "GET") return state(req, env, new URL(req.url));
  if (path === "/api/draw/admin/slot/spin" && m === "POST") return spin(req, env);
  if (path === "/api/draw/admin/slot/verdict" && m === "POST") return verdict(req, env, ctx);
  if (path === "/api/draw/admin/slot/reopen" && m === "POST") return reopen(req, env);
  return null;
}

const SLOT_HTML = String.raw`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>OPINION · Roll</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:dark;--p:#9945ff;--g:#19fb9b;--line:rgba(255,255,255,.11);--soft:rgba(255,255,255,.55);--glass:linear-gradient(180deg,rgba(255,255,255,.10),rgba(255,255,255,.015));--sol:linear-gradient(135deg,#9945ff 0%,#8752f3 18%,#5497d5 45%,#43b4ca 62%,#28e0b9 80%,#19fb9b 100%)}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{margin:0}
body{min-height:100vh;background:#000;color:#f2f2f7;font:14px/1.5 Inter,system-ui,sans-serif;padding:22px 16px 80px;overflow-x:hidden}
body::before{content:'';position:fixed;inset:0;z-index:-1;pointer-events:none;
 background:radial-gradient(60% 45% at 50% 18%,rgba(153,69,255,.16),transparent 70%),radial-gradient(50% 40% at 50% 70%,rgba(25,251,155,.07),transparent 70%),
 linear-gradient(rgba(255,255,255,.045) 1px,transparent 1px) 0 0/44px 44px,linear-gradient(90deg,rgba(255,255,255,.045) 1px,transparent 1px) 0 0/44px 44px;
 -webkit-mask-image:radial-gradient(90% 80% at 50% 30%,#000 30%,transparent 85%);mask-image:radial-gradient(90% 80% at 50% 30%,#000 30%,transparent 85%)}
.wrap{max-width:820px;margin:0 auto}
.k{font:500 10.5px 'JetBrains Mono',monospace;letter-spacing:.26em;text-transform:uppercase;color:var(--soft)}
.brand{display:flex;align-items:end;justify-content:space-between;gap:12px;flex-wrap:wrap}
.word{font:700 38px/1 'Space Grotesk',Inter,sans-serif;letter-spacing:-.02em;margin:8px 0 0}
.n{background:var(--sol);background-size:125% 125%;-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;filter:drop-shadow(0 0 10px rgba(153,69,255,.4)) drop-shadow(0 0 14px rgba(25,251,155,.2));animation:shift 6s ease-in-out infinite alternate;padding:0 .02em}
@keyframes shift{to{background-position:100% 100%}}
.glass{position:relative;border-radius:24px;background:var(--glass);border:1px solid var(--line);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),inset 0 -1px 0 rgba(255,255,255,.04),0 20px 60px rgba(0,0,0,.6);-webkit-backdrop-filter:blur(22px) saturate(160%);backdrop-filter:blur(22px) saturate(160%)}
input,button,select{font:inherit;color:#fff;border-radius:14px;padding:10px 14px;border:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.09),rgba(255,255,255,.02));box-shadow:inset 0 1px 0 rgba(255,255,255,.14)}
select{appearance:none;padding-right:34px;background-image:linear-gradient(45deg,transparent 50%,#fff 50%),linear-gradient(135deg,#fff 50%,transparent 50%),linear-gradient(180deg,rgba(255,255,255,.09),rgba(255,255,255,.02));background-position:calc(100% - 18px) 52%,calc(100% - 13px) 52%,0 0;background-size:5px 5px,5px 5px,100% 100%;background-repeat:no-repeat}
select option{background:#111}
button{cursor:pointer;transition:transform .15s,box-shadow .2s,border-color .2s}button:hover{border-color:rgba(255,255,255,.28)}button:active{transform:scale(.97)}button:disabled{opacity:.35;cursor:default;transform:none}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#auth{margin-top:18px;padding:14px;max-width:460px}#auth input{flex:1;min-width:0}
.bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:14px 16px;margin-top:18px}
.bar b{font:600 15px 'Space Grotesk'}.chip{font:600 11px 'JetBrains Mono';letter-spacing:.08em;padding:5px 10px;border-radius:999px;border:1px solid var(--line);background:rgba(255,255,255,.04);color:var(--soft);white-space:nowrap}
.chip.live{color:var(--g);border-color:rgba(25,251,155,.35)}.chip.live::before{content:'';display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--g);box-shadow:0 0 8px var(--g);margin-right:7px;vertical-align:1px}

/* ── machine ───────────────────────────────────────────── */
.stage{display:flex;align-items:center;gap:0;margin:22px 0 10px}
.machine{flex:1;min-width:0;padding:16px 16px 20px;border-radius:34px}
.machine::after{content:'';position:absolute;inset:-1px;border-radius:inherit;padding:1px;background:var(--sol);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;opacity:.55;pointer-events:none}
.top{display:flex;justify-content:space-between;align-items:center;padding:2px 8px 12px}
.counter{font:700 12px 'JetBrains Mono';letter-spacing:.2em;color:var(--soft)}.counter span{color:#fff}
.bulbs{display:flex;gap:7px}.bulbs i{width:7px;height:7px;border-radius:50%;background:rgba(255,255,255,.12);transition:background .08s,box-shadow .08s}
.bulbs i.on{background:#fff;box-shadow:0 0 10px rgba(255,255,255,.9)}.bulbs i.on.p{background:var(--p);box-shadow:0 0 10px var(--p)}.bulbs i.on.g{background:var(--g);box-shadow:0 0 10px var(--g)}
.window{position:relative;height:300px;overflow:hidden;border-radius:22px;background:radial-gradient(120% 60% at 50% 50%,#0d0b14,#020203 75%);border:1px solid rgba(255,255,255,.08);box-shadow:inset 0 10px 30px rgba(0,0,0,.9),inset 0 -10px 30px rgba(0,0,0,.9);perspective:900px}
.window::before{content:'';position:absolute;inset:0;z-index:4;pointer-events:none;background:linear-gradient(#020203 0%,rgba(2,2,3,.75) 14%,transparent 36%,transparent 64%,rgba(2,2,3,.75) 86%,#020203 100%)}
.window::after{content:'';position:absolute;inset:0;z-index:5;pointer-events:none;background:linear-gradient(100deg,transparent 30%,rgba(255,255,255,.05) 45%,transparent 60%);}
.drum{position:absolute;inset:0;transform-style:preserve-3d}
.cell{position:absolute;left:14px;right:14px;top:50%;height:80px;margin-top:-40px;display:flex;align-items:center;gap:16px;padding:0 18px;border-radius:16px;backface-visibility:hidden;will-change:transform,opacity}
.av{width:50px;height:50px;flex:none;border-radius:50%;display:grid;place-items:center;font:700 20px 'Space Grotesk';color:#fff;position:relative;background:rgba(255,255,255,.06);box-shadow:inset 0 1px 0 rgba(255,255,255,.25)}
.av::before{content:'';position:absolute;inset:-2px;border-radius:50%;padding:2px;background:var(--sol);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude}
.who{min-width:0;flex:1}.h{font:600 21px/1.15 'Space Grotesk',Inter;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.x{font:500 12px 'JetBrains Mono',monospace;color:var(--soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.payline{position:absolute;left:6px;right:6px;top:50%;height:88px;margin-top:-44px;z-index:6;pointer-events:none;border-radius:18px;
 box-shadow:inset 0 0 0 1px rgba(255,255,255,.22),0 0 0 1px rgba(0,0,0,.6);background:linear-gradient(180deg,rgba(255,255,255,.07),rgba(255,255,255,.01))}
.payline::before,.payline::after{content:'';position:absolute;top:50%;width:0;height:0;margin-top:-9px;border:9px solid transparent}
.payline::before{left:-6px;border-left-color:var(--g);filter:drop-shadow(0 0 6px var(--g))}.payline::after{right:-6px;border-right-color:var(--p);filter:drop-shadow(0 0 6px var(--p))}
.win .payline{animation:pay 1.4s ease-out}
@keyframes pay{0%{box-shadow:inset 0 0 0 2px var(--g),0 0 60px rgba(25,251,155,.55)}100%{box-shadow:inset 0 0 0 1px rgba(255,255,255,.22),0 0 0 rgba(0,0,0,0)}}
.flash{position:absolute;inset:0;z-index:7;pointer-events:none;background:radial-gradient(60% 40% at 50% 50%,rgba(25,251,155,.35),transparent 70%);opacity:0}
.win .flash{animation:fl 1s ease-out}@keyframes fl{0%{opacity:1}100%{opacity:0}}
.ctrl{display:flex;justify-content:center;align-items:center;gap:12px;margin-top:18px;flex-wrap:wrap}
.spin{position:relative;font:700 17px 'Space Grotesk';letter-spacing:.32em;padding:16px 54px 16px 60px;border:0;border-radius:999px;color:#000;background:#fff;box-shadow:0 0 0 1px rgba(255,255,255,.4),0 14px 40px rgba(153,69,255,.35),0 0 50px rgba(25,251,155,.15)}
.spin::before{content:'';position:absolute;inset:-2px;z-index:-1;border-radius:inherit;background:var(--sol);filter:blur(10px);opacity:.7}
.spin:hover{box-shadow:0 0 0 1px #fff,0 16px 50px rgba(153,69,255,.5),0 0 60px rgba(25,251,155,.25)}
.mini{font:600 11px 'JetBrains Mono';letter-spacing:.1em;padding:8px 12px;border-radius:999px;color:var(--soft)}
/* lever */
.lever{width:64px;flex:none;align-self:stretch;position:relative;cursor:pointer;margin-left:-6px;user-select:none;-webkit-tap-highlight-color:transparent}
.lever .base{position:absolute;left:0;top:50%;width:30px;height:74px;margin-top:-37px;border-radius:0 16px 16px 0;background:var(--glass);border:1px solid var(--line);border-left:0}
.lever .arm{position:absolute;left:14px;bottom:50%;width:46px;height:150px;transform-origin:50% 100%;transition:transform .5s cubic-bezier(.3,1.6,.5,1)}
.lever .stick{position:absolute;left:50%;bottom:0;width:6px;height:120px;margin-left:-3px;border-radius:3px;background:linear-gradient(90deg,#666,#eee 40%,#888)}
.lever .knob{position:absolute;left:50%;top:0;width:34px;height:34px;margin-left:-17px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,#b9a3ff 25%,#9945ff 55%,#3a1477);box-shadow:0 0 22px rgba(153,69,255,.7),inset 0 -3px 6px rgba(0,0,0,.4)}
.lever.pull .arm{transform:scaleY(-1);transition:transform .28s cubic-bezier(.5,0,.8,.4)}
@media (max-width:600px){.lever{display:none}.word{font-size:30px}.h{font-size:18px}.window{height:270px}}
/* result */
.res{margin-top:16px;padding:20px;overflow:hidden;opacity:0;transform:translateY(10px) scale(.98);transition:opacity .45s,transform .45s cubic-bezier(.2,1.4,.4,1)}
.res.show{opacity:1;transform:none}
.res .tag{display:inline-block;font:700 10px 'JetBrains Mono';letter-spacing:.2em;text-transform:uppercase;padding:4px 10px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid var(--line);color:var(--soft)}
.res .tag.w{color:#000;background:var(--g);border-color:var(--g)}
.big{display:flex;gap:16px;align-items:center;margin-top:14px}.big .av{width:64px;height:64px;font-size:26px}.big .h{font-size:28px}
.op{margin-top:14px;padding:12px 14px;border-radius:16px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.07);color:rgba(255,255,255,.82);font-size:14px}
.meta{margin-top:12px;display:flex;gap:6px;flex-wrap:wrap}.meta a,.meta span{font:500 11.5px 'JetBrains Mono';padding:5px 10px;border-radius:999px;border:1px solid var(--line);color:var(--soft);text-decoration:none;word-break:break-all}.meta a{color:var(--g);border-color:rgba(25,251,155,.3)}
.ok{background:var(--g);color:#000;border-color:var(--g);font-weight:600}.no{color:#ff9aa8;border-color:rgba(255,120,140,.35)}
.res .acts{margin-top:16px}.res .acts input[type=text]{flex:1;min-width:180px}
.res::before{content:'';position:absolute;top:-40%;left:-20%;width:60%;height:180%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.08),transparent);transform:translateX(-120%) rotate(8deg);pointer-events:none}
.res.show::before{animation:sweep 1.4s .1s ease-out}@keyframes sweep{to{transform:translateX(320%) rotate(8deg)}}
/* tables */
.panel{margin-top:16px;padding:16px}.panel .hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px}
.scroll{max-height:340px;overflow:auto;-webkit-overflow-scrolling:touch}
table{width:100%;border-collapse:collapse;font-size:12.5px}td,th{text-align:left;padding:8px 6px;border-bottom:1px solid rgba(255,255,255,.06);white-space:nowrap}th{color:rgba(255,255,255,.4);font-weight:500;position:sticky;top:0;background:#0a0a0e}
td.t{white-space:normal;min-width:200px;color:rgba(255,255,255,.7)}td a{color:var(--g);text-decoration:none}
.wtag{font:700 9.5px 'JetBrains Mono';letter-spacing:.14em;padding:2px 7px;border-radius:999px;background:var(--g);color:#000}
.mute{color:rgba(255,255,255,.4)}
.burst{position:fixed;inset:0;pointer-events:none;z-index:20}.burst b{position:absolute;width:7px;height:13px;border-radius:2px}
@media (prefers-reduced-motion:reduce){.n{animation:none}}
</style></head><body><div class="wrap">
<div class="brand"><div><div class="k">Internal · Breakpoint draw</div><div class="word">OPINIO<span class="n">N</span> <span style="font-weight:400;color:var(--soft)">Roll</span></div></div><button class="mini" id="snd" type="button" hidden>🔊 Sound on</button></div>
<form id="auth" class="glass row"><input id="t" type="password" placeholder="Admin token" autocomplete="off"><button class="ok">Enter</button></form>
<div id="app" hidden>
  <div class="glass bar"><div><b id="title"></b><div id="sub" class="k" style="letter-spacing:.12em;margin-top:3px"></div></div>
    <div class="row"><select id="pool"><option value="all">All registered users</option><option value="opinions">Left an OPINION</option><option value="entries">Draw entrants (X handle)</option></select><span id="count" class="chip"></span></div></div>
  <div class="stage">
    <div class="glass machine" id="machine">
      <div class="top"><div class="bulbs" id="b1"></div><div class="counter">ROLL <span id="rollN">#0</span></div><div class="bulbs" id="b2"></div></div>
      <div class="window"><div class="drum" id="drum"></div><div class="payline"></div><div class="flash"></div></div>
      <div class="ctrl"><button class="spin" id="spin">ROLL</button></div>
    </div>
    <div class="lever" id="lever" title="Pull to roll"><div class="base"></div><div class="arm"><div class="stick"></div><div class="knob"></div></div></div>
  </div>
  <div class="glass res" id="res"></div>
  <div class="glass panel"><div class="hd"><span class="k">Roll history</span><span class="k" id="histN"></span></div><div class="scroll"><table id="log"></table></div></div>
  <div class="glass panel"><div class="hd"><span class="k">Pool</span><input id="q" placeholder="Search" style="padding:7px 12px;font-size:12.5px;max-width:200px"></div><div class="scroll"><table id="poolT"></table></div></div>
</div></div><div class="burst" id="burst"></div>
<script>
var $=function(s){return document.querySelector(s)};
var esc=function(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})};
var H=function(){return {Authorization:'Bearer '+$('#t').value,'content-type':'application/json'}};
function api(p,b){return fetch('/api/draw/admin/slot/'+p,b?{method:'POST',headers:H(),body:JSON.stringify(b)}:{headers:H()}).then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok)throw new Error(j.error||r.status);return j})})}
var when=function(t){return t?new Date(t).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—'};
var init=function(p){return esc(String(p.handle||'?').replace('@','').charAt(0).toUpperCase()||'?')};
var xLink=function(p){return p.x_handle?'<a target="_blank" rel="noreferrer" href="https://x.com/'+encodeURIComponent(p.x_handle)+'">@'+esc(p.x_handle)+' ↗</a>':'<span>no X handle</span>'};
var S=null,last=null,spinning=false,sound=true;
try{sound=localStorage.getItem('roll-sound')!=='0'}catch(e){}

/* ── bulbs ── */
['#b1','#b2'].forEach(function(id){for(var i=0;i<7;i++)$(id).appendChild(document.createElement('i'))});
var bulbs=[].slice.call(document.querySelectorAll('.bulbs i')),bt=0,bMode='idle';
(function tickB(){bt++;bulbs.forEach(function(l,i){var on;
  if(bMode==='spin')on=(i+bt)%3===0;else if(bMode==='win')on=bt%2===0;else on=(i+Math.floor(bt/2))%7===0;
  l.className=on?('on'+(i%3===0?' p':i%3===1?' g':'')):''});setTimeout(tickB,bMode==='spin'?60:bMode==='win'?110:180)})();

/* ── audio ── */
var AC=null;function ac(){if(!AC){try{AC=new (window.AudioContext||window.webkitAudioContext)()}catch(e){}}return AC}
function tick(v){if(!sound)return;var c=ac();if(!c)return;var t=c.currentTime,o=c.createOscillator(),g=c.createGain();o.type='square';o.frequency.value=900+Math.min(600,v*18);g.gain.setValueAtTime(.045,t);g.gain.exponentialRampToValueAtTime(.0001,t+.035);o.connect(g).connect(c.destination);o.start(t);o.stop(t+.04)}
function chime(){if(!sound)return;var c=ac();if(!c)return;[523.25,659.25,783.99,1046.5].forEach(function(f,i){var t=c.currentTime+i*.09,o=c.createOscillator(),g=c.createGain();o.type='triangle';o.frequency.value=f;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.12,t+.02);g.gain.exponentialRampToValueAtTime(.0001,t+.9);o.connect(g).connect(c.destination);o.start(t);o.stop(t+1)})}
function clunk(){if(!sound)return;var c=ac();if(!c)return;var t=c.currentTime,o=c.createOscillator(),g=c.createGain();o.type='sine';o.frequency.setValueAtTime(180,t);o.frequency.exponentialRampToValueAtTime(60,t+.15);g.gain.setValueAtTime(.25,t);g.gain.exponentialRampToValueAtTime(.0001,t+.2);o.connect(g).connect(c.destination);o.start(t);o.stop(t+.22)}
$('#snd').onclick=function(){sound=!sound;try{localStorage.setItem('roll-sound',sound?'1':'0')}catch(e){}$('#snd').textContent=sound?'🔊 Sound on':'🔇 Sound off'};

/* ── the drum: a virtual strip of people on a 3D cylinder ── */
var ROW=84,STEP=21*Math.PI/180,RAD=ROW/STEP,VIS=5;
var strip=[],pos=0,cells=[],drum=$('#drum'),lastTick=0;
for(var i=0;i<VIS*2+1;i++){var c=document.createElement('div');c.className='cell';c.innerHTML='<div class="av"></div><div class="who"><div class="h"></div><div class="x"></div></div>';drum.appendChild(c);cells.push({el:c,av:c.children[0],h:c.querySelector('.h'),x:c.querySelector('.x'),idx:null})}
function draw(blur){var base=Math.floor(pos);
  for(var k=0;k<cells.length;k++){var idx=base-VIS+k,C=cells[k],d=idx-pos,a=d*STEP;
    if(Math.abs(a)>Math.PI/2.05||!strip.length){C.el.style.opacity=0;continue}
    var p=strip[((idx%strip.length)+strip.length)%strip.length];
    if(C.idx!==idx){C.idx=idx;C.av.innerHTML=init(p);C.h.textContent=p.handle||'';C.x.textContent=p.x_handle?'@'+p.x_handle:'no X handle'}
    var y=RAD*Math.sin(a),z=RAD*(Math.cos(a)-1),near=Math.cos(a);
    C.el.style.transform='translate3d(0,'+y.toFixed(2)+'px,'+z.toFixed(2)+'px) rotateX('+(-a)+'rad)';
    C.el.style.opacity=(Math.pow(near,2.2)).toFixed(3);
    C.el.style.filter=blur>0.2?'blur('+blur.toFixed(2)+'px)':'none'}}
function shuffle(a){a=a.slice();for(var i=a.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1)),t=a[i];a[i]=a[j];a[j]=t}return a}
function idleStrip(center){var pool=S.pool.length?S.pool:[{handle:'Nobody yet'}];strip=shuffle(pool);if(center){var j=strip.findIndex(function(p){return p.id===center.id});if(j<0){strip.unshift(center);j=0}pos=j}else pos=0;cells.forEach(function(C){C.idx=null});draw(0)}

/* velocity profile: wind-up, cruise, long realistic decay → normalized distance curve */
var CURVE=(function(){var n=600,v=[],acc=[0],s=0;for(var i=0;i<=n;i++){var t=i/n,ramp=t<.08?Math.pow(t/.08,2):1,decay=t<.3?1:Math.pow(1-(t-.3)/.7,2.6);v.push(ramp*decay)}
  for(i=1;i<=n;i++){s+=(v[i]+v[i-1])/2;acc.push(s)}return acc.map(function(x){return x/s})})();
function curve(t){var f=t*(CURVE.length-1),i=Math.floor(f);return i>=CURVE.length-1?1:CURVE[i]+(CURVE[i+1]-CURVE[i])*(f-i)}
function animate(from,to,dur,fn){return new Promise(function(res){var t0=performance.now(),prev=from,pt=t0;function st(now){var t=Math.min(1,(now-t0)/dur),p=fn(t);pos=from+(to-from)*p;var dt=Math.max(1,now-pt),v=Math.abs(pos-prev)/dt*1000;prev=pos;pt=now;
  var r=Math.round(pos);if(r!==lastTick){lastTick=r;tick(v)}draw(Math.min(4.5,v*.12));t<1?requestAnimationFrame(st):res()}requestAnimationFrame(st)})}

async function roll(){if(spinning||!S)return;spinning=true;ac();$('#spin').disabled=true;$('#res').classList.remove('show');$('#machine').classList.remove('win');bMode='spin';clunk();
  var r;try{r=await api('spin',{pool:$('#pool').value})}catch(e){spinning=false;bMode='idle';$('#spin').disabled=false;alert(e.message==='pool_empty'?'Nobody in this pool yet':e.message);return}
  // build a long strip ahead of the current one, landing the pick on the payline
  var pool=S.pool.length?S.pool:[r.pick],cur=strip[((Math.round(pos)%strip.length)+strip.length)%strip.length],laps=Math.max(46,Math.min(90,pool.length*3)+Math.floor(Math.random()*12)),ns=[cur];
  while(ns.length<laps+4){shuffle(pool).forEach(function(p){ns.push(p)})}ns=ns.slice(0,laps+4);
  ns[laps]=r.pick;if(ns[laps-1]&&ns[laps-1].id===r.pick.id)ns[laps-1]=pool[(pool.indexOf(r.pick)+1)%pool.length]||ns[laps-1];
  strip=ns;pos=0;lastTick=0;cells.forEach(function(C){C.idx=null});
  var over=.18+Math.random()*.14,dur=5600+Math.random()*1400;
  await animate(0,laps+over,dur,curve);
  await animate(laps+over,laps,420,function(t){return 1-Math.pow(1-t,3)});
  pos=laps;draw(0);spinning=false;bMode='win';setTimeout(function(){if(!spinning)bMode='idle'},1800);
  $('#machine').classList.add('win');chime();burst(40);last={spin:r.spinId,pick:r.pick};
  await load(true);showPick(r.pick,r.spinId);$('#spin').disabled=false}

/* ── data / render ── */
async function load(keep){S=await api('state?pool='+$('#pool').value);$('#app').hidden=false;$('#auth').hidden=true;$('#snd').hidden=false;$('#snd').textContent=sound?'🔊 Sound on':'🔇 Sound off';render();if(!keep&&!spinning){var w=S.draw&&S.draw.drawnAt&&S.pool.find(function(p){return p.id===S.draw.winnerAccount});idleStrip(w||null);if(w)showWinner(w)}}
function render(){var d=S.draw;if(!d){$('#title').textContent='No draw found';$('#spin').disabled=true;return}
  $('#title').textContent=d.title;
  var open=Date.now()<d.endsAt;$('#sub').innerHTML=d.drawnAt?'Winner confirmed '+esc(when(d.drawnAt)):'Entries close '+esc(when(d.endsAt))+' London';
  $('#count').className='chip'+(open&&!d.drawnAt?' live':'');$('#count').textContent=S.pool.length+' in pool';
  $('#rollN').textContent='#'+S.rolls;$('#histN').textContent=S.rolls+' rolls';
  $('#log').innerHTML='<tr><th>#</th><th>Time (London)</th><th>Picked</th><th>X</th><th>Pool</th><th></th></tr>'+S.spins.map(function(s,i){var p=S.pool.find(function(x){return x.id===s.account_id})||{};return '<tr><td class="mute">'+(S.rolls-i)+'</td><td>'+esc(when(s.at))+'</td><td>'+esc(s.handle)+'</td><td>'+(p.x_handle?'<a target="_blank" rel="noreferrer" href="https://x.com/'+encodeURIComponent(p.x_handle)+'">@'+esc(p.x_handle)+'</a>':'<span class="mute">—</span>')+'</td><td class="mute">'+s.pool_size+' · '+esc(s.pool)+'</td><td>'+(s.verdict==='winner'?'<span class="wtag">WINNER</span>':s.verdict==='withdrawn'?'<span class="mute">withdrawn</span>':'')+'</td></tr>'}).join('');
  filterPool();$('#spin').disabled=spinning||!S.pool.length}
function filterPool(){var q=$('#q').value.trim().toLowerCase();var rows=S.pool.filter(function(p){return !q||[p.handle,p.x_handle,p.email,p.opinion].join(' ').toLowerCase().indexOf(q)>=0});
  $('#poolT').innerHTML='<tr><th>Handle</th><th>X</th><th>Email</th><th>OPINION</th></tr>'+rows.map(function(p){return '<tr><td>'+esc(p.handle)+'</td><td>'+(p.x_handle?'<a target="_blank" rel="noreferrer" href="https://x.com/'+encodeURIComponent(p.x_handle)+'">@'+esc(p.x_handle)+'</a>':'<span class="mute">—</span>')+'</td><td>'+esc(p.email)+'</td><td class="t">'+(p.opinion?esc(p.opinion):'<span class="mute">—</span>')+'</td></tr>'}).join('')}
function card(p,tag,cls){return '<span class="tag '+(cls||'')+'">'+tag+'</span><div class="big"><div class="av">'+init(p)+'</div><div class="who"><div class="h">'+esc(p.handle)+'</div><div class="x">'+(p.email?esc(p.email):'')+'</div></div></div>'
  +(p.opinion?'<div class="op">“'+esc(p.opinion)+'”</div>':'')+'<div class="meta">'+xLink(p)+(p.cell?'<span>hex '+esc(p.cell)+'</span>':'<span>no OPINION yet</span>')+'</div>'}
function showPick(p,spinId){var d=S.draw;var el=$('#res');
  el.innerHTML=card(p,'Roll #'+S.rolls+' · picked')+'<div class="row acts">'+(d&&!d.drawnAt?'<input type="text" id="note" placeholder="Note (optional)"><label class="row" style="gap:6px;font-size:13px;color:var(--soft)"><input type="checkbox" id="mail" checked style="width:auto;padding:0"> email them</label><button class="ok" id="yes">✓ Confirm winner</button>':'')+'<button id="again">↻ Roll again</button></div>';
  requestAnimationFrame(function(){el.classList.add('show')});
  $('#again').onclick=roll;var y=$('#yes');if(y)y.onclick=async function(){if(!confirm('Confirm '+p.handle+' as the winner?'))return;try{await api('verdict',{spinId:spinId,verdict:'winner',note:$('#note').value,email:$('#mail').checked})}catch(e){return alert(e.message)}burst(140);await load(true);showWinner(p)}}
function showWinner(p){var el=$('#res');el.innerHTML=card(p,'★ Winner confirmed','w')+'<div class="row acts"><button id="again">↻ Keep rolling (for fun)</button><button class="no" id="reopen">Withdraw winner</button></div>';
  requestAnimationFrame(function(){el.classList.add('show')});$('#again').onclick=roll;
  $('#reopen').onclick=async function(){if(!confirm('Withdraw this winner? You can then confirm someone else.'))return;await api('reopen',{});el.classList.remove('show');await load(true)}}
function burst(n){var b=$('#burst'),cols=['#9945ff','#19fb9b','#ffffff','#43b4ca'];for(var i=0;i<n;i++){var e=document.createElement('b');e.style.left=Math.random()*100+'vw';e.style.top='-20px';e.style.background=cols[i%4];b.appendChild(e);var x=(Math.random()-.5)*240,rot=Math.random()*900;e.animate([{transform:'translate(0,0) rotate(0)',opacity:1},{transform:'translate('+x+'px,'+(innerHeight+40)+'px) rotate('+rot+'deg)',opacity:.8}],{duration:1800+Math.random()*1600,delay:Math.random()*300,easing:'cubic-bezier(.2,.6,.4,1)'}).onfinish=(function(e){return function(){e.remove()}})(e)}}

$('#auth').onsubmit=function(e){e.preventDefault();load().catch(function(){alert('Check the token')})};
$('#pool').onchange=function(){if(!spinning)load()};$('#q').oninput=filterPool;
$('#spin').onclick=roll;
$('#lever').onclick=function(){if(spinning||!S)return;var l=$('#lever');l.classList.add('pull');setTimeout(function(){l.classList.remove('pull');roll()},300)};
document.addEventListener('keydown',function(e){if(e.code==='Space'&&S&&document.activeElement.tagName!=='INPUT'){e.preventDefault();roll()}});
</script></body></html>
`;
