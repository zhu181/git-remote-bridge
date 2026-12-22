/**
 * The parameter parsing of the route table — spec chapter 08 §6.2 and §7.
 *
 * The server parses and validates; it never translates. A malformed query parameter is a
 * `ValidationError` (chapter 08 §8.2, `invalid_input`), a malformed body is a server-level
 * error (chapter 08 §8.3, `bad_request`).
 */

import {
  ValidationError,
  type ActorSelector,
  type ListOrder,
  type MilestoneSelector,
  type Visibility,
} from '@git-remote-bridge/core';

import { serverErrors } from '../errors.js';

/** The default page size — chapter 08 §6.2. */
export const DEFAULT_LIMIT = 30;
/** The maximum page size — chapter 08 §6.2. */
export const MAX_LIMIT = 100;

/** The orderable fields of `ListOrder` — chapter 04 §4. */
const ORDER_FIELDS = ['created', 'updated', 'pushed', 'number', 'title'] as const;
/** The directions of `ListOrder` — chapter 04 §4. */
const ORDER_DIRECTIONS = ['asc', 'desc'] as const;

/** The `limit` query parameter — chapter 08 §6.2. */
export function limitOf(query: URLSearchParams): number | undefined {
  const raw = query.get('limit');
  if (raw === null || raw.length === 0) return undefined;
  if (!/^-?\d+$/.test(raw)) {
    throw new ValidationError(`invalid limit: ${raw}`, {
      details: { fields: { limit: `must be an integer between 1 and ${MAX_LIMIT}` } },
    });
  }
  const value = Number(raw);
  if (value < 1 || value > MAX_LIMIT) {
    throw new ValidationError(`invalid limit: ${raw}`, {
      details: { fields: { limit: `must be an integer between 1 and ${MAX_LIMIT}` } },
    });
  }
  return value;
}

/** The opaque `cursor` query parameter — chapter 08 §6.2. */
export function cursorOf(query: URLSearchParams): string | undefined {
  const raw = query.get('cursor');
  if (raw === null || raw.length === 0) return undefined;
  return raw;
}

/** The `order` query parameter, serialized as `field:direction` — chapter 08 §6.2. */
export function orderOf(query: URLSearchParams): ListOrder | undefined {
  const raw = query.get('order');
  if (raw === null || raw.length === 0) return undefined;
  const [field, direction] = raw.split(':');
  if (field === undefined || !ORDER_FIELDS.includes(field as (typeof ORDER_FIELDS)[number])) {
    throw new ValidationError(`invalid order: ${raw}`, {
      details: { fields: { order: `must be one of ${ORDER_FIELDS.join(', ')}` } },
    });
  }
  if (direction === undefined) return { field: field as ListOrder['field'] };
  if (!ORDER_DIRECTIONS.includes(direction as (typeof ORDER_DIRECTIONS)[number])) {
    throw new ValidationError(`invalid order: ${raw}`, {
      details: { fields: { order: `must be one of ${ORDER_DIRECTIONS.join(', ')}` } },
    });
  }
  const directionValue = direction as Exclude<ListOrder['direction'], undefined>;
  return { field: field as ListOrder['field'], direction: directionValue };
}

/** A boolean query parameter; only `true` and `false` are accepted. */
export function boolOf(query: URLSearchParams, name: string): boolean | undefined {
  const raw = query.get(name);
  if (raw === null || raw.length === 0) return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new ValidationError(`invalid ${name}: ${raw}`, {
    details: { fields: { [name]: 'must be true or false' } },
  });
}

/** An enumerated query parameter. */
export function enumOf<T extends string>(
  query: URLSearchParams,
  name: string,
  allowed: readonly T[],
): T | undefined {
  const raw = query.get(name);
  if (raw === null || raw.length === 0) return undefined;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new ValidationError(`invalid ${name}: ${raw}`, {
      details: { fields: { [name]: `must be one of ${allowed.join(', ')}` } },
    });
  }
  return raw as T;
}

/** A repeated query parameter — chapter 08 §7.3 (`labels`). */
export function listOf(query: URLSearchParams, name: string): string[] | undefined {
  const values = query.getAll(name).filter((value) => value.length > 0);
  if (values.length === 0) return undefined;
  return values;
}

/** A required query parameter. */
export function requireParam(query: URLSearchParams, name: string): string {
  const raw = query.get(name);
  if (raw === null || raw.length === 0) {
    throw new ValidationError(`missing query parameter: ${name}`, {
      details: { fields: { [name]: 'is required' } },
    });
  }
  return raw;
}

/** The `{number}` path parameter — a positive integer (chapter 08 §7.3). */
export function numberParam(params: Readonly<Record<string, string>>, name = 'number'): number {
  const raw = params[name];
  if (raw === undefined || !/^\d+$/.test(raw)) {
    throw new ValidationError(`invalid ${name}: ${raw ?? ''}`, {
      details: { fields: { [name]: 'must be a positive integer' } },
    });
  }
  const value = Number(raw);
  if (value < 1) {
    throw new ValidationError(`invalid ${name}: ${raw}`, {
      details: { fields: { [name]: 'must be a positive integer' } },
    });
  }
  return value;
}

