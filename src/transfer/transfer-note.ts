import { BadRequestException } from '@nestjs/common';

export const TRANSFER_NOTE_MAX_LENGTH = 60;

/** The optional note a customer adds when sending money. Blank means no note. */
export function normalizeTransferNote(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new BadRequestException('note must be text');
  // eslint-disable-next-line no-control-regex -- control bytes and markup never belong in a note
  if (/[<>\u0000-\u0008\u000b-\u001f\u007f]/.test(value))
    throw new BadRequestException('note contains characters that are not allowed');
  const note = value.trim().replace(/\s+/g, ' ');
  if (note.length > TRANSFER_NOTE_MAX_LENGTH)
    throw new BadRequestException(`note must be at most ${TRANSFER_NOTE_MAX_LENGTH} characters`);
  return note || undefined;
}
