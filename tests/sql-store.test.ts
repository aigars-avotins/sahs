import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { emptyState } from "../src/lib/chess/coordinator.server";
import { SqlStateStore, type SqlLike } from "../src/lib/chess/sql-store";

function sqlite() {
  const db = new DatabaseSync(":memory:");
  const writes: string[] = [];
  const sql: SqlLike = {
    exec(query, ...bindings) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) return { toArray: () => statement.all(...bindings) as Record<string, unknown>[] };
      if (/^\s*(INSERT|DELETE)/i.test(query)) writes.push(query.split(" ")[0] + ":" + String(bindings[0]));
      statement.run(...bindings);
      return { toArray: () => [] };
    },
  };
  return { db, sql, writes };
}

test("entries are stored one per row and only changed rows are rewritten", async () => {
  const { sql, writes } = sqlite();
  const store = new SqlStateStore(sql);
  const state = emptyState();
  state.entries = { "card:1": { at: 1, value: { a: 1 } }, "meta:1": { at: 1, value: "m" } };
  await store.write(state);
  writes.length = 0;
  state.entries["card:1"] = { at: 2, value: { a: 2 } };
  delete state.entries["meta:1"];
  await store.write(state);
  assert.deepEqual(writes.filter((w) => !w.startsWith("INSERT:{")), ["INSERT:card:1", "DELETE:meta:1"]);
  const back = await new SqlStateStore(sql).read();
  assert.deepEqual(back?.entries, { "card:1": { at: 2, value: { a: 2 } } });
});
