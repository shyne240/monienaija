import { pbkdf2Sync, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

import {
  BadRequestException,
  HttpException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';

import { ProtectedAuthorityService } from '../authorization/protected-authority.service';
import { maskPhoneNumber } from '../customer/customer-privacy';
import { NotificationProviderConfigService } from '../notification/notification-provider-config.service';
import type { NotificationSendResult } from '../notification/notification.types';
import { AuditService } from '../operations/audit.service';
import { readSecuritySettings } from '../security-settings/security-settings';
import { LocalAdminCredential } from './local-admin-credential.entity';

/** 428: the password was right and a code has been sent; the sign-in finishes with that code. */
const CODE_NEEDED = 428;
const MINUTES = 10;
const MOST_TRIES = 5;
const MOST_CODES = 5;
/** Addresses that exist only on test copies. No mail can ever reach them. */
const NOT_A_REAL_ADDRESS = /(?:\.|@)(?:local|localhost|test|invalid|example)$/i;

interface CodeRow {
  id: string;
  code_hash: string;
  tries: number;
}
type Way = 'EMAIL' | 'SMS' | 'BOTH';

export function maskEmail(email: string): string {
  const [name = '', domain = ''] = email.split('@');
  return `${name.slice(0, 2)}•••@${domain}`;
}

/**
 * The second step of a staff sign-in: a six-digit code sent to the person's own email, phone or
 * both, as chosen under Security settings.
 *
 * A login is asked for a code as soon as one can reach it: it has a real address (or a phone, when
 * texts are chosen) and the matching sender is switched on. Until then a password is enough, or
 * nobody could sign in to switch the sender on; each such sign-in is written in the activity log.
 * Once a code can be sent there is no way round it here, even when sending fails.
 */
@Injectable()
export class StaffSignInCodeService {
  constructor(
    @InjectRepository(LocalAdminCredential)
    private readonly repository: Repository<LocalAdminCredential>,
    private readonly senders: NotificationProviderConfigService,
    private readonly audit: AuditService,
    @Optional() private readonly protectedAuthority?: ProtectedAuthorityService,
  ) {}

  private get manager(): EntityManager {
    return this.protectedAuthority
      ? this.protectedAuthority.dataSource.manager
      : this.repository.manager;
  }

  async chosenWay(): Promise<Way> {
    return (await readSecuritySettings(this.repository.manager.connection)).staffCodeBy;
  }

  /** Returns quietly when the sign-in may go on; otherwise says what is still needed. */
  async check(
    row: LocalAdminCredential,
    given: { codeId?: string; code?: string } = {},
  ): Promise<void> {
    if (given.code !== undefined || given.codeId !== undefined) return this.use(row, given);
    const way = await this.wayFor(row);
    if (!way) {
      await this.note(row, 'STAFF_SIGN_IN_WITHOUT_CODE', { reason: 'NO_CODE_CAN_BE_SENT' });
      return;
    }
    throw new HttpException(await this.send(row, way), CODE_NEEDED);
  }

  /** How this person can be reached now. A missing phone or sender falls back to the other way. */
  private async wayFor(row: LocalAdminCredential): Promise<Way | null> {
    // Someone with access to the test computer itself can switch codes off, if a sender breaks.
    if (process.env.MONIENAIJA_STAFF_CODE_OFF === 'true') return null;
    const chosen = await this.chosenWay();
    const on = await this.sendersOn();
    const email = on.email && !NOT_A_REAL_ADDRESS.test(row.email);
    const sms = on.sms && Boolean(row.phone);
    if (chosen === 'BOTH' && email && sms) return 'BOTH';
    if (chosen === 'SMS') return sms ? 'SMS' : email ? 'EMAIL' : null;
    return email ? 'EMAIL' : chosen === 'BOTH' && sms ? 'SMS' : null;
  }

  private async sendersOn(): Promise<{ email: boolean; sms: boolean }> {
    const { email, sms } = await this.senders.getOverview();
    const ready = (sender: typeof email) =>
      sender.enabled &&
      sender.provider !== 'none' &&
      (sender.provider === 'console' || sender.gates.configured) &&
      !sender.misconfigurationCode;
    return { email: ready(email), sms: ready(sms) };
  }

  private async send(row: LocalAdminCredential, way: Way) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const id = randomUUID();
    await this.manager.transaction(async (manager) => {
      await manager.query(`SELECT 1 FROM local_admin_credentials WHERE id=$1 FOR UPDATE`, [row.id]);
      const [recent] = await manager.query<Array<{ sent: number }>>(
        `SELECT count(*)::int AS sent FROM staff_sign_in_codes
          WHERE credential_id=$1 AND created_at > now() - interval '15 minutes'`,
        [row.id],
      );
      if ((recent?.sent ?? 0) >= MOST_CODES)
        throw new HttpException('Too many codes. Wait 15 minutes, then sign in again.', 429);
      // Only the newest code works.
      await manager.query(
        `UPDATE staff_sign_in_codes SET used_at=now() WHERE credential_id=$1 AND used_at IS NULL`,
        [row.id],
      );
      await manager.query(
        `INSERT INTO staff_sign_in_codes (id, credential_id, code_hash, sent_by, expires_at)
         VALUES ($1,$2,$3,$4, now() + interval '${MINUTES} minutes')`,
        [id, row.id, this.hash(code), way],
      );
    });
    const sentTo: string[] = [];
    if (way !== 'SMS' && (await this.accepted(() => this.email(row, id, code))))
      sentTo.push(maskEmail(row.email));
    if (way !== 'EMAIL' && (await this.accepted(() => this.text(row, id, code))))
      sentTo.push(maskPhoneNumber(row.phone!));
    await this.note(
      row,
      sentTo.length ? 'STAFF_SIGN_IN_CODE_SENT' : 'STAFF_SIGN_IN_CODE_NOT_SENT',
      {
        sentBy: way,
      },
    );
    if (!sentTo.length)
      throw new ServiceUnavailableException(
        'Your sign-in code could not be sent. Wait a minute, then try again.',
      );
    return {
      statusCode: CODE_NEEDED,
      step: 'CODE',
      codeId: id,
      sentTo,
      minutes: MINUTES,
      message: 'Enter the code we sent you',
    };
  }

  private async use(
    row: LocalAdminCredential,
    given: { codeId?: string; code?: string },
  ): Promise<void> {
    const wrong = () => new BadRequestException('That code is not right. Check it and try again.');
    const over = () =>
      new BadRequestException('That code no longer works. Sign in again to get a new one.');
    if (
      typeof given.codeId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(given.codeId) ||
      typeof given.code !== 'string' ||
      !/^\d{6}$/.test(given.code.trim())
    )
      throw wrong();
    const outcome = await this.manager.transaction(async (manager) => {
      const [saved] = await manager.query<CodeRow[]>(
        `SELECT id, code_hash, tries FROM staff_sign_in_codes
          WHERE id=$1 AND credential_id=$2 AND used_at IS NULL AND expires_at > now() FOR UPDATE`,
        [given.codeId, row.id],
      );
      if (!saved || saved.tries >= MOST_TRIES) return 'OVER';
      const right = this.matches(given.code!.trim(), saved.code_hash);
      await manager.query(
        `UPDATE staff_sign_in_codes SET tries=tries+1, used_at=CASE WHEN $2 THEN now() END WHERE id=$1`,
        [saved.id, right],
      );
      return right ? 'RIGHT' : saved.tries + 1 >= MOST_TRIES ? 'OVER' : 'WRONG';
    });
    if (outcome === 'RIGHT') return this.note(row, 'STAFF_SIGN_IN_CODE_ACCEPTED', {});
    await this.note(row, 'STAFF_SIGN_IN_CODE_WRONG', {});
    throw outcome === 'OVER' ? over() : wrong();
  }

  private email(row: LocalAdminCredential, id: string, code: string) {
    return this.senders.sendEmail({
      channel: 'EMAIL',
      destination: row.email,
      subject: 'Your MonieNaija sign-in code',
      message: `Your Admin Web sign-in code is ${code}. It works for ${MINUTES} minutes.\n\nDo not share it. MonieNaija staff will never ask you for it. If you did not try to sign in, change your password.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#132b25"><p style="font-size:20px;font-weight:700;color:#0b624a;margin:0 0 16px">MonieNaija</p><p style="margin:0 0 12px">Your Admin Web sign-in code is</p><p style="font-size:34px;font-weight:700;letter-spacing:6px;margin:0 0 12px">${code}</p><p style="margin:0 0 20px">It works for ${MINUTES} minutes.</p><p style="font-size:13px;color:#52655f;margin:0">Do not share it. MonieNaija staff will never ask you for it. If you did not try to sign in, change your password.</p></div>`,
      ...this.envelope(row, id),
    });
  }

  private text(row: LocalAdminCredential, id: string, code: string) {
    return this.senders.sendSms({
      channel: 'SMS',
      destination: row.phone!,
      message: `MonieNaija: your Admin Web sign-in code is ${code}. It expires in ${MINUTES} minutes. Do not share it.`,
      ...this.envelope(row, id),
    });
  }

  /** The code itself goes only in the message; nothing else about the send may carry it. */
  private envelope(row: LocalAdminCredential, id: string) {
    return {
      payload: {},
      eventType: 'staff.sign_in_code',
      eventKey: `staff-sign-in-code:${id}`,
      recipientType: 'PHONE' as const,
      recipientId: row.id,
    };
  }

  private async accepted(send: () => Promise<NotificationSendResult>): Promise<boolean> {
    try {
      return (await send()).success;
    } catch {
      return false;
    }
  }

  private hash(code: string): string {
    const salt = randomBytes(16);
    return `${salt.toString('base64url')}$${pbkdf2Sync(code, salt, 10_000, 32, 'sha256').toString('base64url')}`;
  }

  private matches(code: string, hash: string): boolean {
    const [salt = '', digest = ''] = hash.split('$');
    const expected = Buffer.from(digest, 'base64url');
    const actual = pbkdf2Sync(code, Buffer.from(salt, 'base64url'), 10_000, 32, 'sha256');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private async note(
    row: LocalAdminCredential,
    action: string,
    newValues: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record(this.manager, {
      entityType: 'LOCAL_ADMIN_CREDENTIAL',
      entityId: row.id,
      action,
      actor: row.email,
      newValues,
    });
  }
}
