import { ForbiddenException, Injectable, UnauthorizedException, ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { ApprovalStatus, Role } from '../common/enums';
import { User } from '../database/entities';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

@Injectable()
export class AuthService {
  constructor(private readonly jwt: JwtService, @InjectRepository(User) private readonly users: Repository<User>) {}

  async register(input: { role: Role; name: string; phone: string; password: string; email?: string; vehicle?: string }) {
    if (input.role === Role.ADMIN || input.role === Role.RESTAURANT) {
      throw new ForbiddenException({ code: 'ROLE_NOT_SELF_SERVICE', message: 'Conturile de admin și restaurant se creează din Admin' });
    }
    if (input.password.length < 8) throw new ConflictException({ code: 'WEAK_PASSWORD', message: 'Parola are minimum 8 caractere' });
    if (await this.users.findOne({ where: { phone: input.phone } })) throw new ConflictException({ code: 'PHONE_TAKEN', message: 'Telefon deja folosit' });
    const u = await this.users.save(this.users.create({
      role: input.role, name: input.name, phone: input.phone, email: input.email ?? null, vehicle: input.vehicle ?? null,
      passwordHash: await bcrypt.hash(input.password, 12),
      approvalStatus: input.role === Role.CUSTOMER ? ApprovalStatus.APPROVED : ApprovalStatus.PENDING,
    }));
    return this.profile(u);
  }

  async login(phone: string, password: string, expectedRole?: Role) {
    const u = await this.users.findOne({ where: { phone } });
    const ok = u && (await bcrypt.compare(password, u.passwordHash));
    if (!u || !ok) throw new UnauthorizedException({ code: 'BAD_CREDENTIALS', message: 'Telefon sau parolă greșită' });
    if (expectedRole && u.role !== expectedRole) throw new ForbiddenException({ code: 'WRONG_APP', message: 'Contul nu aparține acestei aplicații' });
    if (u.approvalStatus !== ApprovalStatus.APPROVED) throw new ForbiddenException({ code: 'NOT_APPROVED', message: 'Contul așteaptă aprobarea administratorului' });
    return this.issue(u);
  }

  async refresh(refreshToken: string) {
    let p: any;
    try { p = this.jwt.verify(refreshToken); } catch { throw new UnauthorizedException({ code: 'REFRESH_INVALID' }); }
    if (p.typ !== 'refresh') throw new UnauthorizedException({ code: 'REFRESH_INVALID' });
    const u = await this.users.findOne({ where: { id: p.sub } });
    if (!u || u.refreshTokenHash !== sha(refreshToken) || u.approvalStatus !== ApprovalStatus.APPROVED) {
      throw new UnauthorizedException({ code: 'REFRESH_REVOKED' });
    }
    return this.issue(u); // rotește: tokenul vechi nu mai merge
  }

  async logout(userId: string) { await this.users.update({ id: userId }, { refreshTokenHash: null }); }

  private async issue(u: User) {
    const base = { sub: u.id, role: u.role, rid: u.restaurantId };
    const accessTtl = Number(process.env.JWT_ACCESS_TTL ?? 900);
    const days = Number(process.env.JWT_REFRESH_TTL_DAYS ?? 30);
    const accessToken = this.jwt.sign({ ...base, typ: 'access' }, { expiresIn: accessTtl });
    const refreshToken = this.jwt.sign({ ...base, typ: 'refresh', jti: randomBytes(8).toString('hex') }, { expiresIn: days * 86400 });
    await this.users.update({ id: u.id }, { refreshTokenHash: sha(refreshToken) });
    return { accessToken, refreshToken, expiresIn: accessTtl, user: this.profile(u) };
  }

  profile(u: User) {
    return { id: u.id, role: u.role, name: u.name, phone: u.phone, restaurantId: u.restaurantId, approvalStatus: u.approvalStatus };
  }
}
