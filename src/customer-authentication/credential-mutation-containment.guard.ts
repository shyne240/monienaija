import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

/**
 * Temporary fail-closed containment for legacy credential metadata writes and workforce issuance.
 * This is not authorization and must not be removed until each replacement contract and caller
 * has been verified and workforce global customer-identity authority has a reviewed representation.
 * Reads remain subject to their existing authorization. No secrets or request fields are logged.
 */
@Injectable()
export class CredentialMutationContainmentGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ method: string }>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) return true;
    throw new ServiceUnavailableException('Customer credential mutation temporarily unavailable');
  }
}
