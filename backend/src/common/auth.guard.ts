import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PUBLIC_KEY, ROLES_KEY, AuthUser } from './roles.decorator';
import { Role } from './enums';

/**
 * Gardă globală: verifică JWT-ul de acces și rolul cerut de @Roles(...).
 * Rutele marcate @Public() trec fără token.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('TOKEN_MISSING');

    let user: AuthUser;
    try {
      const p = this.jwt.verify(header.slice(7));
      if (p.typ !== 'access') throw new Error('wrong token type');
      user = { id: p.sub, role: p.role, restaurantId: p.rid ?? null };
    } catch {
      throw new UnauthorizedException('TOKEN_INVALID');
    }
    req.user = user;

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, targets);
    if (roles?.length && !roles.includes(user.role)) throw new ForbiddenException('ROLE_NOT_ALLOWED');
    return true;
  }
}
