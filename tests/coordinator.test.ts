import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIVE_TTL, FINISH_TTL, HISTORY_TTL, LIVE_RETRY_MAX, POLICY, QUIET_TTL, SEARCH_TTL, REQUEST_GAP, SourceCoordinator, refreshInterval, type CacheState, type SourceContext } from "../src/lib/chess/coordinator.server";
import { dossier } from "./helpers";
import type { LoadResult } from "../src/lib/chess/types";

type Success = Extract<LoadResult,{ok:true}>;
function harness() {
  let clock = new Date("2026-10-24T09:00:00Z").getTime(); let saved: CacheState | undefined;
  const times: number[] = []; const statuses: Array<[number, Record<string,string>]> = [];
  const store = { read: async () => saved ? structuredClone(saved) : undefined, write: async (s: CacheState) => { saved = structuredClone(s); } };
  const fetcher = (async () => { times.push(clock); const [status,headers] = statuses.shift() || [200,{}]; return new Response("ok", {status,headers}); }) as typeof fetch;
  const create = () => new SourceCoordinator(store,fetcher,() => clock,async ms => { clock += ms; });
  const job = async (source: SourceContext): Promise<Success> => {
    await source.memo("search", SEARCH_TTL, async () => { await source.request("https://chess-results.com/search"); return [1]; });
    await source.memo("card:1", ACTIVE_TTL, async () => { await source.request("https://chess-results.com/card"); return 1; });
    await source.memo("meta:1", HISTORY_TTL, async () => { await source.request("https://chess-results.com/history"); return 2; });
    return {ok:true,dossier:dossier(),stale:false,warning:null};
  };
  return {create,job,times,statuses,advance:(ms:number)=>{clock+=ms;},state:()=>saved,setState:(state:CacheState)=>{saved=state;}};
}
test("many visitors share one job; manual/automatic loads cannot bypass cooldown", async () => {
  const h=harness(); const c=h.create(); const results=await Promise.all(Array.from({length:20},()=>c.load(h.job)));
  assert.equal(h.times.length,3); assert.ok(results.every(r=>r.ok));
  await c.load(h.job); assert.equal(h.times.length,3);
  assert.ok(h.times.slice(1).every((t,i)=>t-h.times[i]>=REQUEST_GAP));
});
test("restart retains gate and archived/search entries; active refresh fetches only one card",async()=>{
  const h=harness(); await h.create().load(h.job); await h.create().load(h.job); assert.equal(h.times.length,3);
  h.advance(ACTIVE_TTL+1); await h.create().load(h.job); assert.equal(h.times.length,4);
});
test("429 aborts the batch, honors Retry-After, keeps last good snapshot and survives restart", async()=>{
  const h=harness(); await h.create().load(h.job); h.advance(ACTIVE_TTL+1);h.statuses.push([429,{'Retry-After':'7200'}]);
  const result=await h.create().load(h.job); assert.equal(result.ok && result.stale,true);assert.equal(h.times.length,4);
  h.advance(60*60_000); await h.create().load(h.job); assert.equal(h.times.length,4);
  assert.ok(h.state()!.failures>0);
});
test("HTTP-date Retry-After and forbidden redirects are respected",async()=>{
  const h=harness(); h.statuses.push([503,{'Retry-After':'Sat, 24 Oct 2026 12:00:00 GMT'}]);
  const result=await h.create().load(h.job);assert.equal(result.ok,false);assert.ok(h.state()!.nextAllowedAt>=Date.parse('2026-10-24T12:00:00Z'));
  const second=harness();const denied=await second.create().load(async source=>{await source.request('https://evil.example/');return {ok:true,dossier:dossier(),stale:false,warning:null};});assert.equal(denied.ok,false);assert.equal(second.times.length,0);
});
test("invalid parsed pages never replace persistent good data; failed cold starts do not loop",async()=>{
  const h=harness();await h.create().load(h.job);h.advance(ACTIVE_TTL+1);
  const bad=await h.create().load(async source=>{await source.memo('card:1',ACTIVE_TTL,async()=>{throw Error('changed HTML');});throw Error('unreachable');});
  assert.equal(bad.ok && bad.stale,true);assert.equal(h.state()!.entries['card:1'].value,1);
  const cold=harness();cold.statuses.push([403,{}]);await cold.create().load(cold.job);await cold.create().load(cold.job);assert.equal(cold.times.length,1);
});
test("idle history does not cause minute-by-minute source polling",async()=>{
  const h=harness();const idle=async(source:SourceContext):Promise<Success>=>{
    await source.request('https://chess-results.com/history');const data=dossier();data.tournaments.forEach(t=>{t.startDate='2025-01-01';t.endDate='2025-01-01';});return {ok:true,dossier:data,stale:false,warning:null};
  };
  await h.create().load(idle);h.advance(ACTIVE_TTL+1);await h.create().load(idle);assert.equal(h.times.length,1);
  h.advance(SEARCH_TTL);await h.create().load(idle);assert.equal(h.times.length,2);
});
test("active source checks run every 30 seconds, independently of visitors",async()=>{
  assert.equal(ACTIVE_TTL,30_000);const h=harness();await h.create().load(h.job);h.advance(29_000);await h.create().load(h.job);assert.equal(h.times.length,3);h.advance(1_001);await h.create().load(h.job);assert.equal(h.times.length,4);
});
test("first failure retries after one minute and retains the cause through restart",async()=>{
  const h=harness();h.statuses.push([500,{}]);const failed=await h.create().load(h.job);assert.equal(failed.ok,false);
  const cached=await h.create().load(h.job);assert.equal(cached.ok,false);assert.match(!cached.ok ? cached.error : '',/500/);
  assert.equal(h.times.length,1);h.advance(60_001);const recovered=await h.create().load(h.job);assert.equal(recovered.ok,true);
});
test("legacy first-error guard is shortened, but an old long block is preserved",async()=>{
  const h=harness();h.setState({version:2,entries:{},failures:1,nextRequestAt:Date.parse('2026-10-24T09:00:02Z'),nextAllowedAt:Date.parse('2026-10-24T09:15:00Z')});
  await h.create().load(h.job);assert.equal(h.times.length,0);h.advance(60_001);await h.create().load(h.job);assert.equal(h.times.length,3);
  const blocked=harness();blocked.setState({version:2,entries:{},failures:1,nextRequestAt:Date.parse('2026-10-24T09:00:02Z'),nextAllowedAt:Date.parse('2026-10-24T10:00:00Z')});blocked.advance(60_001);await blocked.create().load(blocked.job);assert.equal(blocked.times.length,0);
});
test("default fetch retains the Workers global receiver",async(context)=>{
  const original=globalThis.fetch;
  context.mock.method(globalThis,'fetch',function(this:unknown){
    assert.equal(this,globalThis,'native Workers fetch requires its global receiver');
    return Promise.resolve(new Response('mocked'));
  });
  try {
    const coordinator=new SourceCoordinator({read:async()=>undefined,write:async()=>{}});
    const result=await coordinator.load(async source=>{await source.request('https://chess-results.com/binding-check');return {ok:true,dossier:dossier(),stale:false,warning:null};});
    assert.equal(result.ok,true,!result.ok ? result.error : '');
  } finally {globalThis.fetch=original;}
});
test("a deployment repairs a cached local invocation error without discarding pages",async()=>{
  const h=harness();h.setState({version:2,policy:1,entries:{keep:{at:0,value:'saved'}},failures:3,lastError:'Illegal invocation: function called with incorrect `this` reference.',nextRequestAt:0,nextAllowedAt:Date.parse('2026-10-24T10:00:00Z')});
  const result=await h.create().load(h.job);assert.equal(result.ok,true);assert.equal(h.state()!.entries.keep.value,'saved');
  const blocked=harness();blocked.setState({version:2,policy:1,entries:{},failures:3,lastError:'Illegal invocation: previous failure',retryAfterUntil:Date.parse('2026-10-24T10:00:00Z'),nextRequestAt:0,nextAllowedAt:Date.parse('2026-10-24T10:00:00Z')});
  await blocked.create().load(blocked.job);assert.equal(blocked.times.length,0);
});
test("a slow refresh answers with the last good snapshot and still lands for the next visitor", async () => {
  const h = harness(); await h.create().load(h.job); h.advance(ACTIVE_TTL + 1);
  const c = h.create();
  const quick = await c.load(h.job, 5_000);
  assert.equal(quick.ok, true);
  await c.load(h.job); // the refresh that kept running
  assert.equal(h.times.length, 4); assert.equal(c.busy, false);
});
test("the first ever load waits even with a short wait budget", async () => {
  const h = harness(); const result = await h.create().load(h.job, 1);
  assert.equal(result.ok, true); assert.equal(h.times.length, 3);
});
test("a snapshot built by older code is rebuilt on the next visit from cached pages", async () => {
  const h = harness(); await h.create().load(h.job);
  const state = h.state()!; state.policy = POLICY - 1; h.setState(state);
  const before = h.times.length; let rebuilt = 0;
  await h.create().load(async (source) => { rebuilt += 1; return h.job(source); });
  assert.equal(rebuilt, 1, "the old snapshot must be rebuilt");
  assert.equal(h.state()!.policy, POLICY); assert.equal(h.times.length, before); // memo entries were still fresh
});

