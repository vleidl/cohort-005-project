import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type * as schema from "./schema";

// The database types every service takes first, so tests can hand in an
// in-memory database. Type-only, so importing it pulls nothing into a bundle.

/** The database. */
export type Db = BetterSQLite3Database<typeof schema>;

/** A transaction opened with `db.transaction(...)`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Either one: for reads and writes that can run inside or outside a transaction. */
export type Queryable = Db | Tx;
