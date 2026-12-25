import { ConflictException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { PaymentType } from './payment.enums';

/**
 * Customer-facing reference: a plain number of at least six digits, counting upwards (000109,
 * 000110 …). It grows to seven digits on its own after 999999. Earlier records keep the MN form
 * already printed on their receipts.
 */
export async function nextPaymentReference(manager: EntityManager): Promise<string> {
  const result: unknown = await manager.query(
    `SELECT nextval('payment_reference_sequence')::text AS sequence`,
  );
  const first: unknown = Array.isArray(result) ? result[0] : undefined;
  const sequence =
    typeof first === 'object' && first !== null && 'sequence' in first ? first.sequence : undefined;
  if (typeof sequence !== 'string' || sequence.length === 0) {
    throw new ConflictException('Payment reference sequence is unavailable');
  }
  return sequence.padStart(6, '0');
}

@Injectable()
export class PaymentReferenceService {
  async nextReference(
    manager: EntityManager,
    paymentType: PaymentType,
    paymentId: string,
  ): Promise<string> {
    const reference = await nextPaymentReference(manager);
    await manager.query(
      `INSERT INTO payment_references (reference, payment_type, payment_id)
       VALUES ($1, $2, $3)`,
      [reference, paymentType, paymentId],
    );
    return reference;
  }
}