test("live refresh slows down at night and between game days, and checks hourly after the end", () => {
  const live = dossier(); // the fixture tournament runs on 2026-10-24
  const noon = Date.parse("2026-10-24T09:00:00Z"); // 12:00 in Riga
  assert.equal(refreshInterval(live, noon), ACTIVE_TTL);
  assert.equal(refreshInterval(live, Date.parse("2026-10-24T21:30:00Z")), QUIET_TTL, "00:30 in Riga");
  assert.equal(refreshInterval(live, Date.parse("2026-10-24T04:30:00Z")), ACTIVE_TTL, "07:30 in Riga");
  const between = dossier();
  between.tournaments[0].nextGame = { round: 5, board: 3, color: "white", opponent: "Bērziņš, Jānis", opponentTitle: "", opponentRating: null, opponentFed: "LAT", opponentPoints: 2, url: "", startsAt: "10:00", startsOn: "2026-10-25" };
  assert.equal(refreshInterval(between, noon), QUIET_TTL, "the next round is tomorrow");
  const ended = dossier(); ended.today = "2026-10-26";
  assert.equal(refreshInterval(ended, noon), FINISH_TTL, "late results in the first days after the end");
  const old = dossier(); old.today = "2026-11-20";
  assert.equal(refreshInterval(old, noon), SEARCH_TTL);
});

