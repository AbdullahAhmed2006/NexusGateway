import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { localDataPath, localMode } from "./settings";

export type Sql = {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
};

type Database = Sql & {
  transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
};

declare global {
  var nexusDatabase: Promise<Database> | undefined;
}

async function connect(): Promise<Database> {
  if (localMode) {
    await mkdir(localDataPath(), { recursive: true });
    const pg = new PGlite(localDataPath("postgres"));
    const migrations = join(process.cwd(), "supabase", "migrations");
    await pg.exec(await readFile(join(migrations, "202612090001_nexus_workspace.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612090003_routing_release.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612280001_email_otp.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612280002_document_removal_preview.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612280003_document_chunks.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612280004_memory_foundation.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612280005_document_chunk_embeddings.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612280006_memory_checkpoints.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612280007_token_usage.sql"), "utf8"));
    await pg.exec(await readFile(join(migrations, "202612290008_usage_retention.sql"), "utf8"));
    return {
      query: async <T>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows,
      transaction: (work) => pg.transaction((tx) => work({
        query: async <T>(text: string, params?: unknown[]) => (await tx.query<T>(text, params)).rows,
      })),
    };
  }

  const connection = process.env.DATABASE_URL;
  if (!connection) throw new Error("Hosted PostgreSQL is unavailable.");
  const url = new URL(connection);
  // Keep TLS configuration in the driver, independent of query-string defaults.
  for (const option of ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert"]) {
    url.searchParams.delete(option);
  }
  const pool = new Pool({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true, ca: process.env.NEXUS_DATABASE_CA?.replace(/\\n/g, "\n") },
    max: 8,
    connectionTimeoutMillis: 5000,
  });

  return {
    query: async <T>(text: string, params?: unknown[]) => (await pool.query(text, params)).rows as T[],
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work({
          query: async <T>(text: string, params?: unknown[]) => (await client.query(text, params)).rows as T[],
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

export function database() {
  globalThis.nexusDatabase ??= connect().catch((error) => {
    globalThis.nexusDatabase = undefined;
    throw error;
  });
  return globalThis.nexusDatabase;
}

export async function forOwner<T>(ownerId: string, work: (sql: Sql) => Promise<T>) {
  const db = await database();
  return db.transaction(async (sql) => {
    await sql.query("SET LOCAL ROLE nexus_owner");
    await sql.query("SELECT set_config('nexus.owner_id', $1, true)", [ownerId]);
    return work(sql);
  });
}
