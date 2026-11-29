import type { Actor, OrderStatus as S } from './enums';
import { PREP_MINUTES_ALLOWED } from './enums';
import { HttpError, err } from './http';

interface Rule { to: S; actors: Actor[]; needsReason?: boolean }

/** Singura sursă de adevăr pentru tranzițiile valide. Orice altceva întoarce 409. */
const RULES: Record<S, Rule[]> = {
  CREATED: [
    { to: 'ACCEPTED', actors: ['RESTAURANT'] },
    { to: 'REJECTED', actors: ['RESTAURANT'], needsReason: true },
    { to: 'CANCELLED', actors: ['ADMIN', 'CUSTOMER'] },
  ],
  ACCEPTED: [
    { to: 'PREPARING', actors: ['SYSTEM', 'RESTAURANT'] },
    { to: 'CANCELLED', actors: ['ADMIN'], needsReason: true },
  ],
  PREPARING: [
    { to: 'READY_FOR_PICKUP', actors: ['RESTAURANT'] },
    { to: 'CANCELLED', actors: ['ADMIN'], needsReason: true },
  ],
  READY_FOR_PICKUP: [
    { to: 'ASSIGNED', actors: ['SYSTEM'] },
    { to: 'CANCELLED', actors: ['ADMIN'], needsReason: true },
  ],
  ASSIGNED: [
    { to: 'PICKED_UP', actors: ['COURIER'] },
    { to: 'READY_FOR_PICKUP', actors: ['ADMIN', 'SYSTEM'] },
    { to: 'CANCELLED', actors: ['ADMIN'], needsReason: true },
  ],
  PICKED_UP: [
    { to: 'DELIVERING', actors: ['SYSTEM', 'COURIER'] },
    { to: 'CANCELLED', actors: ['ADMIN'], needsReason: true },
  ],
  DELIVERING: [
    { to: 'DELIVERED', actors: ['COURIER'] },
    { to: 'CANCELLED', actors: ['ADMIN'], needsReason: true },
  ],
  DELIVERED: [],
  REJECTED: [],
  CANCELLED: [],
};

export const allowedNext = (from: S, actor: Actor): S[] => RULES[from].filter((r) => r.actors.includes(actor)).map((r) => r.to);

/** Aruncă 409 dacă tranziția nu e permisă; 400 dacă lipsește un motiv obligatoriu. */
export function assertTransition(from: S, to: S, actor: Actor, reason?: string | null): void {
  const rule = RULES[from].find((r) => r.to === to && r.actors.includes(actor));
  if (!rule) throw err(409, 'INVALID_TRANSITION', `Tranziție nepermisă ${from} -> ${to} pentru ${actor}`);
  if (rule.needsReason && !reason?.trim()) throw err(400, 'REASON_REQUIRED', 'Motivul este obligatoriu');
}

export function assertPrepMinutes(min: number | undefined): asserts min is number {
  if (min === undefined || !PREP_MINUTES_ALLOWED.includes(min)) {
    throw new HttpError(400, { code: 'BAD_PREP_MINUTES', message: `Timp de preparare permis: ${PREP_MINUTES_ALLOWED.join(', ')}` });
  }
}
