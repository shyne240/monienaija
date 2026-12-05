import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';

import { RewardRuleProposalService } from './reward-rule-proposal.service';

interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  authorizationPrincipal?: AuthorizationPrincipal;
}

/**
 * Arena 15 — read-only reward proposal tracking.
 *
 * Routes (under /api/v1/internal):
 *   GET reward-proposals       — `scope=own` (rows the caller requested) | `scope=queue`
 *                                (rows the caller is already entitled to decide on)
 *   GET reward-proposals/:id   — one proposal, from either visible set; 404 otherwise
 *
 * Deliberately absent: any decision, execution or consumption route. Applying an approved reward
 * change stays on `POST reward-rules/changes/:approvalId/execute-create|execute-modify`, where the
 * approval fingerprint, the approving controller and the approval buffer are enforced.
 */
@Controller('internal')
export class RewardRuleProposalController {
  constructor(private readonly proposals: RewardRuleProposalService) {}

  @Get('reward-proposals')
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('scope') scope?: string,
    @Query('limit') limit?: string,
  ) {
    this.requireWorkforce(req);
    const normalized = (scope ?? 'own').trim().toLowerCase();
    if (normalized !== 'own' && normalized !== 'queue') {
      throw new BadRequestException('scope must be "own" or "queue"');
    }
    let parsedLimit: number | undefined;
    if (limit !== undefined && limit !== '') {
      parsedLimit = Number.parseInt(limit, 10);
      if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
        throw new BadRequestException('limit must be a positive integer');
      }
    }
    return normalized === 'queue'
      ? this.proposals.listQueue(req.authorizationPrincipal, { limit: parsedLimit })
      : this.proposals.listOwn(req.authorizationPrincipal, { limit: parsedLimit });
  }

  @Get('reward-proposals/:id')
  async getOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    this.requireWorkforce(req);
    return this.proposals.getVisibleProposal(req.authorizationPrincipal, id);
  }

  private requireWorkforce(req: AuthenticatedRequest): void {
    const principal = req.authorizationPrincipal;
    if (!principal) throw new UnauthorizedException('Authentication required');
    if (!['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(principal.type as string)) {
      throw new ForbiddenException('Privileged access required — OPERATOR/SERVICE/PRIVILEGED only');
    }
  }
}
