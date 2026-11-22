import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

// Supabase's public root certificate (Supabase Root 2021 CA, valid to 2031), from
// Dashboard → Database → SSL Configuration. The server must present a certificate
// signed by it, so nobody on the network can pose as the database.
const CA_PATH = path.resolve(import.meta.dirname, '..', '..', 'supabase', 'prod-ca-2021.crt');

/** Connects to Postgres with SUPABASE_DB_URL, verifying TLS against Supabase's CA. */
export async function connectDb(): Promise<pg.Client> {
  const raw = process.env.SUPABASE_DB_URL;
  if (!raw) {
    throw new Error(
      'SUPABASE_DB_URL is missing. Put the Session pooler connection string from Supabase (Connect button) in .env.local.',
    );
  }
  // Drop any sslmode/sslrootcert in the URL: pg would let them override the TLS settings below.
  const url = new URL(raw);
  for (const k of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) url.searchParams.delete(k);

  const client = new pg.Client({
    connectionString: url.toString(),
    ssl: { ca: readFileSync(CA_PATH, 'utf8'), rejectUnauthorized: true },
  });
  try {
    await client.connect();
  } catch (err) {
    const msg = (err as Error).message;
    if (/certificate|self.signed|unable to verify/i.test(msg)) {
      throw new Error(
        `The database's TLS certificate didn't verify against supabase/prod-ca-2021.crt (${msg}). ` +
          'Download the current certificate from Dashboard → Database → SSL Configuration and replace that file.',
        { cause: err },
      );
    }
    throw err;
  }
  return client;
}
