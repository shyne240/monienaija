import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

const base64 = () => ({ encoding: FileSystem.EncodingType.Base64 });

/** Opens the share sheet with a PDF under a readable name. */
export async function sharePdf(contentBase64: string, name: string): Promise<void> {
  if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync()))
    throw new Error('SHARING_UNAVAILABLE');
  const file = `${FileSystem.cacheDirectory}${name}.pdf`;
  await FileSystem.writeAsStringAsync(file, contentBase64, base64());
  await Sharing.shareAsync(file, {
    mimeType: 'application/pdf',
    UTI: 'com.adobe.pdf',
    dialogTitle: name,
  });
}

/** Saves a PDF where the customer chooses. iPhones offer "Save to Files" in the share sheet. */
export async function savePdf(contentBase64: string, name: string): Promise<void> {
  if (Platform.OS !== 'android') return sharePdf(contentBase64, name);
  const folder = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!folder.granted) throw new Error('CANCELLED');
  const target = await FileSystem.StorageAccessFramework.createFileAsync(
    folder.directoryUri,
    name,
    'application/pdf',
  );
  await FileSystem.writeAsStringAsync(target, contentBase64, base64());
}
