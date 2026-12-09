// Asks for the Supabase connection string and database password, tests the connection,
// and writes DATABASE_URL into .env. Run from the project root:  npm run setup:db
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env');

// One reader for every question, so piped input and pasted text are not lost between prompts.
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
let muted = false;
const write = rl._writeToOutput?.bind(rl);
rl._writeToOutput = (s) => {
  if (!muted && write) write(s);
};

// Lines are queued, so text pasted (or piped) faster than the prompts appear is not lost.
const pending = [];
const waiting = [];
rl.on('line', (l) => (waiting.length ? waiting.shift()(l) : pending.push(l)));
rl.on('close', () => waiting.splice(0).forEach((w) => w('')));

function ask(question, { hidden = false } = {}) {
  process.stdout.write(question);
  muted = hidden;
  return new Promise((resolve) => {
    const take = (l) => {
      muted = false;
      if (hidden) process.stdout.write('\n');
      resolve(String(l).trim());
    };
    if (pending.length) take(pending.shift());
    else waiting.push(take);
  });
}

/** The project id from SUPABASE_URL in .env (https://<ref>.supabase.co). */
function projectRef() {
  if (!fs.existsSync(envPath)) return null;
  const m = fs.readFileSync(envPath, 'utf8').match(/^SUPABASE_URL=\s*"?https:\/\/([a-z0-9]+)\.supabase\.co/m);
  return m ? m[1] : null;
}

const REGIONS = ['ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2', 'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'eu-central-1', 'eu-central-2', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-north-1', 'ca-central-1', 'sa-east-1', 'me-central-1'];

/**
 * Finds the pooler that serves this project without knowing the password: the right pooler answers
 * "password authentication failed", every other one answers "tenant/user not found".
 */
async function findPooler(ref) {
  const hosts = ['aws-0', 'aws-1'].flatMap((p) => REGIONS.map((r) => `${p}-${r}.pooler.supabase.com`));
  const found = await Promise.all(
    hosts.map(async (host) => {
      const c = new pg.Client({ host, port: 6543, user: `postgres.${ref}`, password: 'probe-not-a-password', database: 'postgres', ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
      try {
        await c.connect();
        await c.end();
        return host;
      } catch (e) {
        return /password authentication failed/i.test(String(e.message)) ? host : null;
      }
    }),
  );
  return found.find(Boolean) ?? null;
}

async function main() {
  if (process.argv.includes('--if-missing')) {
    const env = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    const current = (env.match(/^DATABASE_URL=(.*)$/m)?.[1] ?? '').replace(/\s+#.*$/, '').trim();
    if (current && !current.includes('YOUR-PASSWORD')) return; // already set up: "npm run dev" goes straight on
    console.log('\nDATABASE_URL is not set yet. One-time setup before the app starts.');
  }
  console.log('\nSupabase database setup');
  let raw = '';
  const ref = projectRef();
  if (ref) {
    process.stdout.write(`Project ${ref}: finding its database address... `);
    const host = await findPooler(ref);
    if (host) {
      console.log(`found (${host})`);
      raw = `postgresql://postgres.${ref}:[YOUR-PASSWORD]@${host}:6543/postgres`;
    } else console.log('not found automatically.');
  }
  if (!raw) {
    console.log('1. Supabase Dashboard > your project > Connect (top bar)');
    console.log('2. Copy the "Transaction pooler" connection string (port 6543)\n');
    raw = (await ask('Paste the connection string: ')).replace(/^["']|["']$/g, '');
  }
  let url;
  try {
    url = new URL(raw.replace('[YOUR-PASSWORD]', 'PLACEHOLDER'));
  } catch {
    throw new Error('That is not a connection string. It should start with postgresql://');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error('It should start with postgresql://');
  if (!/\.supabase\.(co|com)$/i.test(url.hostname)) throw new Error(`Host "${url.hostname}" is not Supabase. Copy it from Supabase > Connect.`);
  if (url.port !== '6543') console.log(`  Note: port is ${url.port || '5432'}; the Transaction pooler (6543) is recommended for the app.`);

  // The app's own login password is a common mix-up; recognise it and say so.
  const envText = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const appPassword = (envText.match(/^SEED_ADMIN_PASSWORD=\s*"?([^"\n]*)"?/m)?.[1] ?? '').trim();
  console.log('\nEnter the Supabase DATABASE password: Supabase > Project Settings > Database.');
  console.log('(Not the app login password, and not the service role key.)');

  let finalUrl = '';
  for (let attempt = 1; attempt <= 3 && !finalUrl; attempt++) {
    const password = await ask(`Database password${attempt > 1 ? ` (try ${attempt} of 3)` : ''}: `, { hidden: true });
    if (!password) {
      console.log('  Nothing entered.');
      continue;
    }
    if (appPassword && password === appPassword) {
      console.log('  That is the Leadsmatics login password (SEED_ADMIN_PASSWORD), not the Supabase database password.');
      continue;
    }
    if (password.startsWith('eyJ') || password.startsWith('sb_')) {
      console.log('  That looks like an API key. The database password is a different value (Project Settings > Database).');
      continue;
    }
    url.password = encodeURIComponent(password); // handles @ # / : % in the password
    process.stdout.write('  Testing the connection to Supabase... ');
    const client = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
    try {
      await client.connect();
      const r = await client.query("select count(*)::int as n from pg_tables where schemaname = 'public'");
      await client.end();
      console.log(`OK (${r.rows[0].n} tables found)`);
      finalUrl = url.toString();
    } catch (e) {
      console.log('FAILED');
      const msg = String(e.message || e);
      if (/password authentication failed/i.test(msg)) console.log('  Supabase says this password is wrong.');
      else if (/tenant.*not found/i.test(msg)) throw new Error('Supabase cannot find this project on that pooler address. Copy the string from Supabase > Connect.');
      else throw new Error(msg);
    }
  }
  if (!finalUrl) {
    throw new Error('No working password. Set a new one: Supabase > Project Settings > Database > Reset database password > Generate a password > Copy. Then run "npm run setup:db" and paste it.');
  }

  let env = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const line = `DATABASE_URL=${finalUrl}`;
  env = /^DATABASE_URL=.*$/m.test(env) ? env.replace(/^DATABASE_URL=.*$/m, () => line) : `${line}\n${env}`;
  fs.writeFileSync(envPath, env);
  console.log('Saved DATABASE_URL in .env\n');
  if (process.argv.includes('--if-missing')) {
    // First run from "npm run dev": create the tables (skips existing) and the first admin, then dev continues.
    console.log('Setting up the database and the admin user...\n');
    const r = spawnSync('npm run supabase:setup', { cwd: root, stdio: 'inherit', shell: true });
    if (r.status !== 0) throw new Error('Database setup failed (see above).');
    console.log('\nDone. Starting the app...\n');
  } else {
    console.log('Next:  npm run supabase:setup   (creates the admin user)');
    console.log('Then:  npm run dev\n');
  }
}

main()
  .then(() => rl.close())
  .catch((e) => {
    rl.close();
    console.error(`\nError: ${e.message}\n`);
    process.exit(1);
  });
