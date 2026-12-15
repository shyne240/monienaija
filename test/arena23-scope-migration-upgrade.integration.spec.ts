import { DataSource } from 'typeorm';
import { createIntegrationDataSource, destroyIntegrationDataSource, integrationDatabaseName } from './support/pg-harness';
import { adminConnectionTo, createMigratorOwnedDatabase, migratorDataSource, provisionClusterRoles, provisionDatabaseBeforeMigrations, provisionDatabaseAfterMigrations, provisionedRoleSet, roleConnection } from './support/protected-authority-provisioning';

// This branch does not contain Arena 18 migration 1302; this is a 1301 -> 1303 rehearsal only.
describe('Arena 23 scope migration upgrade, disposable PostgreSQL', () => {
  it('preserves an existing ledger and synthetic row when applying only migration 1303', async () => {
    const admin = await createIntegrationDataSource('a23upgradeadmin');
    const roles = provisionedRoleSet('a23upgrade');
    const database = integrationDatabaseName('a23upgrade');
    let target: DataSource | undefined;
    let migration: DataSource | undefined;
    try {
      await provisionClusterRoles(admin, roles);
      await createMigratorOwnedDatabase(admin, database, roles.migratorRole);
      target = adminConnectionTo(admin, database);
      await target.initialize();
      await provisionDatabaseBeforeMigrations(target, roles, database);
      migration = migratorDataSource(admin, roles, database);
      await migration.initialize();
      const full = migration.migrations.map((m) => m.constructor);
      expect(migration.migrations.some((m) => m.name === 'CreateCustomerIdentityGlobalScope1785753601303')).toBe(true);
      const previous = migration.migrations.filter((m) => m.name !== 'CreateCustomerIdentityGlobalScope1785753601303').map((m) => m.constructor);
      await migration.destroy();
      migration = new DataSource({ ...migration.options, migrations: previous });
      await migration.initialize();
      await migration.runMigrations({ transaction: 'all' });
      const ledger: Array<{timestamp: string; name: string}> = await migration.query('SELECT timestamp::text, name FROM typeorm_migrations ORDER BY timestamp,name');
      expect(ledger).toHaveLength(186);
      expect(ledger.at(-1)).toEqual({ timestamp: '1785753601301', name: 'CustomerOneToOneNotifications1785753601301' });
      await migration.query("INSERT INTO agent_classes (reference,code,name) VALUES ('a23-upgrade-class','A23-UPGRADE','Synthetic upgrade fixture')");
      const existing: Array<{reference: string; code: string; name: string}> = await migration.query("SELECT reference,code,name FROM agent_classes WHERE reference='a23-upgrade-class'");
      await migration.destroy();
      migration = new DataSource({ ...migration.options, migrations: full });
      await migration.initialize();
      const applied = await migration.runMigrations({ transaction: 'all' });
      expect(applied.map((m) => m.name)).toEqual(['CreateCustomerIdentityGlobalScope1785753601303']);
      expect(await migration.query('SELECT timestamp::text, name FROM typeorm_migrations ORDER BY timestamp,name')).toEqual([...ledger, { timestamp: '1785753601303', name: 'CreateCustomerIdentityGlobalScope1785753601303' }]);
      expect(await migration.query("SELECT reference,code,name FROM agent_classes WHERE reference='a23-upgrade-class'")).toEqual(existing);
      expect(await migration.showMigrations()).toBe(false);
      await provisionDatabaseAfterMigrations(target, roles, database);
      const runtime = roleConnection(admin, { user: roles.runtimeRole, password: roles.runtimePassword }, database);
      await runtime.initialize();
      try {
        await expect(runtime.query('SELECT * FROM protected_authority.customer_identity_global_assignments')).rejects.toThrow();
      } finally {
        await runtime.destroy();
      }
      const objects: Array<{ relation: string | null }> = await migration.query("SELECT to_regclass('protected_authority.customer_identity_global_history')::text AS relation");
      expect(objects[0]?.relation).toBe('protected_authority.customer_identity_global_history');
    } finally {
      if (migration?.isInitialized) await migration.destroy();
      if (target?.isInitialized) await target.destroy();
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
      await destroyIntegrationDataSource(admin);
    }
  }, 300000);
});
