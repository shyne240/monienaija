import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * The operator's recheck request.
 *
 * There is deliberately no `type` field. The action can only ever clear
 * `CONFIGURATION_REVIEW`, which the service enforces; accepting a restriction type from the body
 * would let a caller aim the same route at `FROZEN` or `BLACKLISTED`, which are risk decisions this
 * route has no authority over.
 *
 * There is deliberately no `actor` field either. The audit row names the principal the
 * authorization decision actually approved (`AuthorizationService.requireFunction` returns that
 * principal id), the same way the customer class-assignment controller attributes its writes. A
 * body-supplied actor could be made to name someone who never signed in.
 */
export class RecheckCustomerConfigurationDto {
  /** Why the operator ran the recheck. Recorded on the audit row either way. */
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}
