import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Header,
  HttpCode,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import type { FastifyRequest } from 'fastify';
import { KycFoundationError } from '../kyc-verification/kyc.types';
import { MobileAccountClaimService } from './mobile-account-claim.service';
import { MobileOnboardingAuthService } from './mobile-onboarding-auth.service';
import { MobileOnboardingStateService } from './mobile-onboarding-state.service';
import { MobileSelfRegistrationService } from './mobile-self-registration.service';
class RouteDto {
  @IsUUID() sessionId!: string;
}
class MatchDto extends RouteDto {
  @IsIn(['BVN', 'NIN']) kind!: 'BVN' | 'NIN';
  @Matches(/^\d{11}$/) identifier!: string;
}
class SetupDto extends RouteDto {
  @Matches(/^\d{6}$/) passcode!: string;
  @Matches(/^\d{6}$/) passcodeConfirmation!: string;
  @Matches(/^\d{6}$/) pin!: string;
  @Matches(/^\d{6}$/) pinConfirmation!: string;
}
class SelfRegisterDto extends SetupDto {
  @IsString() @MaxLength(100) firstName!: string;
  @IsOptional() @IsString() @MaxLength(100) middleName?: string;
  @IsString() @MaxLength(100) lastName!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) dateOfBirth!: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsString() @MaxLength(200) addressLineOne!: string;
  @IsOptional() @IsString() @MaxLength(200) addressLineTwo?: string;
  @IsString() @MaxLength(100) city!: string;
  @IsString() @MaxLength(100) state!: string;
  @IsOptional() @IsString() @MaxLength(3) country?: string;
  @IsOptional() @IsString() @MaxLength(20) postalCode?: string;
}
class LoginDto {
  @IsUUID() sessionId!: string;
  @Matches(/^\d{6}$/) passcode!: string;
}
@Controller('customers/registration-sessions')
export class MobileOnboardingAuthController {
  constructor(
    private readonly auth: MobileOnboardingAuthService,
    private readonly claims: MobileAccountClaimService,
    private readonly onboardingState: MobileOnboardingStateService,
    private readonly selfRegistration: MobileSelfRegistrationService,
  ) {}
  private token(req: FastifyRequest): string {
    const token =
      typeof req.headers.authorization === 'string'
        ? /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization)?.[1]
        : undefined;
    if (!token) throw new UnauthorizedException('Authentication failed');
    return token;
  }
  private async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof KycFoundationError) throw new UnauthorizedException('Authentication failed');
      throw new ServiceUnavailableException('Authentication unavailable');
    }
  }
  private async runSelfRegister<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof KycFoundationError) {
        if (e.code === 'CONFLICT')
          throw new ConflictException('An account or contact record already exists');
        if (e.code === 'INVALID')
          throw new BadRequestException('Check the profile, address, and credential details');
        throw new UnauthorizedException('Registration authorization invalid');
      }
      throw new ServiceUnavailableException('Registration service unavailable');
    }
  }
  @Header('Cache-Control', 'no-store')
  @Post('onboarding-route')
  @HttpCode(200)
  route(@Body() b: RouteDto, @Req() req: FastifyRequest) {
    return this.run(() => this.auth.route(b.sessionId, this.token(req)));
  }
  /**
   * One authoritative onboarding-state read for the mobile client: NEW / CLAIM / RESUME_CLAIM /
   * LOGIN / PENDING_REVIEW / REJECTED / ACTIVATED. Scoped to the phone-verified registration
   * session; never accepts a customer id.
   */
  @Header('Cache-Control', 'no-store')
  @Post('onboarding-state')
  @HttpCode(200)
  state(@Body() b: RouteDto, @Req() req: FastifyRequest) {
    return this.run(() => this.onboardingState.state(b.sessionId, this.token(req)));
  }
  @Header('Cache-Control', 'no-store')
  @Post('claim-match')
  @HttpCode(200)
  match(@Body() b: MatchDto, @Req() req: FastifyRequest) {
    return this.run(() => this.claims.match(b.sessionId, this.token(req), b.kind, b.identifier));
  }
  @Header('Cache-Control', 'no-store')
  @Post('claim-credentials')
  @HttpCode(200)
  setup(@Body() b: SetupDto, @Req() req: FastifyRequest) {
    return this.run(() => this.claims.setup({ ...b, authorization: this.token(req) }));
  }
  @Header('Cache-Control', 'no-store')
  @Post('self-register')
  @HttpCode(200)
  selfRegister(@Body() b: SelfRegisterDto, @Req() req: FastifyRequest) {
    return this.runSelfRegister(() =>
      this.selfRegistration.register({ ...b, authorization: this.token(req) }),
    );
  }
  @Header('Cache-Control', 'no-store')
  @Post('onboarding-login')
  @HttpCode(200)
  login(@Body() b: LoginDto, @Req() req: FastifyRequest) {
    return this.run(() => this.auth.login(b.sessionId, this.token(req), b.passcode));
  }
  @Header('Cache-Control', 'no-store')
  @Post('onboarding-session')
  @HttpCode(200)
  status(@Req() req: FastifyRequest) {
    return this.run(() => this.auth.session(this.token(req)));
  }
  @Header('Cache-Control', 'no-store')
  @Post('onboarding-logout')
  @HttpCode(200)
  logout(@Req() req: FastifyRequest) {
    return this.run(() => this.auth.session(this.token(req), true));
  }
}
