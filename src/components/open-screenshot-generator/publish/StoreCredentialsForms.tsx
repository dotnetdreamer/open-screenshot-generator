"use client";

// The two credential forms behind the publish dialog.
//
// Both stores authenticate a machine, not a person, so there is no sign-in
// popup to lean on: the user fetches a key file from a developer console and
// brings it here. Getting that key is the genuinely fiddly part of this
// feature, so the numbered steps live in the form itself rather than only in
// docs/STORE-UPLOAD.md. Keys are held in localStorage on this machine only,
// and the forms say that out loud rather than implying a vault.
//
// The key file is read through a plain <input type="file">, NOT the Tauri
// dialog + fs plugin. readTextFile needs `fs:allow-read-text-file`, which the
// capability does not grant (it has `fs:allow-read-file`, a different
// permission), and the denial surfaces as a file-read error rather than a
// permission one. A file input needs no permission, needs no Rust rebuild to
// change, and works identically in the browser. Same approach the screenshot
// uploader already uses.

import React, { useRef, useState } from 'react';
import { CheckIcon, CopyIcon, ExternalLinkIcon, FileKeyIcon, UploadIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { openExternal } from '@/lib/desktop';
import { parseServiceAccount, type AppStoreCredentials, type PlayCredentials } from '@/lib/publish';

const APP_STORE_KEY_URL = 'https://appstoreconnect.apple.com/access/integrations/api';
const PLAY_API_ACCESS_URL = 'https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com';
const PLAY_SERVICE_ACCOUNTS_URL = 'https://console.cloud.google.com/iam-admin/serviceaccounts';
const PLAY_API_GUIDE_URL = 'https://developers.google.com/android-publisher/getting_started';

/** One numbered instruction, plus the "why" that stops people getting stuck. */
interface SetupStep {
  text: string;
  detail?: string;
}

const APP_STORE_STEPS: SetupStep[] = [
  {
    text: 'In App Store Connect, open Users and Access, then Integrations, then App Store Connect API',
    detail: 'Team keys apply to the whole account',
  },
  {
    text: 'Under Team Keys, click the plus button and name the key',
    detail:
      'For screenshot uploads, choose App Manager or Developer',
  },
  {
    text: 'Copy the Issuer ID above the list of keys',
    detail: 'All keys for your team use the same Issuer ID',
  },
  { text: 'Copy the Key ID next to your new key' },
  {
    text: 'Download AuthKey_<KeyID>.p8 and choose it below',
    detail: 'Keep a safe copy because Apple only lets you download this file once',
  },
];

// Google dropped the "link a Cloud project" step and moved API access out of
// the old Setup menu, so these deliberately start in Google Cloud and use
// Users and permissions, which is still in the Play Console sidebar.
const PLAY_STEPS: SetupStep[] = [
  {
    text: 'Choose or create a project in Google Cloud Console and enable the Google Play Android Developer API',
    detail:
      'Any Google Cloud project can work, even if you have never linked it to Play Console',
  },
  {
    text: 'Open IAM and Admin, then Service Accounts, and click Create service account',
    detail:
      'This gives the app its own email address so you can manage access separately from your personal account',
  },
  {
    text: 'On the Keys tab for the new account, choose Add key, then Create new key, then JSON',
    detail:
      'Keep this file as safe as a password',
  },
  {
    text: 'In Play Console, open Users and permissions and click Invite new users',
    detail:
      'Paste the email address from the Details tab of your service account, or choose the JSON file below and copy the address here',
  },
  {
    text: 'Under App permissions, select your app and choose the permissions you need before clicking Invite user',
    detail:
      'For screenshot uploads, select the store presence permissions',
  },
  {
    text: 'Choose the JSON file below and enter the package name',
    detail: 'Copy the exact package name from Play Console, for example com.example.app',
  },
];

function HelpLink({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <Button
      variant="link"
      size="sm"
      className="h-auto p-0 text-xs"
      onClick={() => void openExternal(url)}
    >
      {children}
      <ExternalLinkIcon className="ml-1 h-3 w-3" />
    </Button>
  );
}

/**
 * The service account address, with one-click copy.
 *
 * This is the value Play Console's "Invite new users" field wants, and hunting
 * for it in Google Cloud (it is the Email field on the account's Details tab,
 * not the numeric id in the breadcrumb) is a real stumbling block. We already
 * parse it out of the key file, so it may as well be handed over here.
 *
 * Two ways out on purpose, because neither can be fully trusted:
 * navigator.clipboard.writeText is blocked in some contexts (it throws
 * NotAllowedError under a headless engine even with permissions granted), and
 * the execCommand fallback reports true whether or not anything reached the
 * clipboard, so the "Copied" label is a best effort, not proof. The address
 * itself therefore carries `select-all`: one click selects the whole thing, so
 * a plain Ctrl+C always works even when both clipboard paths do nothing.
 */
function CopyableEmail({ email }: { email: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const ok = await (async () => {
      try {
        await navigator.clipboard.writeText(email);
        return true;
      } catch {
        try {
          const scratch = document.createElement('textarea');
          scratch.value = email;
          scratch.style.position = 'fixed';
          scratch.style.opacity = '0';
          document.body.appendChild(scratch);
          scratch.select();
          const done = document.execCommand('copy');
          scratch.remove();
          return done;
        } catch {
          return false;
        }
      }
    })();
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="flex items-center gap-1.5">
      <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        Service account email{' '}
        <span
          className="select-all font-mono"
          title="Click to select the whole address, then copy it"
        >
          {email}
        </span>
      </p>
      <Button
        variant="outline"
        size="sm"
        className="h-6 shrink-0 px-2 text-xs"
        onClick={copy}
        title="Copy this address to paste into Play Console"
      >
        {copied ? (
          <>
            <CheckIcon className="mr-1 h-3 w-3" />
            Copied
          </>
        ) : (
          <>
            <CopyIcon className="mr-1 h-3 w-3" />
            Copy
          </>
        )}
      </Button>
    </div>
  );
}

function Steps({ steps }: { steps: SetupStep[] }) {
  return (
    <ol className="list-decimal space-y-2 pl-4 text-xs marker:font-medium marker:text-muted-foreground">
      {steps.map((step) => (
        <li key={step.text}>
          <span className="text-foreground">{step.text}</span>
          {step.detail && <span className="mt-0.5 block text-muted-foreground">{step.detail}</span>}
        </li>
      ))}
    </ol>
  );
}

/**
 * Hidden file input plus its trigger button. Returns the file's text, which is
 * all either credential needs.
 */
function useTextFilePicker(onLoaded: (name: string, contents: string) => void, onError: (message: string) => void) {
  const inputRef = useRef<HTMLInputElement>(null);
  const open = () => inputRef.current?.click();
  const handleChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset first so picking the same file twice still fires a change event.
    event.target.value = '';
    if (!file) return;
    try {
      onLoaded(file.name, await file.text());
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Choose a file you can open on this computer');
    }
  };
  return { inputRef, open, handleChange };
}

