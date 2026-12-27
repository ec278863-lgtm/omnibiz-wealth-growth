import { PoolClient } from 'pg';
import { query, withTransaction } from '../../db/client';
import { config } from '../../config';
import { randomToken, sha256 } from '../../utils/crypto';
import { hashPassword, verifyPassword } from './passwords';

export interface User { id: string; email: string; roles: string[]; isDemo: boolean }

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
const toUser = (r: any): User => ({ id: r.id, email: r.email, roles: r.roles, isDemo: r.is_demo });
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
// Used so an unknown email takes as long to reject as a wrong password.
const dummyHash = hashPassword('not-a-real-password');

async function newRecoveryCodes(client: PoolClient, userId: string): Promise<string[]> {
  const codes = Array.from({ length: 8 }, () => randomToken(10).match(/.{5}/g)!.join('-'));
  await client.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
  for (const code of codes) {
    await client.query('INSERT INTO recovery_codes (user_id, code_hash) VALUES ($1,$2)', [userId, sha256(code)]);
  }
  return codes;
}

export async function createSession(userId: string): Promise<string> {
  const token = randomToken(32);
  await query('DELETE FROM sessions WHERE user_id = $1 AND expires_at < NOW()', [userId]);
  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1,$2, NOW() + make_interval(hours => $3))`,
    [sha256(token), userId, config.session.maxHours]
  );
  return token;
}

/** Returns the signed-in user, or null if the session is unknown, expired or idle too long. */
export async function userForSession(token: string): Promise<User | null> {
  const res = await query(
    `UPDATE sessions s SET last_seen_at = NOW() FROM users u
     WHERE s.token_hash = $1 AND u.id = s.user_id AND s.expires_at > NOW()
       AND s.last_seen_at > NOW() - make_interval(hours => $2)
       AND (NOT u.is_demo OR $3::boolean)
     RETURNING u.id, u.email, u.roles, u.is_demo`,
    [sha256(token), config.session.idleHours, config.allowMockPayments]
  );
  return res.rows[0] ? toUser(res.rows[0]) : null;
}

export async function endSession(token: string) {
  await query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
}

export async function register(email: string, password: string, seller: boolean) {
  const hash = await hashPassword(password);
  try {
    return await withTransaction(async (client) => {
      const res = await client.query(
        'INSERT INTO users (email, password_hash, roles) VALUES ($1,$2,$3) RETURNING *',
        [email.toLowerCase(), hash, seller ? ['buyer', 'seller'] : ['buyer']]
      );
      const user = toUser(res.rows[0]);
      return { user, recoveryCodes: await newRecoveryCodes(client, user.id) };
    });
  } catch (e: any) {
    if (e.code === '23505') throw fail(409, 'An account with this email already exists');
    throw e;
  }
}

/**
 * Counts a password attempt before the password is checked, in one statement, so guesses
 * sent at the same moment cannot slip past the lock. Returns no row while locked.
 */
function countAttempt(who: 'lower(email) = lower($1)' | 'id = $1', value: string) {
  return query(
    `UPDATE users SET
       failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END,
       locked_until = CASE WHEN failed_logins + 1 >= $2 THEN NOW() + make_interval(mins => $3) END
     WHERE ${who} AND NOT is_demo AND (locked_until IS NULL OR locked_until <= NOW())
     RETURNING *`,
    [value, MAX_FAILURES, LOCK_MINUTES]
  );
}

export async function login(email: string, password: string): Promise<User> {
  const res = await countAttempt('lower(email) = lower($1)', email);
  const row = res.rows[0];
  const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash));
  if (!row) {
    const locked = await query('SELECT 1 FROM users WHERE lower(email) = lower($1) AND NOT is_demo AND locked_until > NOW()', [email]);
    if (locked.rowCount) throw fail(429, 'Too many failed sign-ins. Try again later or use a recovery code.');
  }
  if (!row || !ok) throw fail(401, 'Wrong email or password');
  await query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [row.id]);
  return toUser(row);
}

/** Sets a new password, signs out every device and issues fresh recovery codes. */
async function replacePassword(client: PoolClient, userId: string, password: string) {
  await client.query(
    'UPDATE users SET password_hash = $1, failed_logins = 0, locked_until = NULL, updated_at = NOW() WHERE id = $2',
    [await hashPassword(password), userId]
  );
  await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  return newRecoveryCodes(client, userId);
}

export async function recover(email: string, code: string, newPassword: string) {
  return withTransaction(async (client) => {
    // Marking the code used in the same statement stops it being spent twice.
    const res = await client.query(
      `UPDATE recovery_codes r SET used_at = NOW() FROM users u
       WHERE u.id = r.user_id AND lower(u.email) = lower($1) AND NOT u.is_demo
         AND r.code_hash = $2 AND r.used_at IS NULL
       RETURNING u.id`,
      [email, sha256(code.trim().toLowerCase())]
    );
    if (!res.rows[0]) throw fail(401, 'Wrong email or recovery code');
    return { recoveryCodes: await replacePassword(client, res.rows[0].id, newPassword) };
  });
}

export async function changePassword(userId: string, current: string, next: string) {
  // Guesses here count toward the same lock as guesses at sign-in.
  const res = await countAttempt('id = $1', userId);
  if (!res.rows[0]) {
    const locked = await query('SELECT 1 FROM users WHERE id = $1 AND NOT is_demo AND locked_until > NOW()', [userId]);
    if (locked.rowCount) throw fail(429, 'Too many wrong passwords. Try again later or use a recovery code.');
    throw fail(403, 'Current password is wrong'); // demo accounts have no password
  }
  if (!(await verifyPassword(current, res.rows[0].password_hash))) throw fail(403, 'Current password is wrong');
  return withTransaction(async (client) => ({ recoveryCodes: await replacePassword(client, userId, next) }));
}

export async function becomeSeller(userId: string): Promise<User> {
  const res = await query(
    `UPDATE users SET roles = CASE WHEN 'seller' = ANY(roles) THEN roles ELSE array_append(roles, 'seller') END,
       updated_at = NOW() WHERE id = $1 RETURNING *`,
    [userId]
  );
  if (!res.rows[0]) throw fail(404, 'Account not found');
  return toUser(res.rows[0]);
}

/** True when one of the two accounts is a demo account and the other is not. */
export async function crossesDemoBoundary(a: string, b: string): Promise<boolean> {
  const res = await query('SELECT id, is_demo FROM users WHERE id = ANY($1::uuid[])', [[a, b]]);
  const demo = (id: string) => res.rows.find((r) => r.id === id)?.is_demo === true;
  return demo(a) !== demo(b);
}
