// Supabase Edge Function: the only thing the phone app talks to.
import { createClient } from "npm:@supabase/supabase-js@2";
import { makeService, Oops } from "./service.js";
import { newKeys, send as sendPush } from "./push.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ok = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };

const store = {
  getGame: async (id: string) => ok(await db.from("games").select("*").eq("id", id).maybeSingle()),
  insertGame: async (g: Record<string, unknown>) => ok(await db.from("games").upsert(g, { onConflict: "id", ignoreDuplicates: true })),
  saveGame: async (g: Record<string, unknown>) => ok(await db.from("games").update({ info: g.info, props: g.props, kickoff: g.kickoff, updated_at: g.updated_at, final: g.final }).eq("id", g.id)),
  claim: async (id: string, before: string, at: string) => (ok(await db.from("games").update({ claimed_at: at }).eq("id", id).lte("claimed_at", before).select("id")) as unknown[]).length > 0,
  // Only games somebody has a card for.
  active: async (until: string) => ok(await db.from("games").select("*,cards!inner(id)").eq("final", false).lte("kickoff", until)),
  cards: async (id: string) => (ok(await db.from("cards").select("id,person_id,squares,joined_at,swaps,notified,people(name_key)").eq("game_id", id)) as any[]).map((c) => ({ id: c.id, person_id: c.person_id, squares: c.squares, joined_at: c.joined_at, swaps: c.swaps, notified: c.notified, key: c.people.name_key })),
  setCard: async (id: number, patch: Record<string, unknown>) => ok(await db.from("cards").update(patch).eq("id", id)),
  played: async (key: string) => {
    const p = ok(await db.from("people").select("cards(joined_at,games(info))").eq("name_key", key).order("joined_at", { referencedTable: "cards", ascending: false }).maybeSingle()) as any;
    const i = p?.cards[0]?.games?.info; return { games: p?.cards.length || 0, recent: i ? `${i.away.abbr} at ${i.home.abbr}` : null };
  },
  swapCard: async (id: number, used: number, patch: Record<string, unknown>) => (ok(await db.from("cards").update(patch).eq("id", id).eq("swaps", used).select("id")) as unknown[]).length > 0,
  messages: async (id: string) => (ok(await db.from("messages").select("id,body,created_at,people(name_key)").eq("game_id", id).order("id", { ascending: false }).limit(30)) as any[]).reverse().map((m) => ({ id: m.id, key: m.people.name_key, body: m.body, at: Date.parse(m.created_at) })),
  say: async (id: string, person: string, body: string, at: string) => ok(await db.from("messages").insert({ game_id: id, person_id: person, body, created_at: at })),
  reactions: async (id: string) => (ok(await db.from("reactions").select("ref,emoji,people(name_key)").eq("game_id", id).order("created_at", { ascending: false }).limit(500)) as any[]).map((r) => ({ ref: r.ref, emoji: r.emoji, key: r.people.name_key })),
  react: async (id: string, person: string, ref: string, emoji: string) => {
    const k = { game_id: id, person_id: person, ref, emoji };
    if (!(ok(await db.from("reactions").delete().match(k).select("ref")) as unknown[]).length) ok(await db.from("reactions").insert(k));
  },
  finalScores: async (since: string) => ok(await db.rpc("final_scores", { since })),
  started: async (since: string, until: string) => ok(await db.from("games").select("*,cards!inner(id)").eq("final", false).gte("kickoff", since).lte("kickoff", until)),
  pushes: async (people: string[]) => ok(await db.from("pushes").select("*").in("person_id", people)),
  addPush: async (person: string, sub: { endpoint: string }) => ok(await db.from("pushes").upsert({ endpoint: sub.endpoint, person_id: person, sub }, { onConflict: "endpoint" })),
  dropPush: async (endpoint: string) => ok(await db.from("pushes").delete().eq("endpoint", endpoint)),
  people: async () => (ok(await db.from("people").select("id,first,last,name_key").limit(1000)) as any[]).map((p) => ({ id: p.id, first: p.first, last: p.last, key: p.name_key })),
  addCard: async (game: string, { first, last, name, key }: Record<string, string>, squares: string[], at: string) => {
    ok(await db.from("people").upsert({ first, last, name, name_key: key }, { onConflict: "name_key", ignoreDuplicates: true }));
    const p = ok(await db.from("people").select("id").eq("name_key", key).single()) as { id: string };
    ok(await db.from("cards").upsert({ game_id: game, person_id: p.id, squares, joined_at: at }, { onConflict: "game_id,person_id", ignoreDuplicates: true }));
  },
};
// ESPN refuses requests from edge function servers, so the database fetches for us (see espn_get).
const espn = async (path: string) => JSON.parse(ok(await db.rpc("espn_get", { path })) as string);
// The alert signing key is made once, on first use, and never leaves the database.
let keys: Promise<any> | null = null;
const pushKeys = () => (keys ||= (async () => {
  const get = async () => (ok(await db.from("config").select("value").eq("key", "vapid").maybeSingle()) as any)?.value;
  const have = await get(); if (have) return have;
  ok(await db.from("config").upsert({ key: "vapid", value: await newKeys() }, { onConflict: "key", ignoreDuplicates: true }));
  return get();
})().catch((e) => { keys = null; throw e; }));
const push = { key: async () => (await pushKeys()).pub, send: async (sub: any, msg: unknown) => sendPush(sub, msg, await pushKeys()) };
const svc = makeService({ store, espn, push });

const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  const send = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });
  try {
    const b = await req.json().catch(() => ({}));
    switch (b.action) {
      case "games": { const [games, people] = await Promise.all([svc.games(), svc.roster()]); return send({ games, people, later: svc.later() }); }
      case "join": return send(await svc.join(b.game, b.first, b.last, b.as));
      case "state": return send(await svc.state(b.game, b.name, !!b.full));
      case "view": return send(await svc.view(b.game, b.who));
      case "swap": return send(await svc.swap(b.game, b.name, b.square));
      case "say": return send(await svc.say(b.game, b.name, b.body));
      case "react": return send(await svc.react(b.game, b.name, b.ref, b.emoji));
      case "who": return send(await svc.who(b.first, b.last));
      case "overall": return send(await svc.overall(b.scope));
      case "pushkey": return send(await svc.pushKey());
      case "pushon": return send(await svc.pushOn(b.game, b.name, b.sub));
      case "pushoff": return send(await svc.pushOff(b.endpoint));
      case "prep": return send(await svc.prep(b.game));
      case "tick": return send(await svc.tick());
      default: return send({ error: "Unknown request." }, 400);
    }
  } catch (e) {
    if (e instanceof Oops) return send({ error: e.message }, 400);
    console.error(e);
    return send({ error: "Something went wrong. Try again in a moment." }, 500);
  }
});
