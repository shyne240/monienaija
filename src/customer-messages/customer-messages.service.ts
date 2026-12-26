import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { AuditService } from '../operations/audit.service';
import {
  fillWording,
  MONEY_WORDINGS,
  SAMPLE_BLANKS,
  wordingProblem,
} from './money-message-wording';

export type Audience = 'ALL' | 'KYC_LEVEL' | 'CUSTOMER_CLASS' | 'CUSTOMER';
interface MessageRow {
  id: string;
  kind: 'MESSAGE' | 'WORDING';
  title: string;
  body: string;
  audience: Audience | null;
  audience_value: string | null;
  event_key: string | null;
  send_at: Date | null;
  ends_at: Date | null;
  status: string;
  people: number | null;
  published_at: Date | null;
  created_by: string;
  created_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  stopped_by: string | null;
  stopped_at: Date | null;
  audience_name: string | null;
}
interface TemplateRow {
  id: string;
  name: string;
  title: string;
  body: string;
  updated_by: string;
  updated_at: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEVELS = ['NONE', 'LEVEL_1', 'LEVEL_2', 'LEVEL_3'];
const LEVEL_NAMES: Record<string, string> = {
  NONE: 'No KYC level yet',
  LEVEL_1: 'Level 1',
  LEVEL_2: 'Level 2',
  LEVEL_3: 'Level 3',
};

/** The class a customer is in right now: the same rule the fees and limits use. */
const CLASS_OF_CUSTOMER = `(SELECT k.code FROM customer_class_assignments a
   JOIN customer_classes k ON k.id=a.class_id
  WHERE a.customer_id=c.id AND a.is_active AND a.deleted_at IS NULL AND a.effective_from <= now()
    AND (a.effective_to IS NULL OR now() < a.effective_to)
    AND k.deleted_at IS NULL AND k.enabled AND k.status='ACTIVE'
  ORDER BY a.precedence DESC, a.effective_from DESC, a.created_at DESC, a.id DESC LIMIT 1)`;

/** Which messages one customer sees. `m` is the message, `c` the customer. */
export const MESSAGE_IS_FOR_CUSTOMER = `(
  m.audience='ALL'
  OR (m.audience='CUSTOMER' AND m.audience_value=c.id::text)
  OR (m.audience='KYC_LEVEL' AND m.audience_value=c.kyc_level::text)
  OR (m.audience='CUSTOMER_CLASS' AND m.audience_value=${CLASS_OF_CUSTOMER}))`;

@Injectable()
export class CustomerMessagesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  /** Who can be chosen, and how many customers each choice reaches today. */
  async choices() {
    const levels = await this.dataSource.query<Array<{ level: string; people: string }>>(
      `SELECT kyc_level::text AS level, count(*)::text AS people FROM customers
        WHERE deleted_at IS NULL GROUP BY 1`,
    );
    const classes = await this.dataSource.query<
      Array<{ code: string; name: string; people: string }>
    >(
      `SELECT k.code, k.name, count(c.id)::text AS people FROM customer_classes k
         LEFT JOIN customers c ON c.deleted_at IS NULL AND k.code=${CLASS_OF_CUSTOMER}
        WHERE k.deleted_at IS NULL AND k.enabled AND k.status='ACTIVE'
        GROUP BY k.code, k.name ORDER BY k.name`,
    );
    return {
      everyone: levels.reduce((sum, row) => sum + Number(row.people), 0),
      levels: LEVELS.map((level) => ({
        value: level,
        name: LEVEL_NAMES[level]!,
        people: Number(levels.find((row) => row.level === level)?.people ?? 0),
      })),
      classes: classes.map((row) => ({
        value: row.code,
        name: row.name,
        people: Number(row.people),
      })),
    };
  }

  async list(statusRaw?: string, pageRaw?: string) {
    const status = statusRaw?.trim() || null;
    if (status && !['WAITING', 'APPROVED', 'REFUSED', 'STOPPED'].includes(status))
      throw new BadRequestException('Choose a status from the list.');
    const page = Number(pageRaw ?? '1');
    if (!Number.isSafeInteger(page) || page < 1 || page > 10_000)
      throw new BadRequestException('That page does not exist.');
    const rows = await this.dataSource.query<MessageRow[]>(
      `${this.rows()} WHERE ($1::text IS NULL OR m.status=$1)
        ORDER BY m.created_at DESC, m.id DESC LIMIT 21 OFFSET $2`,
      [status, (page - 1) * 20],
    );
    return {
      page,
      hasMore: rows.length > 20,
      items: rows.slice(0, 20).map((row) => this.view(row)),
    };
  }

