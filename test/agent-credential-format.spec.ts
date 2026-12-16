import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { ClassConstructor } from 'class-transformer';

import {
  AGENT_PASSCODE_LENGTH,
  AGENT_TRANSACTION_PIN_LENGTH,
  isAcceptableSignInCredential,
  isAcceptableTransactionPinEntry,
  isLegacyAgentCredential,
  isLegacyAgentTransactionPin,
  isNewAgentPasscode,
  isNewAgentTransactionPin,
} from '../src/agent-authentication/credential-format';
import { AgentLoginDto } from '../src/agent-authentication/dto/agent-login.dto';
import { RotateInitialCredentialDto } from '../src/agent-authentication/dto/rotate-initial-credential.dto';
import { SetTransactionPinDto } from '../src/agent-authentication/dto/set-transaction-pin.dto';
import { ChangeTransactionPinDto } from '../src/agent-authentication/dto/change-transaction-pin.dto';
import { VerifyTransactionPinDto } from '../src/agent-authentication/dto/verify-transaction-pin.dto';

const AGENT_ID = 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87';

/** The shape the admin issuance endpoint actually produces today. */
const TEMPORARY_CREDENTIAL = 'A1b2C3d4E5f6G7h8';

/** A DTO class, as `class-transformer` expects it. */
type DtoClass = ClassConstructor<object>;

function errors(Dto: DtoClass, payload: Record<string, unknown>): string[] {
  const instance = plainToInstance(Dto, payload);
  return validateSync(instance, { whitelist: false }).flatMap((e) =>
    Object.values(e.constraints ?? {}).map((m) => `${e.property}: ${m}`),
  );
}

