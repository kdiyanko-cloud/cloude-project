import { Body, Controller, Get, Post } from '@nestjs/common';
import { IsEnum, IsOptional, IsString, MinLength } from 'class-validator';
import { Role } from '../common/enums';
import { CurrentUser, AuthUser, Public } from '../common/roles.decorator';
import { AuthService } from './auth.service';

class LoginDto {
  @IsString() phone: string;
  @IsString() password: string;
  @IsOptional() @IsEnum(Role) role?: Role;
}
class RegisterDto {
  @IsEnum(Role) role: Role;
  @IsString() @MinLength(2) name: string;
  @IsString() phone: string;
  @IsString() @MinLength(8) password: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() vehicle?: string;
}
class RefreshDto { @IsString() refreshToken: string }

@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('register') register(@Body() b: RegisterDto) { return this.auth.register(b); }
  /** `role` opțional: aplicația spune ce rol așteaptă, ca un curier să nu se poată loga în aplicația restaurantului. */
  @Public() @Post('login') login(@Body() b: LoginDto) { return this.auth.login(b.phone, b.password, b.role); }
  @Public() @Post('refresh') refresh(@Body() b: RefreshDto) { return this.auth.refresh(b.refreshToken); }
  /** Verificare rapidă a sesiunii; clienții o folosesc și ca să-și reîmprospăteze tokenul. */
  @Get('me') me(@CurrentUser() u: AuthUser) { return u; }
  @Post('logout') async logout(@CurrentUser() u: AuthUser) { await this.auth.logout(u.id); return { ok: true }; }
}
