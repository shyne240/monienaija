import type { RefObject } from 'react';
import { Platform, type View } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';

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

/** Opens the share sheet with the receipt as a PDF. */
export async function shareReceiptPdf(card: RefObject<View>, name: string): Promise<void> {
  const made = await receiptPdf(card);
  const named = FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}${name}.pdf` : made;
  if (named !== made) await FileSystem.copyAsync({ from: made, to: named });
  if (!(await Sharing.isAvailableAsync())) throw new Error('SHARING_UNAVAILABLE');
  await Sharing.shareAsync(named, {
    mimeType: 'application/pdf',
    UTI: 'com.adobe.pdf',
    dialogTitle: 'Share receipt',
  });
}

/** Saves the PDF where the customer chooses. iPhones offer "Save to Files" in the share sheet. */
export async function saveReceiptPdf(card: RefObject<View>, name: string): Promise<void> {
  if (Platform.OS !== 'android') return shareReceiptPdf(card, name);
  const made = await receiptPdf(card);
  const folder = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!folder.granted) throw new Error('CANCELLED');
  const target = await FileSystem.StorageAccessFramework.createFileAsync(
    folder.directoryUri,
    name,
    'application/pdf',
  );
  await FileSystem.writeAsStringAsync(
    target,
    await FileSystem.readAsStringAsync(made, { encoding: FileSystem.EncodingType.Base64 }),
    { encoding: FileSystem.EncodingType.Base64 },
  );
}
