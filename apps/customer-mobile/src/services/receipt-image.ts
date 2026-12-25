import type { RefObject } from 'react';
import type { View } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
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
