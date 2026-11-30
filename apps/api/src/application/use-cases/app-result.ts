import type { ErrorCode } from '@al-tiro/contracts';
import type { Result } from '@al-tiro/domain';

/** Use-case results speak the public error vocabulary, so the HTTP layer maps them 1:1. */
export type AppResult<T> = Result<T, ErrorCode>;
