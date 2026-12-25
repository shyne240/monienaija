import type { RefObject } from 'react';
import type { View } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';

import { savePdf, sharePdf } from './pdf-file';

/** Draws the receipt card as a PNG named after its reference. */
async function receiptImage(card: RefObject<View>, name: string): Promise<string> {
  const drawn = await captureRef(card, { format: 'png', quality: 1, result: 'tmpfile' });
  const directory = FileSystem.cacheDirectory;
  if (!directory) return drawn;
  const named = `${directory}${name}.png`;
  await FileSystem.copyAsync({ from: drawn, to: named });
  return named;
}

/**
 * Saves the receipt picture to the phone's photos. Only permission to add a picture is asked for
 * (older Android only); the app never asks to read the customer's photos.
 */
export async function saveReceiptImage(card: RefObject<View>, name: string): Promise<void> {
  const image = await receiptImage(card, name);
  const permission = await MediaLibrary.requestPermissionsAsync(true);
  if (!permission.granted) throw new Error('PHOTO_PERMISSION');
  await MediaLibrary.saveToLibraryAsync(image);
}

/** Opens the phone's share sheet with the receipt picture attached. */
export async function shareReceiptImage(card: RefObject<View>, name: string): Promise<void> {
  const image = await receiptImage(card, name);
  if (!(await Sharing.isAvailableAsync())) throw new Error('SHARING_UNAVAILABLE');
  await Sharing.shareAsync(image, {
    mimeType: 'image/png',
    UTI: 'public.png',
    dialogTitle: 'Share receipt',
  });
}

/** PDFs can be made on phones. */
export const RECEIPT_PDF_AVAILABLE = true;

/** One page, exactly the size of the receipt, holding the same picture the customer sees. */
async function receiptPdf(card: RefObject<View>): Promise<string> {
  const picture = await captureRef(card, { format: 'png', quality: 1, result: 'base64' });
  const { width, height } = await new Promise<{ width: number; height: number }>(
    (resolve, reject) => {
      if (!card.current) reject(new Error('RECEIPT_NOT_READY'));
      else
        card.current.measure((_x, _y, w, h) =>
          resolve({ width: Math.ceil(w), height: Math.ceil(h) }),
        );
    },
  );
  const { uri } = await Print.printToFileAsync({
    width,
    height,
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    html: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>@page{size:${width}px ${height}px;margin:0}html,body{margin:0;padding:0}img{display:block;width:100%;page-break-inside:avoid}</style></head><body><img alt="MonieNaija receipt" src="data:image/png;base64,${picture}"></body></html>`,
  });
  return uri;
}

const readBase64 = (uri: string) =>
  FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });

/** Opens the share sheet with the receipt as a PDF. */
export async function shareReceiptPdf(card: RefObject<View>, name: string): Promise<void> {
  await sharePdf(await readBase64(await receiptPdf(card)), name);
}

/** Saves the receipt PDF where the customer chooses. */
export async function saveReceiptPdf(card: RefObject<View>, name: string): Promise<void> {
  await savePdf(await readBase64(await receiptPdf(card)), name);
}