describe('Agent credential contract — authoritative formats', () => {
  it('states the approved lengths', () => {
    expect(AGENT_PASSCODE_LENGTH).toBe(6);
    expect(AGENT_TRANSACTION_PIN_LENGTH).toBe(4);
  });

  describe('new-credential predicates are strict', () => {
    it('accepts exactly six digits as a passcode', () => {
      expect(isNewAgentPasscode('482915')).toBe(true);
      expect(isNewAgentPasscode('000000')).toBe(true); // leading zeros are legal digits
      expect(isNewAgentPasscode('48291')).toBe(false); // five
      expect(isNewAgentPasscode('4829150')).toBe(false); // seven
      expect(isNewAgentPasscode('48291a')).toBe(false); // non-numeric
      expect(isNewAgentPasscode('482 915')).toBe(false); // whitespace
      expect(isNewAgentPasscode('')).toBe(false);
      expect(isNewAgentPasscode(undefined)).toBe(false);
    });

    it('accepts exactly four digits as a transaction PIN', () => {
      expect(isNewAgentTransactionPin('1234')).toBe(true);
      expect(isNewAgentTransactionPin('123')).toBe(false);
      expect(isNewAgentTransactionPin('12345')).toBe(false);
      expect(isNewAgentTransactionPin('12a4')).toBe(false);
    });
  });

  describe('sign-in accepts new AND legacy shapes (no Agent locked out)', () => {
    it('accepts a six-digit passcode', () => {
      expect(isAcceptableSignInCredential('482915')).toBe(true);
      expect(isLegacyAgentCredential('482915')).toBe(false);
    });

    it('accepts the 16-char base64url temporary credential staff issue today', () => {
      expect(isAcceptableSignInCredential(TEMPORARY_CREDENTIAL)).toBe(true);
      // …and flags it as needing migration, without rejecting it.
      expect(isLegacyAgentCredential(TEMPORARY_CREDENTIAL)).toBe(true);
    });

    it('accepts a legacy free-text password', () => {
      expect(isAcceptableSignInCredential('Agent-Own-1234-pw')).toBe(true);
      expect(isLegacyAgentCredential('Agent-Own-1234-pw')).toBe(true);
    });

    it('still rejects an empty credential', () => {
      expect(isAcceptableSignInCredential('')).toBe(false);
    });

    it('never truncates: the stored value is what gets verified', () => {
      const long = 'x'.repeat(200);
      expect(isAcceptableSignInCredential(long)).toBe(true);
      // A six-digit prefix of a longer secret must NOT be treated as the credential itself.
      expect(isNewAgentPasscode(long)).toBe(false);
    });
  });

  describe('transaction PIN entry accepts new AND legacy lengths', () => {
    it('accepts four digits as the new shape', () => {
      expect(isAcceptableTransactionPinEntry('1234')).toBe(true);
      expect(isLegacyAgentTransactionPin('1234')).toBe(false);
    });

    it('accepts legacy lengths 4–32 so existing Agents can still authorize', () => {
      expect(isAcceptableTransactionPinEntry('123456')).toBe(true);
      expect(isLegacyAgentTransactionPin('123456')).toBe(true);
      expect(isAcceptableTransactionPinEntry('a'.repeat(32))).toBe(true);
    });

    it('rejects anything outside the historical bounds', () => {
      expect(isAcceptableTransactionPinEntry('123')).toBe(false);
      expect(isAcceptableTransactionPinEntry('a'.repeat(33))).toBe(false);
    });
  });

  describe('DTO enforcement (server-side, in the request pipeline)', () => {
    it('AgentLoginDto accepts a six-digit passcode and a legacy credential', () => {
      expect(errors(AgentLoginDto, { agentId: AGENT_ID, password: '482915' })).toHaveLength(0);
      expect(
        errors(AgentLoginDto, { agentId: AGENT_ID, password: TEMPORARY_CREDENTIAL }),
      ).toHaveLength(0);
    });

    it('AgentLoginDto rejects an empty credential', () => {
      expect(errors(AgentLoginDto, { agentId: AGENT_ID, password: '' }).length).toBeGreaterThan(0);
    });

    it('RotateInitialCredentialDto enforces six digits for the NEW passcode', () => {
      const ok = errors(RotateInitialCredentialDto, {
        agentId: AGENT_ID,
        currentPassword: TEMPORARY_CREDENTIAL,
        newPasscode: '482915',
      });
      expect(ok).toHaveLength(0);

      for (const bad of ['48291', '4829150', '48291a', 'New-pass-12345']) {
        const found = errors(RotateInitialCredentialDto, {
          agentId: AGENT_ID,
          currentPassword: TEMPORARY_CREDENTIAL,
          newPasscode: bad,
        });
        expect(found.length).toBeGreaterThan(0);
      }
    });

    it('RotateInitialCredentialDto still accepts a legacy CURRENT credential', () => {
      const found = errors(RotateInitialCredentialDto, {
        agentId: AGENT_ID,
        currentPassword: 'A-Legacy-Password-9',
        newPasscode: '482915',
      });
      expect(found).toHaveLength(0);
    });

    it('SetTransactionPinDto enforces four digits', () => {
      expect(errors(SetTransactionPinDto, { pin: '1234' })).toHaveLength(0);
      expect(errors(SetTransactionPinDto, { pin: '12345' }).length).toBeGreaterThan(0);
      expect(errors(SetTransactionPinDto, { pin: '123' }).length).toBeGreaterThan(0);
    });

    it('ChangeTransactionPinDto: legacy currentPin in, four-digit newPin out', () => {
      expect(
        errors(ChangeTransactionPinDto, { currentPin: '123456', newPin: '9876' }),
      ).toHaveLength(0);
      // A legacy current PIN is fine…
      expect(
        errors(ChangeTransactionPinDto, { currentPin: '123456', newPin: '98765' }).length,
      ).toBeGreaterThan(0);
      // …but the replacement must be the new shape.
    });

    it('VerifyTransactionPinDto accepts a legacy PIN so authorization is not stranded', () => {
      expect(errors(VerifyTransactionPinDto, { pin: '1234' })).toHaveLength(0);
      expect(errors(VerifyTransactionPinDto, { pin: '123456' })).toHaveLength(0);
      expect(errors(VerifyTransactionPinDto, { pin: '12' }).length).toBeGreaterThan(0);
    });
  });

  describe('the two secrets are never interchangeable', () => {
    it('a six-digit passcode is not a four-digit transaction PIN', () => {
      expect(isNewAgentTransactionPin('482915')).toBe(false);
      expect(isNewAgentPasscode('1234')).toBe(false);
    });
  });
});
