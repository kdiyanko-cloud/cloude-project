import { Actor, OrderStatus as S, PREP_MINUTES_ALLOWED, Role } from '../common/enums';
import { InvalidTransitionError } from '../common/errors';
import { BadRequestException } from '@nestjs/common';

interface Rule { to: S; actors: Actor[]; needsReason?: boolean }

const R = Role;
/** Singura sursă de adevăr pentru tranzițiile valide. Orice altceva întoarce 409. */
const RULES: Record<S, Rule[]> = {
  [S.CREATED]: [
    { to: S.ACCEPTED, actors: [R.RESTAURANT] },
    { to: S.REJECTED, actors: [R.RESTAURANT], needsReason: true },
    { to: S.CANCELLED, actors: [R.ADMIN, R.CUSTOMER] },
  ],
  [S.ACCEPTED]: [
    { to: S.PREPARING, actors: ['SYSTEM', R.RESTAURANT] },
    { to: S.CANCELLED, actors: [R.ADMIN], needsReason: true },
  ],
  [S.PREPARING]: [
    { to: S.READY_FOR_PICKUP, actors: [R.RESTAURANT] },
    { to: S.CANCELLED, actors: [R.ADMIN], needsReason: true },
  ],
  [S.READY_FOR_PICKUP]: [
    { to: S.ASSIGNED, actors: ['SYSTEM'] },
    { to: S.CANCELLED, actors: [R.ADMIN], needsReason: true },
  ],
  [S.ASSIGNED]: [
    { to: S.PICKED_UP, actors: [R.COURIER] },
    { to: S.READY_FOR_PICKUP, actors: [R.ADMIN, 'SYSTEM'] },
    { to: S.CANCELLED, actors: [R.ADMIN], needsReason: true },
  ],
  [S.PICKED_UP]: [
    { to: S.DELIVERING, actors: ['SYSTEM', R.COURIER] },
    { to: S.CANCELLED, actors: [R.ADMIN], needsReason: true },
  ],
  [S.DELIVERING]: [
    { to: S.DELIVERED, actors: [R.COURIER] },
    { to: S.CANCELLED, actors: [R.ADMIN], needsReason: true },
  ],
  [S.DELIVERED]: [],
  [S.REJECTED]: [],
  [S.CANCELLED]: [],
};

export const TERMINAL: S[] = [S.DELIVERED, S.REJECTED, S.CANCELLED];

export class OrderStateMachine {
  static allowedNext(from: S, actor: Actor): S[] {
    return RULES[from].filter((r) => r.actors.includes(actor)).map((r) => r.to);
  }

  /** Aruncă 409 dacă tranziția nu e permisă; 400 dacă lipsește un motiv obligatoriu. */
  static assertTransition(from: S, to: S, actor: Actor, reason?: string | null): void {
    const rule = RULES[from].find((r) => r.to === to && r.actors.includes(actor));
    if (!rule) throw new InvalidTransitionError(from, to, actor);
    if (rule.needsReason && !reason?.trim()) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Motivul este obligatoriu' });
    }
  }

  static assertPrepMinutes(min: number | undefined): asserts min is number {
    if (!PREP_MINUTES_ALLOWED.includes(min as 10)) {
      throw new BadRequestException({ code: 'BAD_PREP_MINUTES', message: `Timp de preparare permis: ${PREP_MINUTES_ALLOWED.join(', ')}` });
    }
  }
}