/**
 * The issue `{number}` path or query parameter — a positive integer or an alphanumeric
 * host-native issue number (chapter 1 §1.3). Numeric hosts validate it in the adapter.
 */
export function issueNumberParam(
  params: Readonly<Record<string, string>>,
  name = 'number',
): number | string {
  const raw = params[name];
  if (raw !== undefined && /^\d+$/.test(raw)) {
    const value = Number(raw);
    if (value >= 1) return value;
  } else if (raw !== undefined && /^[A-Za-z][A-Za-z0-9_-]*$/.test(raw)) {
    return raw;
  }
  throw new ValidationError(`invalid ${name}: ${raw ?? ''}`, {
    details: { fields: { [name]: 'must be a positive integer or issue number' } },
  });
}

/** The `{commentId}` path parameter — the canonical comment id (chapter 08 §7.5). */
export function commentIdParam(params: Readonly<Record<string, string>>): string {
  const raw = params['commentId'];
  if (raw === undefined || !/^\d+$/.test(raw)) {
    throw new ValidationError(`invalid commentId: ${raw ?? ''}`, {
      details: { fields: { commentId: 'must be a decimal id' } },
    });
  }
  return raw;
}

/* -------------------------------------------------------------------------- */
/* bodies (chapter 08 §7)                                                     */
/* -------------------------------------------------------------------------- */

/** The body of a request, or a server-level error when there is none. */
export function bodyOf(ctx: {
  body: Record<string, unknown> | undefined;
}): Record<string, unknown> {
  if (ctx.body === undefined) throw serverErrors.invalidJsonBody();
  return ctx.body;
}

/** A required string member of a body. */
export function stringMember(
  body: Record<string, unknown>,
  field: string,
  options: { required?: boolean } = {},
): string | undefined {
  const value = body[field];
  if (value === undefined || value === null) {
    if (options.required === true) throw serverErrors.invalidJsonBody();
    return undefined;
  }
  if (typeof value !== 'string') throw serverErrors.invalidJsonBody();
  return value;
}

/** An optional boolean member of a body. */
export function boolMember(body: Record<string, unknown>, field: string): boolean | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw serverErrors.invalidJsonBody();
  return value;
}

/** An optional array of strings member of a body. */
export function stringArrayMember(
  body: Record<string, unknown>,
  field: string,
  options: { required?: boolean } = {},
): string[] | undefined {
  const value = body[field];
  if (value === undefined || value === null) {
    if (options.required === true) throw serverErrors.invalidJsonBody();
    return undefined;
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw serverErrors.invalidJsonBody();
  }
  return value as string[];
}

/** An optional array of actors member of a body. */
export function actorArrayMember(
  body: Record<string, unknown>,
  field: string,
  options: { required?: boolean } = {},
): ActorSelector[] | undefined {
  const value = body[field];
  if (value === undefined || value === null) {
    if (options.required === true) throw serverErrors.invalidJsonBody();
    return undefined;
  }
  if (!Array.isArray(value)) throw serverErrors.invalidJsonBody();
  return value.map((item) => {
    if (typeof item !== 'object' || item === null) throw serverErrors.invalidJsonBody();
    const actor = item as Record<string, unknown>;
    const selector: ActorSelector = {};
    if (typeof actor['login'] === 'string') selector.login = actor['login'];
    if (typeof actor['id'] === 'string') selector.id = actor['id'];
    else if (typeof actor['id'] === 'number') selector.id = String(actor['id']);
    if (selector.login === undefined && selector.id === undefined) {
      throw serverErrors.invalidJsonBody();
    }
    return selector;
  });
}

/** An optional milestone member of a body; `null` clears the milestone. */
export function milestoneMember(
  body: Record<string, unknown>,
  field: string,
): MilestoneSelector | null | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'object') throw serverErrors.invalidJsonBody();
  const milestone = value as Record<string, unknown>;
  const selector: MilestoneSelector = {};
  if (typeof milestone['id'] === 'string') selector.id = milestone['id'];
  if (typeof milestone['number'] === 'number') selector.number = milestone['number'];
  if (typeof milestone['title'] === 'string') selector.title = milestone['title'];
  if (selector.id === undefined && selector.number === undefined && selector.title === undefined) {
    throw serverErrors.invalidJsonBody();
  }
  return selector;
}

/** The `visibility` member of a body — chapter 02 §2. */
export function visibilityMember(
  body: Record<string, unknown>,
  field: string,
): Visibility | undefined {
  const value = stringMember(body, field);
  if (value === undefined) return undefined;
  if (value !== 'public' && value !== 'private' && value !== 'internal') {
    throw serverErrors.invalidJsonBody();
  }
  return value;
}

/** A member that the server passes through unchanged, when it is a string. */
export function passThroughMember(
  body: Record<string, unknown>,
  field: string,
  options: { required?: boolean } = {},
): string | undefined {
  return stringMember(body, field, options);
}
