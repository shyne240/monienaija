import {
  Body,
  Controller,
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
import { UpdateCustomerEligibilityDto } from './dto/update-customer-eligibility.dto';
import { UpdateCustomerLimitProfileDto } from './dto/update-customer-limit-profile.dto';
import { UpdateCustomerProductEnrollmentDto } from './dto/update-customer-product-enrollment.dto';
import { CustomerEligibilityService } from './customer-eligibility.service';

interface AuthenticatedRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
}

@Controller('customers')
export class CustomerEligibilityController {
  constructor(
    private readonly eligibilityService: CustomerEligibilityService,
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
