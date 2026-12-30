// Supabase Edge Function: the only thing the phone app talks to.
import { createClient } from "npm:@supabase/supabase-js@2";
import { makeService, Oops } from "./service.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ok = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };

const store = {
  getGame: async (id: string) => ok(await db.from("games").select("*").eq("id", id).maybeSingle()),
  insertGame: async (g: Record<string, unknown>) => ok(await db.from("games").upsert(g, { onConflict: "id", ignoreDuplicates: true })),
  saveGame: async (g: Record<string, unknown>) => ok(await db.from("games").update({ info: g.info, props: g.props, kickoff: g.kickoff, updated_at: g.updated_at, final: g.final }).eq("id", g.id)),
  claim: async (id: string, before: string, at: string) => (ok(await db.from("games").update({ claimed_at: at }).eq("id", id).lte("claimed_at", before).select("id")) as unknown[]).length > 0,
  // Only games somebody has a card for.
  active: async (until: string) => ok(await db.from("games").select("*,cards!inner(id)").eq("final", false).lte("kickoff", until)),
  cards: async (id: string) => (ok(await db.from("cards").select("id,squares,joined_at,people(name,name_key)").eq("game_id", id)) as any[]).map((c) => ({ id: c.id, squares: c.squares, joined_at: c.joined_at, name: c.people.name, key: c.people.name_key })),
  setCard: async (id: number, patch: Record<string, unknown>) => ok(await db.from("cards").update(patch).eq("id", id)),
  addCard: async (game: string, name: string, key: string, squares: string[], at: string) => {
    ok(await db.from("people").upsert({ name, name_key: key }, { onConflict: "name_key", ignoreDuplicates: true }));
    const p = ok(await db.from("people").select("id").eq("name_key", key).single()) as { id: string };
    ok(await db.from("cards").upsert({ game_id: game, person_id: p.id, squares, joined_at: at }, { onConflict: "game_id,person_id", ignoreDuplicates: true }));
  },
};
// ESPN refuses requests from edge function servers, so the database fetches for us (see espn_get).
const espn = async (path: string) => JSON.parse(ok(await db.rpc("espn_get", { path })) as string);
const svc = makeService({ store, espn });

const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  const send = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });
  try {
    const b = await req.json().catch(() => ({}));
    switch (b.action) {
      case "games": return send({ games: await svc.games() });
      case "join": return send(await svc.join(b.game, b.name));
      case "state": return send(await svc.state(b.game, b.name, !!b.full));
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