  /**
   * Saves a message. A message to one customer goes out at once, as staff text messages to one
   * customer already do; a message to a group or to everyone waits for a second person.
   */
  async write(
    actor: string,
    input: {
      title: unknown;
      body: unknown;
      audience: unknown;
      audienceValue?: unknown;
      sendAt?: unknown;
      endsAt?: unknown;
    },
  ) {
    const title = this.text(input.title, 'title', 3, 60);
    const body = this.text(input.body, 'message', 3, 500);
    const audience = input.audience;
    if (
      audience !== 'ALL' &&
      audience !== 'KYC_LEVEL' &&
      audience !== 'CUSTOMER_CLASS' &&
      audience !== 'CUSTOMER'
    )
      throw new BadRequestException('Choose who gets the message.');
    const value = typeof input.audienceValue === 'string' ? input.audienceValue.trim() : '';
    if (audience === 'ALL' ? value : !value)
      throw new BadRequestException('Choose who gets the message.');
    const sendAt = this.when(input.sendAt, 'The time to send');
    const endsAt = this.when(input.endsAt, 'The time to stop showing it');
    if (sendAt && sendAt.getTime() <= Date.now())
      throw new BadRequestException('The time to send must be later than now.');
    if (endsAt && endsAt.getTime() <= (sendAt?.getTime() ?? Date.now()))
      throw new BadRequestException('The time to stop showing it must be after it is sent.');
    return this.dataSource.transaction(async (manager) => {
      const people = await this.reach(manager, audience, value);
      const one = audience === 'CUSTOMER';
      const [row] = await manager.query<Array<{ id: string }>>(
        `INSERT INTO customer_messages
          (kind,title,body,audience,audience_value,send_at,ends_at,status,people,published_at,created_by)
         VALUES ('MESSAGE',$1,$2,$3,$4,$5,$6,$7::text,$8,
           CASE WHEN $7::text='APPROVED' THEN COALESCE($5::timestamptz, now()) END,$9) RETURNING id`,
        [
          title,
          body,
          audience,
          value || null,
          sendAt,
          endsAt,
          one ? 'APPROVED' : 'WAITING',
          people,
          actor,
        ],
      );
      await this.note(
        manager,
        row!.id,
        one ? 'CUSTOMER_MESSAGE_SENT' : 'CUSTOMER_MESSAGE_REQUESTED',
        actor,
        {
          title,
          audience,
          audienceValue: value || null,
          people,
        },
      );
      return this.one(manager, row!.id);
    });
  }