test("a plain failure during a live tournament retries within two minutes; a refusal keeps its hold", async () => {
  const h = harness(); await h.create().load(h.job);
  for (let i = 0; i < 6; i++) { h.advance(LIVE_RETRY_MAX + 1); h.statuses.push([500, {}]); await h.create().load(h.job); }
  const state = h.state()!;
  assert.equal(state.failures, 6);
  assert.ok(state.nextAllowedAt - (h.times.at(-1) ?? 0) <= LIVE_RETRY_MAX + REQUEST_GAP, "backoff is capped while live");
  h.advance(LIVE_RETRY_MAX + 1); h.statuses.push([429, {}]); await h.create().load(h.job);
  assert.ok(h.state()!.nextAllowedAt - (h.times.at(-1) ?? 0) > LIVE_RETRY_MAX + REQUEST_GAP, "a 429 is not shortened");
});

test("pairing pages and markers of tournaments that are no longer running are dropped", async () => {
  const h = harness();
  const job = async (source: SourceContext): Promise<Success> => {
    for (const key of ["round:1466293:5", "standings:1466293", "seen:1466293:5:30"]) await source.memo(key, HISTORY_TTL, async () => 1);
    const result = await h.job(source);
    const id = result.dossier.tournaments[0].id;
    await source.memo(`round:${id}:7`, HISTORY_TTL, async () => 1);
    result.dossier.tournaments.push({ ...result.dossier.tournaments[0], id: "1466293", startDate: "2026-09-01", endDate: "2026-09-01" });
    return result;
  };
  await h.create().load(job);
  const keys = Object.keys(h.state()!.entries);
  assert.ok(!keys.some((key) => key.includes("1466293")), keys.join(","));
  assert.ok(keys.some((key) => key.startsWith("round:") && !key.includes("1466293")), "the live tournament keeps its page");
});

test("a quick answer does not leave the wait timer running", async () => {
  const h = harness(); await h.create().load(h.job);
  let aborted = false;
  const c = new SourceCoordinator({ read: async () => structuredClone(h.state()), write: async () => {} }, (async () => new Response("ok")) as typeof fetch, Date.now, (_ms, signal) => new Promise<void>((resolve) => { if (!signal) return resolve(); signal.addEventListener("abort", () => { aborted = true; resolve(); }); }));
  const result = await c.load(h.job, 10_000);
  assert.equal(result.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(aborted, true, "the timer is cancelled once the refresh has answered");
});

test("upcoming candidates' pages are kept for a day even when not shown; superseded keys go", async () => {
  const h = harness();
  const job = async (source: SourceContext): Promise<Success> => {
    await source.memo("meta:v2:999", HISTORY_TTL, async () => null);
    await source.memo("meta:shown:1", HISTORY_TTL, async () => 1);
    return h.job(source);
  };
  await h.create().load(job);
  assert.ok("meta:v2:999" in h.state()!.entries, "a fresh unshown candidate stays cached");
  assert.ok(!("meta:shown:1" in h.state()!.entries), "the old meta key is dropped");
  h.advance(25 * 60 * 60_000);
  await h.create().load(h.job);
  assert.ok(!("meta:v2:999" in h.state()!.entries), "after a day it goes");
});
