import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { CreateCustomerEligibilityDto } from './dto/create-customer-eligibility.dto';
import { CreateCustomerLimitProfileDto } from './dto/create-customer-limit-profile.dto';
import { CreateCustomerOperatingPermissionDto } from './dto/create-customer-operating-permission.dto';
import { CreateCustomerProductEnrollmentDto } from './dto/create-customer-product-enrollment.dto';
import { CreateCustomerRestrictionDto } from './dto/create-customer-restriction.dto';
import { RecheckCustomerConfigurationDto } from './dto/recheck-customer-configuration.dto';
import { UpdateCustomerEligibilityDto } from './dto/update-customer-eligibility.dto';
import { UpdateCustomerLimitProfileDto } from './dto/update-customer-limit-profile.dto';
import { UpdateCustomerProductEnrollmentDto } from './dto/update-customer-product-enrollment.dto';
import { CustomerEligibilityService } from './customer-eligibility.service';
import { CustomerConfigurationRecoveryService } from './customer-configuration-recovery.service';

interface AuthenticatedRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

@Controller('customers')
export class CustomerEligibilityController {
  constructor(
    private readonly eligibilityService: CustomerEligibilityService,
    private readonly configurationRecovery: CustomerConfigurationRecoveryService,
    private readonly auth: AuthorizationService,
  ) {}

  @Post(':id/eligibility')
  async createEligibility(
    @Param('id') id: string,
    @Body() dto: CreateCustomerEligibilityDto,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.requireWorkforceGovernance(req);
    return this.eligibilityService.createEligibility(id, dto);
  }

  @Get(':id/eligibility')
  async getEligibility(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    await this.requireCustomerView(req);
    // The customer-service summary exposes only the decision state and timestamp. Reviewer
    // identity, internal reason text, and onboarding linkage remain outside this V1 overview.
    //
    // ARENA 1 §eligibility-clarity: "no decision recorded" is a THIRD state, not a failure.
    //
    // A recorded decision is an operator's governance act and most customers do not have one —
    // it is never created automatically, and admission does not read it. Reporting its absence as
    // `404 Not Found` made every such customer look like a broken read, and the Admin Web card
    // turned that same absence into "No eligibility decision recorded" directly beside a
    // readiness projection that had just proved the transaction gate would admit the customer.
    // The read now answers 200 with `status: null`, so the caller can tell "nobody has decided
    // yet" apart from "the read failed" without inventing an eligibility of its own. This changes
    // no admission, activation or KYC behaviour: it is the same lookup, reported honestly.
    const eligibility = await this.eligibilityService.getEligibilityOrNull(id);
    if (!eligibility) {
      return {
        customerId: id,
        status: null,
        statusChangedAt: null,
        updatedAt: null,
        decisionRecorded: false,
      };
    }
    return {
      customerId: eligibility.customerId,
      status: eligibility.status,
      statusChangedAt: eligibility.statusChangedAt,
      updatedAt: eligibility.updatedAt,
      decisionRecorded: true,
    };
  }

  @Patch(':id/eligibility')
  async updateEligibility(
    @Param('id') id: string,
    @Body() dto: UpdateCustomerEligibilityDto,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.requireWorkforceGovernance(req);
    return this.eligibilityService.updateEligibility(id, dto);
  }

  @Post(':id/limit-profile')
  async createLimitProfile(
    @Param('id') id: string,
    @Body() dto: CreateCustomerLimitProfileDto,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.requireWorkforceGovernance(req);
    return this.eligibilityService.createLimitProfile(id, dto);
  }

  @Get(':id/limit-profile')
  async getLimitProfile(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    await this.requireCustomerView(req);
    return this.eligibilityService.getLimitProfile(id);
  }

  @Patch(':id/limit-profile')
  async updateLimitProfile(
    @Param('id') id: string,
    @Body() dto: UpdateCustomerLimitProfileDto,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.requireWorkforceGovernance(req);
    return this.eligibilityService.updateLimitProfile(id, dto);
  }

  @Post(':id/product-enrollment')
  async createEnrollment(
    @Param('id') id: string,
    @Body() dto: CreateCustomerProductEnrollmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.requireWorkforceGovernance(req);
    return this.eligibilityService.createEnrollment(id, dto);
  }

  @Get(':id/product-enrollments')
  async listEnrollments(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    await this.requireCustomerView(req);
    return this.eligibilityService.listEnrollments(id);
  }

  @Patch(':id/product-enrollments/:enrollmentId')
  async updateEnrollment(
    @Param('id') id: string,
    @Param('enrollmentId') enrollmentId: string,
    @Body() dto: UpdateCustomerProductEnrollmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.requireWorkforceGovernance(req);
    return this.eligibilityService.updateEnrollment(id, enrollmentId, dto);
  }

