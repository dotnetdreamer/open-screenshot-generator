// Keeping a part of the app the same on every computer a person uses, through
// a place that holds it: their own Google Drive or GitHub, or this product's
// own server when it has that switched on.
//
// Everything that syncs goes through a SyncRemote, so the product code (Social
// first) never asks which place it is talking to, and a new place is one
// implementation: src/lib/account/providers/github.ts and googleDrive.ts for
// the person's own storage, src/lib/cloud/syncRemote.ts for the server.
//
// A place holds folders, one per namespace ("social"). A folder holds JSON
// documents by name and blobs by key. Each computer writes only its own
// document (records.ts), so two computers never overwrite each other's: none
// of the places offers a conditional write (Drive v3 takes no If-Match, a gist
// PATCH takes no precondition), and a document per computer is the design
// that doesn't need one.

/** Where synced data lives. */
export type SyncPlace = 'google' | 'github' | 'server';

export interface SyncRemote {
  place: SyncPlace;
  /** For the UI: Google Drive, GitHub, or the app's cloud. */
  label: string;
  /** The account it belongs to. Data kept with one account never moves to another unasked (src/lib/social/sync.ts). */
  owner: string;
  /** That account as the person knows it, for the UI: a name or an email. */
  who: string;
  /** The biggest blob it keeps (a gist file is 10 MB once base64 is paid for); bigger ones stay where they are. */
  maxBlobBytes: number;
  /** How many blobs a folder holds at most (a gist holds 300 files, documents included), or Infinity. */
  maxBlobs: number;
  /** The folder for a namespace, as it is now; null when it was never made. Nothing is made by reading. */
  read(namespace: string, signal?: AbortSignal): Promise<SyncFolder | null>;
  /** The folder, made empty the first time. */
  create(namespace: string, signal?: AbortSignal): Promise<SyncFolder>;
}

export interface SyncFolder {
  /** The documents there, by name. */
  documents: string[];
  /** The blobs there, by key. */
  blobs: Set<string>;
  /**
   * A document as the place has it now. Each place keeps the last one it
   * downloaded or wrote, by its revision there, so one that hasn't changed
   * isn't downloaded again.
   */
  readDocument(name: string, signal?: AbortSignal): Promise<unknown>;
  writeDocument(name: string, body: unknown, signal?: AbortSignal): Promise<void>;
  putBlob(key: string, blob: Blob, signal?: AbortSignal): Promise<void>;
  getBlob(key: string, type: string, signal?: AbortSignal): Promise<Blob>;
  /** Takes blobs out. Returns the keys it couldn't; the next sync tries them again. */
  removeBlobs(keys: string[], signal?: AbortSignal): Promise<string[]>;
}

/** A place that won't take something, for a reason the person can act on (a gist's file limit, say). */
export class SyncRefusedError extends Error {}

/** The place needs the person to sign in again. */
export class SyncSignInError extends Error {}
