import { useState } from 'react';
import { shortReference } from '../utils/short-reference';

/**
 * A record's number, shortened so it can be read. Pressing it copies the full number, because some
 * searches and requests need all of it.
 */
export function RecordNumber({ value }: { value: string | null | undefined }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  const short = shortReference(value);
  if (short === value) return <>{value}</>;
  return (
    <span
      title={copied ? 'Copied' : 'Press to copy the full number'}
      data-full-number={value}
      style={{ cursor: 'copy' }}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Copied' : short}
    </span>
  );
}
