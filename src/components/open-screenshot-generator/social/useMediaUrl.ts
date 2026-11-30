"use client";

// Full-size addresses for the media library's files, for previews and the
// picture editor (the library's thumbnails are 360 pixels). One object URL
// per file, shared by every preview; a picture with a post's own edit gets
// its own, made once per edit.

import { useEffect, useState } from 'react';
import { editedImage } from '@/lib/social/mediaPrep';
import { mediaBlob } from '@/lib/social/store';
import type { ImageEdit } from '@/lib/social/types';

const urls = new Map<string, Promise<string | null>>();
const edited = new Map<string, Promise<string | null>>();

function urlFor(id: string): Promise<string | null> {
  let found = urls.get(id);
  if (!found) {
    found = mediaBlob(id).then((blob) => (blob ? URL.createObjectURL(blob) : null));
    urls.set(id, found);
  }
  return found;
}

function editKey(id: string, edit: ImageEdit): string {
  return `${id}|${edit.rotate}|${edit.flipX ? 1 : 0}|${edit.flipY ? 1 : 0}|${edit.crop ? [edit.crop.x, edit.crop.y, edit.crop.width, edit.crop.height].map((value) => value.toFixed(4)).join(',') : ''}`;
}

function hasEdit(edit: ImageEdit | undefined): edit is ImageEdit {
  return !!edit && (edit.rotate !== 0 || edit.flipX || edit.flipY || !!edit.crop);
}

function editedUrlFor(id: string, edit: ImageEdit, type: string): Promise<string | null> {
  const key = editKey(id, edit);
  let found = edited.get(key);
  if (!found) {
    found = mediaBlob(id).then(async (blob) => {
      if (!blob) return null;
      const result = await editedImage(blob, edit, type);
      return URL.createObjectURL(result.blob);
    });
    edited.set(key, found);
  }
  return found;
}

/** The file's own address, or null while it loads or when it's gone. */
export function useMediaUrl(id: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id) {
      setUrl(null);
      return;
    }
    let current = true;
    void urlFor(id).then((value) => current && setUrl(value));
    return () => {
      current = false;
    };
  }, [id]);
  return url;
}

/** A picture as one post shows it, with its own turn, flip and crop. */
export function useEditedUrl(id: string | undefined, type: string, edit: ImageEdit | undefined): string | null {
  const plain = useMediaUrl(hasEdit(edit) ? undefined : id);
  const [url, setUrl] = useState<string | null>(null);
  const key = id && hasEdit(edit) ? editKey(id, edit) : null;
  useEffect(() => {
    if (!id || !hasEdit(edit)) {
      setUrl(null);
      return;
    }
    let current = true;
    void editedUrlFor(id, edit, type).then((value) => current && setUrl(value));
    return () => {
      current = false;
    };
    // The key stands for the edit's values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, type]);
  return hasEdit(edit) ? url : plain;
}