export function AppStoreCredentialsForm({
  value,
  onSave,
  onCancel,
}: {
  value?: AppStoreCredentials;
  onSave: (credentials: AppStoreCredentials) => void;
  onCancel?: () => void;
}) {
  const [issuerId, setIssuerId] = useState(value?.issuerId ?? '');
  const [keyId, setKeyId] = useState(value?.keyId ?? '');
  const [privateKey, setPrivateKey] = useState(value?.privateKey ?? '');
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const picker = useTextFilePicker((name, contents) => {
    setError(null);
    setPrivateKey(contents);
    setPickedName(name);
    // Apple names the download AuthKey_<KEYID>.p8, so the key id is free.
    const match = /AuthKey_([A-Z0-9]+)\.p8$/i.exec(name);
    if (match && !keyId.trim()) setKeyId(match[1]);
  }, setError);

  const submit = () => {
    if (!issuerId.trim() || !keyId.trim() || !privateKey.trim()) {
      setError('All three fields are needed');
      return;
    }
    if (!/BEGIN [A-Z ]*PRIVATE KEY/.test(privateKey)) {
      setError('Paste the entire .p8 file, starting with the line that says BEGIN PRIVATE KEY');
      return;
    }
    onSave({ issuerId: issuerId.trim(), keyId: keyId.trim(), privateKey });
  };

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">Get an App Store Connect API key</p>
          <HelpLink url={APP_STORE_KEY_URL}>Open the keys page</HelpLink>
        </div>
        <Steps steps={APP_STORE_STEPS} />
        <p className="text-xs text-muted-foreground">
          The app saves your key on this computer to connect to Apple
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="asc-issuer" className="text-xs">
            Issuer ID
          </Label>
          <Input
            id="asc-issuer"
            value={issuerId}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste the Issuer ID for your team"
            onChange={(event) => setIssuerId(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="asc-key-id" className="text-xs">
            Key ID
          </Label>
          <Input
            id="asc-key-id"
            value={keyId}
            autoComplete="off"
            spellCheck={false}
            placeholder="ABCD123456"
            onChange={(event) => setKeyId(event.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <Label htmlFor="asc-private-key" className="text-xs">
            Private key (.p8)
          </Label>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">or paste it below</span>
            <Button variant="outline" size="sm" className="h-7" onClick={picker.open}>
              <FileKeyIcon className="mr-1.5 h-3.5 w-3.5" />
              Choose file
            </Button>
          </div>
        </div>
        <input
          ref={picker.inputRef}
          type="file"
          accept=".p8,application/x-pem-file,text/plain"
          className="hidden"
          onChange={picker.handleChange}
        />
        <Textarea
          id="asc-private-key"
          value={privateKey}
          spellCheck={false}
          rows={4}
          className="text-xs"
          placeholder="Paste the full contents of your .p8 file"
          onChange={(event) => {
            setPrivateKey(event.target.value);
            setPickedName(null);
          }}
        />
        {pickedName && <p className="text-xs text-muted-foreground">Loaded {pickedName}</p>}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button size="sm" onClick={submit}>
          Save key
        </Button>
      </div>
    </div>
  );
}

export function PlayCredentialsForm({
  value,
  onSave,
  onCancel,
}: {
  value?: PlayCredentials;
  onSave: (credentials: PlayCredentials) => void;
  onCancel?: () => void;
}) {
  const [packageName, setPackageName] = useState(value?.packageName ?? '');
  const [serviceAccountJson, setServiceAccountJson] = useState(value?.serviceAccountJson ?? '');
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const picker = useTextFilePicker((name, contents) => {
    setError(null);
    setServiceAccountJson(contents);
    setPickedName(name);
  }, setError);

  const submit = () => {
    if (!packageName.trim()) {
      setError('Enter the package name of the app');
      return;
    }
    try {
      parseServiceAccount(serviceAccountJson);
    } catch (parseError) {
      setError(parseError instanceof Error ? parseError.message : 'Choose the JSON key file from Google Cloud');
      return;
    }
    onSave({ packageName: packageName.trim(), serviceAccountJson });
  };

  const email = (() => {
    try {
      return parseServiceAccount(serviceAccountJson).client_email;
    } catch {
      return null;
    }
  })();

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">Get a Google Play service account key</p>
          <div className="flex shrink-0 items-center gap-3">
            <HelpLink url={PLAY_API_ACCESS_URL}>Enable the API</HelpLink>
            <HelpLink url={PLAY_SERVICE_ACCOUNTS_URL}>Service accounts</HelpLink>
          </div>
        </div>
        <Steps steps={PLAY_STEPS} />
        <div className="flex flex-wrap items-center gap-x-3">
          <HelpLink url={PLAY_API_GUIDE_URL}>Google&apos;s full setup guide</HelpLink>
          <span className="text-xs text-muted-foreground">
            The app saves your key on this computer to connect to Google
          </span>
        </div>
      </div>

      {/* Key first, package name second: that is the order the steps describe,
          and it keeps "Choose file" from being the lowest thing in a form that
          already scrolls. */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <Label htmlFor="play-json" className="text-xs">
            Service account JSON
          </Label>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">or paste it below</span>
            <Button variant="outline" size="sm" className="h-7" onClick={picker.open}>
              <UploadIcon className="mr-1.5 h-3.5 w-3.5" />
              Choose file
            </Button>
          </div>
        </div>
        <input
          ref={picker.inputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={picker.handleChange}
        />
        <Textarea
          id="play-json"
          value={serviceAccountJson}
          spellCheck={false}
          rows={4}
          className="text-xs"
          placeholder="Paste the full contents of your JSON key file"
          onChange={(event) => {
            setServiceAccountJson(event.target.value);
            setPickedName(null);
          }}
        />
        {pickedName && <p className="text-xs text-muted-foreground">Loaded {pickedName}</p>}
        {email && <CopyableEmail email={email} />}
      </div>

      <div className="space-y-1">
        <Label htmlFor="play-package" className="text-xs">
          Package name
        </Label>
        <Input
          id="play-package"
          value={packageName}
          autoComplete="off"
          spellCheck={false}
          placeholder="com.example.app"
          onChange={(event) => setPackageName(event.target.value)}
        />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button size="sm" onClick={submit}>
          Save key
        </Button>
      </div>
    </div>
  );
}
