import { randomBytes } from 'node:crypto';
import type { IdGenerator } from '@al-tiro/domain';

/** 128-bit random, URL-safe ids. Unguessable, so they can act as bearer credentials (sessions). */
export class SecureIds implements IdGenerator {
  next(): string {
    return randomBytes(16).toString('base64url');
  }
}
