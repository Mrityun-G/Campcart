/**
 * File pickers. Permissions are requested only at the moment the student taps a button, and
 * only for what that button needs (camera OR photo library). We never read files in the
 * background, never access the microphone (videos are picked from the library or recorded by
 * the system camera UI) and never request location.
 */
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'

import type { LocalFile } from './api'

export type PickedMedia = LocalFile & { kind: 'image' | 'video'; size?: number | null; duration?: number | null }

function fromAsset(a: ImagePicker.ImagePickerAsset): PickedMedia {
  const video = a.type === 'video'
  return {
    uri: a.uri,
    name: a.fileName ?? (video ? 'video.mp4' : 'photo.jpg'),
    mimeType: a.mimeType ?? (video ? 'video/mp4' : 'image/jpeg'),
    file: (a as { file?: Blob }).file ?? null,
    kind: video ? 'video' : 'image',
    size: a.fileSize ?? null,
    duration: a.duration ?? null,
  }
}

export class PermissionDenied extends Error {}

export async function pickFromLibrary(opts: { videos?: boolean; multiple?: boolean; limit?: number } = {}): Promise<PickedMedia[]> {
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: opts.videos ? ['images', 'videos'] : ['images'],
    allowsMultipleSelection: !!opts.multiple,
    selectionLimit: opts.limit ?? (opts.multiple ? 10 : 1),
    quality: 0.85,
    exif: false, // strip location/device metadata from what we read
  })
  if (r.canceled) return []
  return r.assets.map(fromAsset)
}

export async function takePhoto(): Promise<PickedMedia | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync()
  if (!perm.granted) throw new PermissionDenied('Camera access is off for CampCart. You can turn it on in your phone settings, or choose a photo instead.')
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.85, exif: false })
  if (r.canceled || !r.assets[0]) return null
  return fromAsset(r.assets[0])
}

export async function pickDocument(types: string[] = ['application/pdf', 'image/*']): Promise<LocalFile | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: types, copyToCacheDirectory: true, multiple: false })
  if (r.canceled || !r.assets[0]) return null
  const a = r.assets[0]
  return { uri: a.uri, name: a.name, mimeType: a.mimeType ?? null, file: a.file ?? null }
}
