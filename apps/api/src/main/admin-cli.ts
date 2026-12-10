import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { ScryptPasswordHasher } from '../adapters/crypto/scrypt-password-hasher.js';
import { JsonLogger } from '../adapters/logging/json-logger.js';
import { openSqliteDatabase } from '../adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../adapters/persistence/sqlite/sqlite-repositories.js';
import { SecureIds } from '../adapters/system/secure-ids.js';
import { SystemClock } from '../adapters/system/system-clock.js';
import {
  MIN_PLATFORM_ADMIN_PASSWORD_LENGTH,
  ProvisionPlatformAdmin,
  type ProvisionPlatformAdminError,
} from '../application/use-cases/admin/provision-platform-admin.js';
import { DEMO_ACCOUNT_PASSWORD } from './seed/demo-sales.js';

/**
 * The operator command that creates the one platform admin or resets its password (#359):
 *
 *   node apps/api/dist/main/admin-cli.js admin@al-tiro.mx
 *
 * Run it in the Render shell (or locally against a copy of the database). It opens
 * `DATABASE_PATH`, asks for the password twice without echoing it, and never prints, logs or
 * stores the plaintext. It is a second composition root on purpose: it wires only what this one
 * use case needs, never the HTTP app or the scheduler.
 */

const MESSAGES: Record<ProvisionPlatformAdminError, string> = {
  'invalid-email': 'That is not a valid email address.',
  'weak-password': `The password needs at least ${MIN_PLATFORM_ADMIN_PASSWORD_LENGTH} characters.`,
  'published-password': 'That password was published in the README. Choose another one.',
  'email-belongs-to-another-role':
    'That email already belongs to a buyer, seller or reviewer account. Use another email.',
  'another-admin-exists': 'Another admin account exists. For now the platform has exactly one admin (#359).',
};

/**
 * Asks questions on one terminal interface without echoing the answers. One interface for every
 * question, so piped input (`printf 'a\na\n' | node admin-cli.js …`) is read line by line too.
 */
function hiddenPrompt(): { ask(question: string): Promise<string>; close(): void } {
  let muted = false;
  const output = new Writable({
    write(chunk: Buffer, _encoding, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY === true });
  const lines = rl[Symbol.asyncIterator]();
  return {
    async ask(question: string): Promise<string> {
      muted = false;
      output.write(question);
      muted = true;
      const next = await lines.next();
      muted = false;
      process.stdout.write('\n');
      return next.done === true ? '' : next.value;
    },
    close: () => rl.close(),
  };
}

async function main(): Promise<number> {
  const email = process.argv[2];
  if (!email) {
    process.stderr.write('Usage: node apps/api/dist/main/admin-cli.js <email>\n');
    return 2;
  }
  const databasePath = process.env['DATABASE_PATH'];
  if (!databasePath || databasePath === ':memory:') {
    process.stderr.write('DATABASE_PATH must point at the deployment database file.\n');
    return 2;
  }

  const prompt = hiddenPrompt();
  const password = await prompt.ask(`New password for ${email}: `);
  const confirmation = await prompt.ask('Repeat the password: ');
  prompt.close();
  if (password !== confirmation) {
    process.stderr.write('The passwords do not match. Nothing changed.\n');
    return 1;
  }

  const database = openSqliteDatabase(databasePath);
  try {
    const repos = sqliteRepositories(database);
    const result = await new ProvisionPlatformAdmin({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords: new ScryptPasswordHasher(),
      ids: new SecureIds(),
      clock: new SystemClock(),
      logger: new JsonLogger({ service: 'al-tiro-admin-cli' }),
      publishedPasswords: [DEMO_ACCOUNT_PASSWORD],
    }).execute({ email, password });
    if (!result.ok) {
      process.stderr.write(`${MESSAGES[result.error]} Nothing changed.\n`);
      return 1;
    }
    process.stdout.write(
      result.value.outcome === 'created'
        ? `Admin account created for ${email}. Sign in at /entrar.\n`
        : `Password reset for ${email}; its open sessions were closed. Sign in at /entrar.\n`,
    );
    return 0;
  } finally {
    database.close();
  }
}

process.exitCode = await main();
