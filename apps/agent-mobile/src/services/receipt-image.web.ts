import type { RefObject } from 'react';
import type { View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

/** Browser build: downloads the same receipt picture through the browser. */
export async function saveReceiptImage(card: RefObject<View>, name: string): Promise<void> {
  const link = document.createElement('a');
  link.href = await captureRef(card, { format: 'png', quality: 1, result: 'data-uri' });
  link.download = `${name}.png`;
  link.click();
}

export const shareReceiptImage = saveReceiptImage;

/** The browser build offers the picture only. */
export const RECEIPT_PDF_AVAILABLE = false;
export const saveReceiptPdf = saveReceiptImage;
export const shareReceiptPdf = saveReceiptImage;
