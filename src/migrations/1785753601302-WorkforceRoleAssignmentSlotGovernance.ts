import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 4 workforce role governance remediation — assignment slot governance.
 *
 * `a2_finance_role_assignments` (migration 1785753600052) already carried the primitives this
 * migration relies on: a NOT NULL `assignment_version` and the unique constraint
 * `uq_a2_finance_assignment_reference_version (assignment_reference, assignment_version)`.
 *
 * What was missing was the constraint that makes the slot's CURRENT state unambiguous at the
 * database level. The application wrote a fixed `assignment_version = 1` for every grant of a
 * slot, so a slot could never be granted twice: the second grant of the same slot collided with
 * its own first grant on the unique constraint and surfaced as an unhandled 500 instead of a
 * conflict. This migration adds the database half of the slot contract:
 *
 *   1. `uq_a2_finance_assignment_active_slot` — at most ONE live grant per slot. The slot is the
 *      `(assignment_reference)` value, which is the deterministic hash of
 *      `(principal_id, role_key, environment)`. A revocation retires the live row in place
 *      (status `REVOKED`), which removes it from the partial index, so a later re-grant of the
 *      same slot is legal and appends the next version.
 *
 *   2. `chk_a2_finance_assignment_version_positive` — a persisted assignment version is always
 *      at least 1. The FIRST grant of a slot presents `expectedVersion = 0` (the slot has no
 *      history yet) and persists version 1; the sentinel `0` is a request-side value and is
 *      never stored.
 *
 * The migration is additive and safe for existing rows: every historical row already satisfies
 * both constraints, because a slot could previously hold only ONE row (the fixed version 1)
 * and that row was either ACTIVE or REVOKED.
 */
export class WorkforceRoleAssignmentSlotGovernance1785753601302
  implements MigrationInterface
{
  name = 'WorkforceRoleAssignmentSlotGovernance1785753601302';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_a2_finance_assignment_active_slot
      ON a2_finance_role_assignments (assignment_reference)
      WHERE status = 'ACTIVE'
    `);
    await queryRunner.query(`
      ALTER TABLE a2_finance_role_assignments
      ADD CONSTRAINT chk_a2_finance_assignment_version_positive
      CHECK (assignment_version >= 1)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE a2_finance_role_assignments
      DROP CONSTRAINT IF EXISTS chk_a2_finance_assignment_version_positive
    `);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_a2_finance_assignment_active_slot`);
  }
}
