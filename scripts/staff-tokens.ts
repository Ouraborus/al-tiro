/**
 * Issue, list and revoke runtime staff tokens (#191). Run against the deployment database, e.g.
 * from the Render shell where `DATABASE_PATH` points at the persistent disk:
 *
 *   npm run staff:tokens -- issue --store store-katia --label "Guardia turno tarde"
 *   npm run staff:tokens -- list --store store-katia
 *   npm run staff:tokens -- revoke --id staff-token-...
 *
 * The token is printed once on issue and never stored in plaintext; only its SHA-256 digest is
 * persisted. Nothing here logs a token value.
 */
import { StaffToken, staffTokenId, storeId } from '@al-tiro/domain';
import { HashedStaffTokens } from '../apps/api/src/adapters/auth/hashed-staff-tokens.js';
import { openSqliteDatabase } from '../apps/api/src/adapters/persistence/sqlite/sqlite-database.js';
import { SqliteStaffTokenRepository } from '../apps/api/src/adapters/persistence/sqlite/sqlite-repositories.js';
import { SecureIds } from '../apps/api/src/adapters/system/secure-ids.js';
import { SystemClock } from '../apps/api/src/adapters/system/system-clock.js';

interface Options {
  readonly command: 'issue' | 'list' | 'revoke';
  readonly store?: string;
  readonly label?: string;
  readonly id?: string;
}

const usage = (message?: string): never => {
  if (message) console.error(`Error: ${message}`);
  console.error(
    [
      'Usage:',
      '  npm run staff:tokens -- issue --store <storeId> --label "<who>"',
      '  npm run staff:tokens -- list --store <storeId>',
      '  npm run staff:tokens -- revoke --id <staffTokenId>',
      'DATABASE_PATH must point at the deployment database.',
    ].join('\n'),
  );
  process.exit(2);
};

const parse = (argv: readonly string[]): Options => {
  const [command, ...rest] = argv;
  if (command !== 'issue' && command !== 'list' && command !== 'revoke') {
    return usage('the first argument must be issue, list or revoke');
  }
  const options: Record<string, string> = {};
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index]?.replace(/^--/, '');
    const value = rest[index + 1];
    if (!key || value === undefined || !['store', 'label', 'id'].includes(key)) {
      usage(`unknown option ${rest[index] ?? ''}`);
    }
    options[key as 'store' | 'label' | 'id'] = value;
  }
  if (command === 'issue' && (!options['store'] || !options['label'])) {
    usage('issue needs --store and --label');
  }
  if (command === 'list' && !options['store']) usage('list needs --store');
  if (command === 'revoke' && !options['id']) usage('revoke needs --id');
  return {
    command,
    ...(options['store'] === undefined ? {} : { store: options['store'] }),
    ...(options['label'] === undefined ? {} : { label: options['label'] }),
    ...(options['id'] === undefined ? {} : { id: options['id'] }),
  };
};

const path = process.env['DATABASE_PATH']?.trim();
if (!path) usage('DATABASE_PATH is not set');

const db = openSqliteDatabase(path);
const tokens = new SqliteStaffTokenRepository(db);
const secrets = new HashedStaffTokens();
const clock = new SystemClock();
const ids = new SecureIds();

const run = async (options: Options): Promise<void> => {
  if (options.command === 'issue') {
    const issued = await secrets.issue();
    const token = StaffToken.issue({
      id: staffTokenId(ids.next()),
      storeId: storeId(options.store as string),
      label: options.label as string,
      tokenHash: issued.tokenHash,
      now: clock.now(),
    });
    if (!token.ok) usage(`cannot issue the token (${token.error})`);
    await tokens.save(token.value);
    // The only time the secret exists outside the staff member's device.
    console.log(
      JSON.stringify({
        id: token.value.id,
        storeId: token.value.storeId,
        label: token.value.label,
        createdAt: token.value.createdAt.toISOString(),
        token: issued.token,
        note: 'shown once: copy it now, only its hash is stored',
      }),
    );
    return;
  }

  if (options.command === 'list') {
    const list = await tokens.listByStore(storeId(options.store as string));
    console.log(
      JSON.stringify(
        list.map((token) => ({
          id: token.id,
          label: token.label,
          createdAt: token.createdAt.toISOString(),
          lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
          revokedAt: token.revokedAt?.toISOString() ?? null,
        })),
      ),
    );
    return;
  }

  const id = staffTokenId(options.id as string);
  const token = await tokens.findById(id);
  if (!token) usage(`no staff token ${options.id}`);
  const revoked = token.revoke(clock.now());
  await tokens.save(revoked);
  console.log(
    JSON.stringify({
      id: revoked.id,
      label: revoked.label,
      revokedAt: revoked.revokedAt?.toISOString() ?? null,
    }),
  );
};

try {
  await run(parse(process.argv.slice(2)));
} finally {
  db.close();
}