  @Post(':id/permission')
  async createPermission(
    @Param('id') id: string,
    @Body() dto: CreateCustomerOperatingPermissionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.requireWorkforceGovernance(req);
    return this.eligibilityService.createPermission(id, dto);
  }

  @Get(':id/permissions')
  async listPermissions(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    await this.requireCustomerView(req);
    return this.eligibilityService.listPermissions(id);
  }

  @Post(':id/restriction')
  async createRestriction(
    @Param('id') id: string,
    @Body() dto: CreateCustomerRestrictionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.requireWorkforceGovernance(req);
    return this.eligibilityService.createRestriction(id, dto);
  }

  /**
   * ISSUE #85 — the supported recovery path for a `CONFIGURATION_REVIEW` block.
   *
   * Read-only: answers whether a recheck would release the customer and, if not, exactly which fee
   * or limit is missing. Authorized for anyone who can already view the customer, so the screen can
   * show the next step before the operator acts.
   */
  @Get(':id/configuration-recovery')
  async getConfigurationRecovery(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    await this.requireCustomerView(req);
    return this.configurationRecovery.status(id);
  }

  /**
   * Re-runs the effective-configuration evaluation and clears ONLY the `CONFIGURATION_REVIEW`
   * restriction when it passes. Guarded by `customer.manage_classes`: that is the function the
   * catalogue already defines as owning customer class-of-service and commercial configuration, and
   * the reason the block exists is a gap in exactly that configuration. Every other restriction stays
   * in force, and admission is untouched — the transaction gate still re-checks each attempt.
   */
  @Post(':id/configuration-recovery/recheck')
  async recheckConfigurationRecovery(
    @Param('id') id: string,
    @Body() dto: RecheckCustomerConfigurationDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const actor = await this.requireConfigurationGovernance(req);
    // The audit row names the principal the authorization decision approved, never a body value.
    return this.configurationRecovery.recheck(id, { actor, reason: dto.reason });
  }

  @Get(':id/restrictions')
  async listRestrictions(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    await this.requireCustomerView(req);
    return this.eligibilityService.listRestrictions(id);
  }

  @Get(':id/operating-status')
  async getOperatingStatus(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    await this.requireCustomerView(req);
    const operatingStatus = await this.eligibilityService.getOperatingStatus(id);
    // Do not expose the full permissions/restrictions/block-reason projection from this
    // generic customer read route; detailed access-control operations belong to a later batch.
    return {
      customerId: operatingStatus.customerId,
      status: operatingStatus.status,
      canOperate: operatingStatus.canOperate,
      eligibilityStatus: operatingStatus.eligibilityStatus,
      // `canOperate` is this projection's own answer about the governance row, not the admission
      // gate. Naming the absence lets a screen say "no decision recorded" without implying a refusal.
      decisionRecorded: operatingStatus.eligibilityStatus !== null,
    };
  }

  private async requireWorkforceGovernance(req: AuthenticatedRequest): Promise<void> {
    await this.auth.requireFunction(req.authorizationPrincipal, 'customer.activate', 'customer', [
      'OPERATOR',
      'SERVICE',
      'PRIVILEGED',
    ]);
  }

  /**
   * The authority to release a `CONFIGURATION_REVIEW` block, returning the actor to record.
   *
   * `customer.manage_classes` is the existing catalogue function for commercial configuration; the
   * restriction exists because that configuration was incomplete, so the operator who may fix it is
   * the operator who may confirm the fix and release the hold. This is the same function the class
   * assignment panel already requires — no new function, no widened role.
   *
   * A read-only principal is refused explicitly, matching the class-assignment controller: holding
   * the function is not the same as being allowed to write.
   */
  private async requireConfigurationGovernance(req: AuthenticatedRequest): Promise<string> {
    const principal = req.authorizationPrincipal;
    if (!principal) throw new UnauthorizedException('Authentication required');
    const actor = await this.auth.requireFunction(
      principal,
      'customer.manage_classes',
      'customer',
      ['OPERATOR', 'PRIVILEGED'],
    );
    if (principal.readOnlyPrincipal) {
      throw new ForbiddenException('Read-only principal cannot clear a configuration restriction');
    }
    return actor;
  }

  private async requireCustomerView(req: AuthenticatedRequest): Promise<void> {
    const principal = req.authorizationPrincipal;
    if (!principal) throw new UnauthorizedException('Authentication required');
    if (principal.type === 'CUSTOMER') return;
    await this.auth.requireFunction(principal, 'customer.view', 'customer', [
      'OPERATOR',
      'SERVICE',
      'PRIVILEGED',
    ]);
  }
}