  /** Staff's own words for an automatic message. They replace the old ones once approved. */
  async writeWording(actor: string, input: { eventKey: unknown; title: unknown; body: unknown }) {
    const eventKey = typeof input.eventKey === 'string' ? input.eventKey : '';
    if (!MONEY_WORDINGS[eventKey])
      throw new BadRequestException('Choose one of the automatic messages.');
    const title = this.text(input.title, 'title', 3, 60);
    const body = this.text(input.body, 'message', 3, 500);
    const problem = wordingProblem(eventKey, body);
    if (problem) throw new BadRequestException(problem);
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`wording:${eventKey}`]);
      const waiting = await manager.query<unknown[]>(
        `SELECT 1 FROM customer_messages WHERE kind='WORDING' AND event_key=$1 AND status='WAITING'`,
        [eventKey],
      );
      if (waiting.length)
        throw new ConflictException(
          'A new wording for this message is already waiting for approval.',
        );
      const [row] = await manager.query<Array<{ id: string }>>(
        `INSERT INTO customer_messages (kind,title,body,event_key,created_by)
         VALUES ('WORDING',$1,$2,$3,$4) RETURNING id`,
        [title, body, eventKey, actor],
      );
      await this.note(manager, row!.id, 'CUSTOMER_MESSAGE_WORDING_REQUESTED', actor, {
        eventKey,
        title,
      });
      return this.one(manager, row!.id);
    });
  }

  async approve(actor: string, id: string) {
    return this.dataSource.transaction(async (manager) => {
      const row = await this.locked(manager, id);
      this.assertCanDecide(actor, row);
      if (row.ends_at && row.ends_at.getTime() <= Date.now())
        throw new ConflictException(
          'The time to stop showing this message has already passed. Refuse it.',
        );
      if (row.kind === 'WORDING') {
        await manager.query(
          `INSERT INTO customer_message_wordings (event_key,title,body,updated_by)
           VALUES ($1,$2,$3,$4) ON CONFLICT (event_key)
           DO UPDATE SET title=EXCLUDED.title, body=EXCLUDED.body,
             updated_by=EXCLUDED.updated_by, updated_at=now()`,
          [row.event_key, row.title, row.body, row.created_by],
        );
        await manager.query(
          `UPDATE customer_messages SET status='APPROVED', decided_by=$2, decided_at=now() WHERE id=$1`,
          [id, actor],
        );
      } else {
        const people = await this.reach(manager, row.audience!, row.audience_value ?? '');
        await manager.query(
          `UPDATE customer_messages SET status='APPROVED', decided_by=$2, decided_at=now(), people=$3,
             published_at=GREATEST(COALESCE(send_at, now()), now()) WHERE id=$1`,
          [id, actor, people],
        );
      }
      await this.note(manager, id, 'CUSTOMER_MESSAGE_APPROVED', actor, { title: row.title });
      return this.one(manager, id);
    });
  }

  async refuse(actor: string, id: string, reasonRaw: unknown) {
    const reason = this.text(reasonRaw, 'reason', 3, 500);
    return this.dataSource.transaction(async (manager) => {
      const row = await this.locked(manager, id);
      this.assertCanDecide(actor, row);
      await manager.query(
        `UPDATE customer_messages SET status='REFUSED', decided_by=$2, decided_at=now(),
           decision_note=$3 WHERE id=$1`,
        [id, actor, reason],
      );
      await this.note(manager, id, 'CUSTOMER_MESSAGE_REFUSED', actor, { title: row.title, reason });
      return this.one(manager, id);
    });
  }

  /** Takes a sent or waiting message away. Customers no longer see it. */
  async stop(actor: string, id: string) {
    return this.dataSource.transaction(async (manager) => {
      const row = await this.locked(manager, id);
      if (row.kind !== 'MESSAGE')
        throw new ConflictException('Ask for a new wording instead of stopping this one.');
      if (row.status === 'STOPPED')
        throw new ConflictException('This message was already stopped.');
      if (row.status === 'REFUSED') throw new ConflictException('This message was refused.');
      await manager.query(
        `UPDATE customer_messages SET status='STOPPED', stopped_by=$2, stopped_at=now(),
           published_at=COALESCE(published_at, now()) WHERE id=$1`,
        [id, actor],
      );
      await this.note(manager, id, 'CUSTOMER_MESSAGE_STOPPED', actor, { title: row.title });
      return this.one(manager, id);
    });
  }

  async templates() {
    const rows = await this.dataSource.query<TemplateRow[]>(
      `SELECT id,name,title,body,updated_by,updated_at FROM customer_message_templates
        WHERE deleted_at IS NULL ORDER BY lower(name)`,
    );
    return { items: rows.map((row) => this.template(row)) };
  }

  async saveTemplate(
    actor: string,
    input: { name: unknown; title: unknown; body: unknown },
    id?: string,
  ) {
    const name = this.text(input.name, 'name', 2, 60);
    const title = this.text(input.title, 'title', 3, 60);
    const body = this.text(input.body, 'message', 3, 500);
    if (id !== undefined && !UUID.test(id))
      throw new NotFoundException('That wording was not found.');
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext('customer-message-templates'))`);
      const same = await manager.query<unknown[]>(
        `SELECT 1 FROM customer_message_templates
          WHERE deleted_at IS NULL AND lower(name)=lower($1) AND ($2::uuid IS NULL OR id<>$2::uuid)`,
        [name, id ?? null],
      );
      if (same.length)
        throw new ConflictException('There is already a saved wording with this name.');
      const rows = await manager.query<TemplateRow[] | [TemplateRow[], number]>(
        id
          ? `UPDATE customer_message_templates SET name=$1,title=$2,body=$3,updated_by=$4,updated_at=now()
              WHERE id=$5 AND deleted_at IS NULL RETURNING *`
          : `INSERT INTO customer_message_templates (name,title,body,updated_by)
             VALUES ($1,$2,$3,$4) RETURNING *`,
        id ? [name, title, body, actor, id] : [name, title, body, actor],
      );
      const row = (id ? (rows as [TemplateRow[], number])[0][0] : (rows as TemplateRow[])[0]) as
        | TemplateRow
        | undefined;
      if (!row) throw new NotFoundException('That wording was not found.');
      await this.note(manager, row.id, 'CUSTOMER_MESSAGE_TEMPLATE_SAVED', actor, { name });
      return this.template(row);
    });
  }

  async removeTemplate(actor: string, id: string) {
    if (!UUID.test(id)) throw new NotFoundException('That wording was not found.');
    await this.dataSource.transaction(async (manager) => {
      const [, changed] = await manager.query<[unknown[], number]>(
        `UPDATE customer_message_templates SET deleted_at=now(), updated_by=$2
          WHERE id=$1 AND deleted_at IS NULL`,
        [id, actor],
      );
      if (!changed) throw new NotFoundException('That wording was not found.');
      await this.note(manager, id, 'CUSTOMER_MESSAGE_TEMPLATE_REMOVED', actor, {});
    });
    return { removed: true };
  }

  /** The automatic money messages with the words in use now. */
  async wordings() {
    const saved = await this.dataSource.query<
      Array<{ event_key: string; title: string; body: string; updated_at: Date }>
    >(`SELECT event_key,title,body,updated_at FROM customer_message_wordings`);
    const waiting = await this.dataSource.query<Array<{ event_key: string }>>(
      `SELECT event_key FROM customer_messages WHERE kind='WORDING' AND status='WAITING'`,
    );
    return {
      items: Object.entries(MONEY_WORDINGS).map(([eventKey, standard]) => {
        const own = saved.find((row) => row.event_key === eventKey);
        const title = own?.title ?? standard.title;
        const body = own?.body ?? standard.body;
        return {
          eventKey,
          name: standard.name,
          title,
          body,
          blanks: standard.blanks,
          standard: { title: standard.title, body: standard.body },
          changedAt: own?.updated_at ?? null,
          waiting: waiting.some((row) => row.event_key === eventKey),
          example: fillWording(body, SAMPLE_BLANKS),
        };
      }),
    };
  }

  private async reach(manager: EntityManager, audience: Audience, value: string): Promise<number> {
    if (audience === 'KYC_LEVEL' && !LEVELS.includes(value))
      throw new BadRequestException('Choose a KYC level from the list.');
    if (audience === 'CUSTOMER' && !UUID.test(value))
      throw new BadRequestException('Choose the customer from the list.');
    if (audience === 'CUSTOMER_CLASS') {
      const found = await manager.query<unknown[]>(
        `SELECT 1 FROM customer_classes WHERE code=$1 AND deleted_at IS NULL AND enabled AND status='ACTIVE'`,
        [value],
      );
      if (!found.length) throw new BadRequestException('Choose a class of service from the list.');
    }
    const [row] = await manager.query<Array<{ people: string }>>(
      `SELECT count(*)::text AS people FROM customers c,
          (SELECT $1::text AS audience, $2::text AS audience_value) m
        WHERE c.deleted_at IS NULL AND ${MESSAGE_IS_FOR_CUSTOMER}`,
      [audience, value || null],
    );
    const people = Number(row?.people ?? 0);
    if (audience === 'CUSTOMER' && !people) throw new NotFoundException('Customer not found.');
    if (!people) throw new BadRequestException('No customer is in this group today.');
    return people;
  }

  private assertCanDecide(actor: string, row: MessageRow): void {
    if (row.status !== 'WAITING')
      throw new ConflictException('This request was already decided. Refresh the list.');
    if (row.created_by === actor)
      throw new ConflictException('You wrote this one, so another person must decide it.');
  }

  private async locked(manager: EntityManager, id: string): Promise<MessageRow> {
    if (!UUID.test(id)) throw new NotFoundException('That message was not found.');
    const [row] = await manager.query<MessageRow[]>(
      `SELECT * FROM customer_messages WHERE id=$1 FOR UPDATE`,
      [id],
    );
    if (!row) throw new NotFoundException('That message was not found.');
    return row;
  }

  private async one(manager: EntityManager, id: string) {
    const [row] = await manager.query<MessageRow[]>(`${this.rows()} WHERE m.id=$1`, [id]);
    return this.view(row!);
  }

  private rows(): string {
    return `SELECT m.*, CASE m.audience
        WHEN 'CUSTOMER' THEN (SELECT p.display_name FROM customer_profiles p
            WHERE p.customer_id::text=m.audience_value AND p.is_active LIMIT 1)
        WHEN 'CUSTOMER_CLASS' THEN (SELECT k.name FROM customer_classes k WHERE k.code=m.audience_value
            ORDER BY k.deleted_at NULLS FIRST LIMIT 1) END AS audience_name
      FROM customer_messages m`;
  }

  private view(row: MessageRow) {
    const now = Date.now();
    const shows =
      row.kind === 'WORDING'
        ? row.status
        : row.status !== 'APPROVED'
          ? row.status
          : row.published_at!.getTime() > now
            ? 'SCHEDULED'
            : row.ends_at && row.ends_at.getTime() <= now
              ? 'ENDED'
              : 'SENT';
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      audience: row.audience,
      audienceValue: row.audience_value,
      audienceName:
        row.kind === 'WORDING'
          ? (MONEY_WORDINGS[row.event_key!]?.name ?? 'Automatic message')
          : row.audience === 'ALL'
            ? 'Everyone'
            : row.audience === 'KYC_LEVEL'
              ? (LEVEL_NAMES[row.audience_value!] ?? 'One KYC level')
              : (row.audience_name ?? 'One customer'),
      eventKey: row.event_key,
      example: row.kind === 'WORDING' ? fillWording(row.body, SAMPLE_BLANKS) : null,
      people: row.people,
      sendAt: row.send_at,
      endsAt: row.ends_at,
      status: shows,
      sentAt: row.kind === 'MESSAGE' ? row.published_at : null,
      createdBy: row.created_by,
      createdAt: row.created_at,
      decidedBy: row.decided_by,
      decidedAt: row.decided_at,
      refusedBecause: row.decision_note,
      stoppedBy: row.stopped_by,
      stoppedAt: row.stopped_at,
    };
  }

  private template(row: TemplateRow) {
    return {
      id: row.id,
      name: row.name,
      title: row.title,
      body: row.body,
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    };
  }

  private note(
    manager: EntityManager,
    entityId: string,
    action: string,
    actor: string,
    newValues: Record<string, unknown>,
  ) {
    return this.audit.record(manager, {
      entityType: 'CUSTOMER_MESSAGE',
      entityId,
      action,
      actor,
      newValues,
    });
  }

  private when(value: unknown, name: string): Date | null {
    if (value === undefined || value === null || value === '') return null;
    const date = typeof value === 'string' ? new Date(value) : new Date(NaN);
    if (!Number.isFinite(date.getTime()))
      throw new BadRequestException(`${name} is not a correct date and time.`);
    return date;
  }

  private text(value: unknown, name: string, least: number, most: number): string {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text.length < least)
      throw new BadRequestException(`Write the ${name}. It needs at least ${least} letters.`);
    if (text.length > most)
      throw new BadRequestException(`The ${name} is too long. Use ${most} letters or fewer.`);
    // Customers must never learn to trust links or requests for codes that arrive in a message.
    if (/https?:\/\/|www\./i.test(text))
      throw new BadRequestException('Links cannot be sent. Scammers use them to trick customers.');
    if (
      /\b(?:send|share|reply with|give|tell)\b[^.!?]{0,40}\b(?:passcode|password|pin|otp|bvn|nin|cvv)\b/i.test(
        text,
      ) &&
      !/\b(?:never|do not|don['’]t|not)\b/i.test(text)
    )
      throw new BadRequestException(
        'A message cannot ask customers for their passcode, PIN, code, BVN or NIN.',
      );
    return text;
  }
}
