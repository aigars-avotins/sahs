import { DurableObject } from "cloudflare:workers";
import { morningWake, shouldWatch } from "./lib/chess/alerts";
import { ACTIVE_TTL, MINUTE, SourceCoordinator, incomplete, type SourceContext } from "./lib/chess/coordinator.server";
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
   * Visits start refreshes; nothing polls without them unless a phone is subscribed. Then the alarm
   * wakes this object every morning at 07:00, and while a tournament is on whenever the coordinator
   * next allows a check (its usual 30 s / 10 min policy), so messages reach phones whose page is
   * closed. The morning look does not depend on what is known: the last visit may be days old.
   */
  private async plan(result: LoadResult) {
    if (this.push.count() === 0) {
      if ((await this.ctx.storage.getAlarm()) != null) await this.ctx.storage.deleteAlarm();
      return;
    }
    const due = Date.parse((result.ok ? result.dossier.nextCheckAt : result.nextCheckAt) ?? "");
    const soonest = Math.max(Number.isFinite(due) ? due : 0, Date.now() + ACTIVE_TTL) + 1000;
    // A check that failed or could not read everything does not say what the day brings: it is
    // repeated when it is due, like during a tournament.
    const watch = !result.ok || result.stale || incomplete(result.dossier) || shouldWatch(result.dossier);
    const morning = watch ? null : morningWake(result.dossier.today, Date.now());
    await this.ctx.storage.setAlarm(Math.max(soonest, morning ?? 0));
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
