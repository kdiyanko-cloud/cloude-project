import { ConflictException, NotFoundException } from '@nestjs/common';

export class InvalidTransitionError extends ConflictException {
  constructor(from: string, to: string, actor: string) {
    super({ code: 'INVALID_TRANSITION', message: `Tranziție nepermisă ${from} -> ${to} pentru ${actor}` });
  }
}

export const notFound = (what: string) => new NotFoundException({ code: 'NOT_FOUND', message: `${what} nu există` });
