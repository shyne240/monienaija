import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthorizationModule } from '../authorization/authorization.module';
import { PrivilegedActionApproval } from '../authorization/privileged-action-approval.entity';
import { OperationsModule } from '../operations/operations.module';

import { RewardRuleProposalController } from './reward-rule-proposal.controller';
import { RewardRuleProposalLink } from './reward-rule-proposal-link.entity';
import { RewardRuleProposalService } from './reward-rule-proposal.service';
import { RewardRuleRegistryController } from './reward-rule-registry.controller';
import { RewardRuleRegistryService } from './reward-rule-registry.service';
import { RewardRuleResolverController } from './reward-rule-resolver.controller';
import { RewardRuleResolverService } from './reward-rule-resolver.service';
import { RewardCalculator } from './reward.calculator';
import { RewardEngine } from './reward.engine';
import { RewardRuleDefinition } from './reward-rule.entity';

/**
 * V1-REWARD-01 — Reward Engine foundation module.
 *
 * Composes the configurable reward MACHINERY:
 *  - reward_rules registry (schema administration; ZERO seeded policy),
 *  - read-only rule resolver + deterministic calculation mechanics,
 *  - decision-representation facade producing the exact Commercial Decision Snapshot
 *    reward shape (grants + ruleRefs).
 *
 * Nothing here is wired into any financial flow: no flow calls RewardEngine, no reward
 * is credited, no reward ledger entry is posted, all V1 snapshots keep reward status
 * NONE. Production enablement awaits an explicitly-approved reward policy (rates/
 * eligibility/precedence/funding/accounting) AND a separate wiring task.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      RewardRuleDefinition,
      // Arena 15 proposal tracking: the link table is written at execution time, and the approval
      // ledger is read (never written) to project the caller's own proposals and the checker queue.
      RewardRuleProposalLink,
      PrivilegedActionApproval,
    ]),
    OperationsModule,
    // P0-A: the registry controller injects CommercialRuleGovernanceService +
    // AuthorizationService, both exported by AuthorizationModule (same wiring as
    // FeeRulesModule/CommissionModule).
    forwardRef(() => AuthorizationModule),
  ],
  controllers: [
    RewardRuleRegistryController,
    RewardRuleProposalController,
    RewardRuleResolverController,
  ],
  providers: [
    RewardCalculator,
    RewardRuleRegistryService,
    RewardRuleProposalService,
    RewardRuleResolverService,
    RewardEngine,
  ],
  exports: [RewardRuleRegistryService, RewardRuleResolverService, RewardEngine],
})
export class RewardModule {}
