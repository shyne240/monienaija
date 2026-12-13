import { createHash } from 'node:crypto';

import { BadRequestException } from '@nestjs/common';

/**
 * ARENA 22 — structural validation of a Firebase service-account document at the governance
 * boundary (proposal/activation), never at send time only.
 *
 * Nothing here returns secret material: the fingerprint is a SHA-256 prefix of the PUBLIC
 * `client_email`, so an operator can confirm which service account is active without the private
 * key ever leaving the encrypted envelope.
 */
export interface PushServiceAccountShape {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

const PROJECT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,62}$/;
const CLIENT_EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/;

export function parsePushServiceAccount(raw: string): PushServiceAccountShape {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException('PUSH credential must be a service-account JSON document.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BadRequestException('PUSH credential must be a service-account JSON document.');
  }
  const doc = parsed as Record<string, unknown>;
  const projectId = doc.project_id;
  const clientEmail = doc.client_email;
  const privateKey = doc.private_key;
  if (typeof projectId !== 'string' || !PROJECT_ID_PATTERN.test(projectId)) {
    throw new BadRequestException('service-account project_id is missing or invalid.');
  }
  if (typeof clientEmail !== 'string' || !CLIENT_EMAIL_PATTERN.test(clientEmail)) {
    throw new BadRequestException(
      'service-account client_email is not a Firebase service account.',
    );
  }
  if (typeof privateKey !== 'string' || !privateKey.includes('BEGIN PRIVATE KEY')) {
    throw new BadRequestException('service-account private_key is missing or not a PEM key.');
  }
  if (doc.type !== undefined && doc.type !== 'service_account') {
    throw new BadRequestException('credential is not a service-account document.');
  }
  return { projectId, clientEmail, privateKey };
}

/** Non-reversible, non-secret identifier of the active service account (public email only). */
export function parsePushServiceAccountFingerprint(raw: string): string {
  const shape = parsePushServiceAccount(raw);
  return `****${createHash('sha256').update(shape.clientEmail).digest('hex').slice(0, 4)}`;
}
