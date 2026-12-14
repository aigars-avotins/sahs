import { DurableObject } from "cloudflare:workers";
import { morningWake, shouldWatch } from "./lib/chess/alerts";
import { ACTIVE_TTL, MINUTE, SourceCoordinator, type SourceContext } from "./lib/chess/coordinator.server";
import { scrapeDossier } from "./lib/chess/scrape.server";
import { SqlStateStore } from "./lib/chess/sql-store";
import type { LoadResult } from "./lib/chess/types";
import { PushCenter } from "./lib/push/center";

/** How long a visitor waits for a due refresh before getting the last good data. */
const QUICK_WAIT = 10_000;

type Success = Extract<LoadResult, { ok: true }>;

/** All Worker instances use this one named object, including after eviction. */
export class ChessCache extends DurableObject {
  private coordinator: SourceCoordinator;
  private push: PushCenter;
  private sending: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.coordinator = new SourceCoordinator(new SqlStateStore(ctx.storage.sql, (run) => ctx.storage.transactionSync(run)));
    this.push = new PushCenter(ctx.storage.sql);
  }

  /** A refresh, then its new pairings to subscribed phones; sending does not hold up the new data. */
  private job = async (context: SourceContext): Promise<Success> => {
    const result = await scrapeDossier(context);
    this.sending = this.sending
      .then(() => this.push.announce(result.dossier))
      .catch((error) => console.warn(JSON.stringify({ event: "push", error: error instanceof Error ? error.message : String(error) })));
    return result;
  };

  async fetch(): Promise<Response> {
    return Response.json(await this.visit(), { headers: { "Cache-Control": "no-store" } });
  }

  private async visit(): Promise<LoadResult> {
    const result = await this.coordinator.load(this.job, QUICK_WAIT);
    if (this.coordinator.busy) {
      // A refresh still running: the alarm finishes it even if this object is evicted first;
      // the shared guard still applies. Once it ends, the alarm is planned again from its result.
      // Taken before the await: the refresh may end meanwhile, and then there is no result to wait for.
      const done = this.coordinator.settled();
      await this.ctx.storage.setAlarm(Date.now() + 2 * MINUTE);
      void done.then((outcome) => this.plan(outcome)).catch(() => undefined);
    } else {
      await this.plan(result);
    }
    return result;
  }

  async alarm(): Promise<void> {
    await this.plan(await this.coordinator.load(this.job));
  }

  /**
   * Visits start refreshes; nothing polls without them, with one exception: while a tournament is
   * on and at least one phone is subscribed to pairing notifications, the alarm wakes this object
   * when the coordinator next allows a check (its usual 30 s / 10 min policy), so a pairing still
   * reaches a phone whose page is closed. Before a tournament day it wakes at 07:00 that morning.
   * Otherwise no alarm.
   */
  private async plan(result: LoadResult) {
    const subscribed = result.ok && this.push.count() > 0;
    const wake = subscribed ? morningWake(result.dossier, Date.now()) : null;
    if (subscribed && shouldWatch(result.dossier)) {
      const due = Date.parse(result.dossier.nextCheckAt);
      await this.ctx.storage.setAlarm(Math.max(Number.isFinite(due) ? due : 0, Date.now() + ACTIVE_TTL) + 1000);
    } else if (wake != null) {
      // A tournament starts today or tomorrow: wake up at 07:00 that morning even if nobody visits,
      // so the morning note and the round-1 pairing still reach phones whose page is closed.
      await this.ctx.storage.setAlarm(wake);
    } else if ((await this.ctx.storage.getAlarm()) != null) {
      await this.ctx.storage.deleteAlarm();
    }
  }

  // RPC from the Worker's /push/ routes (src/lib/push/routes.ts).

  async pushKey(): Promise<string> {
    return this.push.publicKey();
  }

  async subscribe(input: unknown): Promise<"ok" | "invalid" | "busy"> {
    const outcome = this.push.subscribe(input);
    // The first subscriber during a tournament starts the watch now, not at the next visit.
    if (outcome === "ok") await this.visit();
    return outcome;
  }

  async unsubscribe(endpoint: string): Promise<void> {
    this.push.unsubscribe(endpoint);
  }
}
