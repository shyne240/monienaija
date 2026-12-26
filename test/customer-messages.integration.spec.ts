import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';

import { AuditService } from '../src/operations/audit.service';
import { AuditEvent } from '../src/operations/audit-event.entity';
import { CustomerMessagesService } from '../src/customer-messages/customer-messages.service';
import { NotificationInboxService } from '../src/notification/notification-inbox.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

describe('Messages staff write to customers (real PostgreSQL)', () => {
  let db: DataSource;
  let messages: CustomerMessagesService;
  let inbox: NotificationInboxService;
  const ada = randomUUID();
  const bola = randomUUID();
  const seen = async (id: string) => (await inbox.listForCustomer(id)).items;

  beforeAll(async () => {
    db = await createIntegrationDataSource('customer_messages');
    messages = new CustomerMessagesService(db, new AuditService(db.getRepository(AuditEvent)));
    inbox = new NotificationInboxService(db);
    for (const [id, level] of [
      [ada, 'LEVEL_1'],
      [bola, 'LEVEL_2'],
    ] as const)
      await db.query(
        `INSERT INTO customers (id, reference, customer_type, status, kyc_status, kyc_level, created_at)
         VALUES ($1,$2,'INDIVIDUAL','ACTIVE','APPROVED',$3,now()-interval '1 day')`,
        [id, `cm-${id.slice(0, 8)}`, level],
      );
  });
  afterAll(async () => destroyIntegrationDataSource(db));

  it('a message to everyone waits for a second person, then every customer sees it', async () => {
    const asked = await messages.write('writer', {
      title: 'New service hours',
      body: 'Our support team now answers until 9pm.',
      audience: 'ALL',
    });
    expect(asked).toMatchObject({ status: 'WAITING', audienceName: 'Everyone' });
    expect(await seen(ada)).toHaveLength(0);
    await expect(messages.approve('writer', asked.id)).rejects.toThrow('another person');
    expect(await messages.approve('checker', asked.id)).toMatchObject({ status: 'SENT' });
    for (const id of [ada, bola])
      expect(await seen(id)).toEqual([
        expect.objectContaining({
          type: 'customer.message',
          title: 'New service hours',
          message: 'Our support team now answers until 9pm.',
          reference: null,
        }),
      ]);
    await expect(messages.approve('checker', asked.id)).rejects.toThrow('already decided');
    expect(await messages.stop('writer', asked.id)).toMatchObject({ status: 'STOPPED' });
    expect(await seen(ada)).toHaveLength(0);
  });

  it('reaches only the chosen KYC level, and not people who joined afterwards', async () => {
    const asked = await messages.write('writer', {
      title: 'For level two',
      body: 'Your sending limit is higher now.',
      audience: 'KYC_LEVEL',
      audienceValue: 'LEVEL_2',
    });
    expect(asked.people).toBe(1);
    await messages.approve('checker', asked.id);
    expect(await seen(ada)).toHaveLength(0);
    expect(await seen(bola)).toHaveLength(1);
    const later = randomUUID();
    await db.query(
      `INSERT INTO customers (id, reference, customer_type, status, kyc_status, kyc_level, created_at)
       VALUES ($1,$2,'INDIVIDUAL','ACTIVE','APPROVED','LEVEL_2',now()+interval '1 second')`,
      [later, `cm-${later.slice(0, 8)}`],
    );
    expect(await seen(later)).toHaveLength(0);
    await messages.stop('checker', asked.id);
  });

  it('one customer gets it at once; a refused or future message is not shown', async () => {
    const one = await messages.write('writer', {
      title: 'About your case',
      body: 'We have solved your case.',
      audience: 'CUSTOMER',
      audienceValue: ada,
    });
    expect(one.status).toBe('SENT');
    expect((await seen(ada)).map((item) => item.title)).toEqual(['About your case']);
    expect(await seen(bola)).toHaveLength(0);
    const no = await messages.write('writer', {
      title: 'Wrong one',
      body: 'Not this.',
      audience: 'ALL',
    });
    expect(await messages.refuse('checker', no.id, 'Wrong facts')).toMatchObject({
      status: 'REFUSED',
      refusedBecause: 'Wrong facts',
    });
    const future = await messages.write('writer', {
      title: 'Tomorrow',
      body: 'We are open tomorrow.',
      audience: 'ALL',
      sendAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(await messages.approve('checker', future.id)).toMatchObject({ status: 'SCHEDULED' });
    expect((await seen(ada)).map((item) => item.title)).toEqual(['About your case']);
    await messages.stop('writer', future.id);
    await messages.stop('writer', one.id);
  });

  it('refuses links, requests for codes and empty groups', async () => {
    const send = (body: string, audience = 'ALL', audienceValue?: string) =>
      messages.write('writer', { title: 'Hello there', body, audience, audienceValue });
    await expect(send('Visit https://bad.example now')).rejects.toThrow('Links');
    await expect(send('Please send us your PIN today')).rejects.toThrow('PIN');
    await expect(send('Hello', 'CUSTOMER_CLASS', 'NO_SUCH')).rejects.toThrow('class of service');
    await expect(send('Hello', 'KYC_LEVEL', 'LEVEL_3')).rejects.toThrow('No customer');
    await expect(send('Never share your PIN with anyone.')).resolves.toMatchObject({
      status: 'WAITING',
    });
  });

  it('approved wording changes the automatic money message; saved wordings can be kept', async () => {
    await db
      .query(
        `INSERT INTO customer_funding_requests
         (id, customer_id, wallet_id, amount_minor, currency, reference, status, maker_id, approver_id, approved_at, created_at, updated_at)
       SELECT gen_random_uuid(), $1, gen_random_uuid(), 250000, 'NGN', 'cm-fund', 'APPROVED', 'm', 'c', now(), now(), now()`,
        [ada],
      )
      .catch(() => undefined);
    await expect(
      messages.writeWording('writer', {
        eventKey: 'money.funded',
        title: 'Money in',
        body: 'You have {balance}.',
      }),
    ).rejects.toThrow('{balance} cannot be used');
    const asked = await messages.writeWording('writer', {
      eventKey: 'money.funded',
      title: 'Money in',
      body: 'Good news! {amount} is in your wallet.',
    });
    expect(asked).toMatchObject({
      status: 'WAITING',
      example: 'Good news! ₦2,500.00 is in your wallet.',
    });
    await messages.approve('checker', asked.id);
    const funded = (await messages.wordings()).items.find((w) => w.eventKey === 'money.funded');
    expect(funded).toMatchObject({ title: 'Money in', waiting: false });

    const saved = await messages.saveTemplate('writer', {
      name: 'Holiday',
      title: 'Happy holidays',
      body: 'We are open as usual.',
    });
    await expect(
      messages.saveTemplate('writer', { name: 'holiday', title: 'Another', body: 'Another one' }),
    ).rejects.toThrow('already a saved wording');
    expect(
      await messages.saveTemplate(
        'writer',
        { name: 'Holiday', title: 'Happy new year', body: 'We are open as usual.' },
        saved.id,
      ),
    ).toMatchObject({ title: 'Happy new year' });
    await messages.removeTemplate('writer', saved.id);
    expect((await messages.templates()).items).toHaveLength(0);
  });
});
