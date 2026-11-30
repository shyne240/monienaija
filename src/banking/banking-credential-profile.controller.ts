import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import {
  BankingCredentialProfileService,
  type BankingCredentialEnvironment,
  type CredentialProfileInput,
  type CredentialProfileOperation,
} from './banking-credential-profile.service';

interface WorkforceRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

const ENVIRONMENTS: readonly BankingCredentialEnvironment[] = ['sandbox', 'production'];

/**
 * Admin Web surface for the Monnify Sandbox and Live Banking credential profiles.
 *
 * Route shape is deliberately flat and explicit (`/credential-profiles/...`) so the route policy
 * registry can allowlist it by prefix without a wildcard that would also expose a future route.
 *
 * **No response from this controller contains a credential.** Every projection is built by the
 * service from masked fingerprints and metadata. The `SET` handler receives secrets in the request
 * body, encrypts them inside the service, and echoes back only the proposal id, the environment and
 * the masked fingerprints it stored.
 *
 * Body parsing is manual and whitelist-based, matching `KycProviderGovernanceController`: an unknown
 * key in the body is a rejection rather than something silently ignored, so a typo in a credential
 * field name fails loudly instead of storing a half-populated profile.
 */
@Controller('internal/banking/credential-profiles')
export class BankingCredentialProfileController {
  constructor(private readonly profiles: BankingCredentialProfileService) {}

  private async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof UnauthorizedException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      // Never surface an unexpected internal message: it could quote a credential fragment.
      throw new ServiceUnavailableException('Banking credential profile unavailable');
    }
  }

  /** Both profiles, masked. Safe for the settings screen to render directly. */
  @Get()
  status(@Req() req: WorkforceRequest) {
    return this.run(() => this.profiles.status(req.authorizationPrincipal));
  }

  /** Proposal history for both environments. Contains no secret material. */
  @Get('proposals')
  proposals(@Req() req: WorkforceRequest) {
    return this.run(() => this.profiles.proposals(req.authorizationPrincipal));
  }

  @Post('proposals')
  @HttpCode(200)
  propose(@Req() req: WorkforceRequest, @Body() body: unknown) {
    return this.run(() => {
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new BadRequestException('Invalid credential proposal');
      }
      const value = body as Record<string, unknown>;
      const allowed = 'credentials,environment,operation,reason,requestId';
      const required = 'environment,operation,reason,requestId';
      const keys = Object.keys(value).sort().join(',');
      if (
        !(keys === required || (keys === allowed && value.operation === 'SET')) ||
        typeof value.requestId !== 'string' ||
        typeof value.reason !== 'string' ||
        typeof value.environment !== 'string' ||
        typeof value.operation !== 'string'
      ) {
        throw new BadRequestException('Invalid credential proposal');
      }
      if (!ENVIRONMENTS.includes(value.environment as BankingCredentialEnvironment)) {
        throw new BadRequestException('Invalid credential proposal');
      }
      if (!['SET', 'CLEAR'].includes(value.operation)) {
        throw new BadRequestException('Invalid credential proposal');
      }
      if (value.operation === 'CLEAR' && keys !== required) {
        throw new BadRequestException('Invalid credential proposal');
      }
      let credentials: CredentialProfileInput | undefined;
      if (value.operation === 'SET') {
        if (
          !value.credentials ||
          typeof value.credentials !== 'object' ||
          Array.isArray(value.credentials)
        ) {
          throw new BadRequestException('Invalid credential proposal');
        }
        const raw = value.credentials as Record<string, unknown>;
        // Must be compared in sorted order, matching how `credentialKeys` is built. Two literal
        // strings were compared against a sorted join and neither was itself sorted, so the set of
        // accepted key sets did not intersect what the comparison produced: a proposal carrying the
        // *optional* disbursement account was rejected in **every** case, while one omitting it
        // slipped past this check and was only caught by the per-field type checks below. Build the
        // accepted sets from sorted arrays so the two representations cannot drift apart again.
        const credentialKeys = Object.keys(raw).sort().join(',');
        const requiredCredentialKeys = [
          'apiKey',
          'clientSecret',
          'contractCode',
          'secretKey',
        ].sort();
        const optionalCredentialKeys = [
          ...requiredCredentialKeys,
          'disbursementSourceAccountNumber',
        ].sort();
        if (
          credentialKeys !== requiredCredentialKeys.join(',') &&
          credentialKeys !== optionalCredentialKeys.join(',')
        ) {
          throw new BadRequestException('Invalid credential proposal');
        }
        const apiKey = raw.apiKey;
        const secretKey = raw.secretKey;
        const clientSecret = raw.clientSecret;
        const contractCode = raw.contractCode;
        const disbursement = raw.disbursementSourceAccountNumber;
        if (
          typeof apiKey !== 'string' ||
          typeof secretKey !== 'string' ||
          typeof clientSecret !== 'string' ||
          typeof contractCode !== 'string' ||
          (disbursement !== undefined && disbursement !== null && typeof disbursement !== 'string')
        ) {
          throw new BadRequestException('Invalid credential proposal');
        }
        credentials = {
          apiKey,
          secretKey,
          clientSecret,
          contractCode,
          disbursementSourceAccountNumber:
            typeof disbursement === 'string' && disbursement !== '' ? disbursement : null,
        };
      }
      return this.profiles.propose(req.authorizationPrincipal, {
        requestId: value.requestId,
        environment: value.environment as BankingCredentialEnvironment,
        operation: value.operation as CredentialProfileOperation,
        reason: value.reason,
        ...(credentials ? { credentials } : {}),
      });
    });
  }

  @Post('proposals/:id/approve')
  @HttpCode(200)
  approve(@Req() req: WorkforceRequest, @Param('id') id: string) {
    return this.run(() => this.profiles.decide(req.authorizationPrincipal, id, true));
  }

  @Post('proposals/:id/reject')
  @HttpCode(200)
  reject(@Req() req: WorkforceRequest, @Param('id') id: string) {
    return this.run(() => this.profiles.decide(req.authorizationPrincipal, id, false));
  }
}
