"use client";

// The signed-out face of the account dialog: two cards side by side.
//
// The left card signs in. The right one is a slow wall of real template
// previews, which is what the editor makes, with one line under it. There are
// no quotes from customers on purpose: the only true ones would have to be
// collected, and made-up ones are worse than none.
//
// The left card has three steps:
//
//   start  Google, GitHub, or an email address
//   code   the six digits from the email (045_email_auth.pb.js on the box)
//   name   once, for an account made by email that has no name yet
//
// Google and GitHub run through useStorageSignIn, the same as in the account
// view. The email steps go through src/lib/discover/session.ts. After too many
// tries the box asks this device to solve a short puzzle first; HumanCheck.tsx
// runs it and sends the same try again with the answer.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowLeftIcon, Loader2Icon, MailIcon, XIcon } from 'lucide-react';
import { DialogOverlay, DialogPortal } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { withBasePath } from '@/lib/basePath';
import { openExternal } from '@/lib/desktop';
import { ALL_TEMPLATE_FILES } from '@/lib/templateCategories';
import {
  EmailSignInError,
  looksLikeEmail,
  normalizeEmailAddress,
  requestEmailCode,
  setDiscoverName,
  signInWithEmailCode,
} from '@/lib/discover/session';
import { LONG_AGO, momentAfter, msUntil, readClocks, type Moment } from '@/lib/discover/clocks';
import { isAbortError } from '@/lib/discover/humanCheck';
import { Logo } from '../Logo';
import { InfoTip } from '../capture/InfoTip';
import { StorageProviderButtons, StorageSignInInfo } from './StorageProviderButtons';
import type { StorageSignIn } from './useStorageSignIn';
import { HumanCheckPanel, useHumanCheck } from './HumanCheck';

const TERMS_URL = 'https://openscrgen.app/terms';
const PRIVACY_URL = 'https://openscrgen.app/privacy';

const SANS = 'var(--font-geist-sans), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO = 'var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

type Step = 'start' | 'code' | 'name';

/** A code the box has just mailed, as requestEmailCode answered. */
export interface SentCode {
  email: string;
  resendAfter: number;
  /** How many seconds the code works, or 0 when that is not known. */
  expiresIn: number;
  /** When the code was asked for, on both clocks (clocks.ts). */
  askedAt: Moment;
}

/** The code in the inbox: its address, how long the box said it lasts, and when it stops working. */
interface CodeLife {
  email: string;
  seconds: number;
  until: Moment;
}

/**
 * A code's life from the box's answer, or null when it gave none. It counts
 * from the moment the code was asked for, since the box starts the code before
 * it answers, so this screen stops counting on a code a little before the box
 * stops taking it, never after.
 */
function codeLifeOf(email: string, seconds: number, askedAt: Moment): CodeLife | null {
  return seconds >= 1 ? { email, seconds, until: momentAfter(seconds * 1000, askedAt) } : null;
}

/**
 * Whether the code in the inbox still works after the box turned down a code
 * typed here: a wrong one with tries left, or a request it refused before
 * looking at any code (045_email_auth.pb.js), the human check included. Any
 * other answer, a lost connection included, may mean the box locked that code,
 * spent it or let it run out.
 */
function codeStillWorksAfter(error: unknown): boolean {
  if (!(error instanceof EmailSignInError)) return false;
  if (error.reason === 'wrong') return (error.attemptsLeft ?? 0) > 0;
  return error.reason === 'format' || error.reason === 'invalid' || error.reason === 'captcha';
}

interface SignInScreenProps {
  /**
   * The dialog is open. It keeps this screen mounted while closed, so closing
   * it stops a human check that is solving or waiting for its tick. The code
   * that was emailed is never sent with it, so it still works on return.
   */
  open: boolean;
  storage: StorageSignIn;
  /** Why the dialog opened, from what the person was doing. Replaces the welcome line. */
  hint?: string;
  /** Show the email form: the box can send mail and this sign-in is not only for storage. */
  emailEnabled: boolean;
  /**
   * Email belongs on this screen at all: a backend, and not opened only to
   * connect storage. A pause in sending shows here only then.
   */
  emailOffered: boolean;
  /**
   * The box's last answer in /auth/methods says it paused sending codes because
   * its mail server failed. True until it answers otherwise, even past the end
   * it gave, since a check then can fail too. A code already sent still works.
   */
  sendingPaused: boolean;
  /** This build has a backend, so every door also makes an account there. */
  hasBackend: boolean;
  /**
   * The address of an email sign-in that ran out. The form starts with it, and
   * the welcome line says why the person is here again.
   */
  lapsedEmail?: string;
  /**
   * Start on the code step for a code already sent. The account view sends one
   * to somebody whose email sign-in ran out while storage stayed connected.
   */
  resume?: SentCode | null;
  /** Leave a resumed code step for the account view it came from. */
  onLeaveResume?: () => void;
  /**
   * True from the moment a code is checked until the flow is over, so the
   * dialog keeps this screen up for the name step after the session exists.
   */
  onHold: (hold: boolean) => void;
  /** An email sign-in finished, name step included. */
  onEmailSignedIn: (info: { email: string; isNew: boolean }) => void;
}

export function SignInScreen({
  open,
  storage,
  hint,
  emailEnabled,
  emailOffered,
  sendingPaused,
  hasBackend,
  lapsedEmail,
  resume,
  onLeaveResume,
  onHold,
  onEmailSignedIn,
}: SignInScreenProps) {
  // The dialog keeps this screen mounted while it is closed, so somebody who
  // clicks outside it to go and read the email comes back to the code box. When
  // the dialog next opens only to connect storage, or with email sign-in
  // switched off, the start shows instead, and the code step is back the next
  // time the email door is open. A pause in sending keeps it (`codesTaken`).
  const [flowStep, setStep] = useState<Step>(resume ? 'code' : 'start');
  const [email, setEmail] = useState(resume?.email ?? lapsedEmail ?? '');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [isSavingName, setIsSavingName] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeNotice, setCodeNotice] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  // Each wait on this screen is kept on both clocks (clocks.ts), so setting the
  // computer's clock back cannot stretch it.
  const [resendAt, setResendAt] = useState(() =>
    resume ? momentAfter(Math.max(0, resume.resendAfter) * 1000) : LONG_AGO
  );
  // The code in the inbox, for the help tip and for the notes that say whether
  // it still works. Null when its life is not known, or when the box's answer
  // to a code typed here may mean the code has stopped working early. Then no
  // note says it works.
  const [codeLife, setCodeLife] = useState<CodeLife | null>(() =>
    resume ? codeLifeOf(resume.email, resume.expiresIn, resume.askedAt) : null
  );
  // A resend the box could not mail ('send' or 'off'). The error is kept, not
  // its words, so the note under the code box can follow the clock: the code
  // already in the inbox still works until its life ends (045_email_auth.pb.js),
  // and after that the send has to be tried again. An 'off' lasts only as long
  // as the pause it started.
  const [unsent, setUnsent] = useState<EmailSignInError | null>(null);
  // A box that stopped sending mail says for how long: in its answer to a send
  // from here, or in /auth/methods (`sendingPaused`). Meanwhile the form makes
  // way for a note; Google and GitHub stay. A pause from a send here ends on
  // time, or lasts the visit when the box gave no time. One from /auth/methods
  // lasts until the box answers there again, so the note never goes while the
  // form is still away: the box is asked again when the pause ends
  // (session.ts), and a check that fails keeps the last answer. Only sending
  // stops. Through a pause with an end the box still takes a code already sent
  // (045_email_auth.pb.js), so the code step stays, with Resend off.
  const [emailPausedUntil, setEmailPausedUntil] = useState(LONG_AGO);
  const [now, setNow] = useState(readClocks);
  const sendPauseLeft = msUntil(emailPausedUntil, now);
  const sendPaused = sendPauseLeft > 0;
  const emailPaused = emailOffered && (sendingPaused || sendPaused);
  const codesTaken =
    emailEnabled || (emailOffered && (sendingPaused || (sendPaused && Number.isFinite(sendPauseLeft))));
  const step: Step = codesTaken || flowStep === 'name' ? flowStep : 'start';
  const lastCodeWorks = !!codeLife && msUntil(codeLife.until, now) > 0;
  const failed = unsent && (unsent.reason !== 'off' || emailPaused) ? unsent : null;

  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const isNewRef = useRef(false);
  // A wrong code is not sent again by itself just because the box still holds
  // six digits; the person has to change it first.
  const lastFailedCode = useRef<string | null>(null);
  // The puzzle the box asks for after too many tries. While it waits for a
  // tick, the address can still be changed and Google and GitHub still work.
  const check = useHumanCheck(open);
  const waitingForTick = check.view.phase === 'ask';

  // The resend countdown, ticking only while there is one to show. The clock is
  // read again each time the code step shows, since the wait may have run out
  // while it was hidden.
  useEffect(() => {
    if (step !== 'code') return;
    setNow(readClocks());
    if (msUntil(resendAt) <= 0) return;
    const timer = window.setInterval(() => {
      const value = readClocks();
      setNow(value);
      if (msUntil(resendAt, value) <= 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step, resendAt]);

  // The clocks are read again as the next wait on screen ends, so the screen
  // changes without closing the dialog: the form and Resend come back when a
  // pause from a send here ends (one from /auth/methods ends with the box's
  // next answer), and a note saying the last code works goes when its life
  // ends. Every minute at least, since a computer asleep can hold a timer back.
  useEffect(() => {
    const ends = [emailPausedUntil];
    if (step === 'code' && codeLife && (failed || emailPaused)) ends.push(codeLife.until);
    const left = Math.min(...ends.filter((end) => msUntil(end, now) > 0).map((end) => msUntil(end)));
    if (!Number.isFinite(left)) return;
    const timer = window.setTimeout(() => setNow(readClocks()), Math.min(Math.max(0, left), 60_000) + 50);
    return () => window.clearTimeout(timer);
  }, [step, codeLife, failed, emailPaused, emailPausedUntil, now]);

  // A step the person moves to takes the keyboard to its one field. Keyed on
  // their own steps, so opening the dialog again focuses nothing and a touch
  // screen keeps its keyboard down (see onOpenAutoFocus).
  useEffect(() => {
    const target = flowStep === 'code' ? codeRef.current : flowStep === 'name' ? nameRef.current : null;
    target?.focus();
  }, [flowStep]);

  // The lapsed address arrives after this screen first mounts (the session
  // store is read in an effect), so an empty form takes it when it comes.
  useEffect(() => {
    if (lapsedEmail && flowStep === 'start') setEmail((current) => current || lapsedEmail);
  }, [lapsedEmail, flowStep]);

  const resendIn = Math.max(0, Math.ceil(msUntil(resendAt, now) / 1000));
  // Under the code box, an error or else a note. A resend the box could not
  // mail says the last code still works for as long as it does, and then reads
  // as the error it would have been had it failed after that.
  const codeAlert = codeError ?? (failed && !lastCodeWorks ? sendErrorText(failed) : null);
  const codeStatus = codeAlert
    ? null
    : failed
      ? "Couldn't send a new code. Your last code still works"
      : (codeNotice ??
        (emailPaused
          ? lastCodeWorks
            ? 'Sending new codes is paused. Your last code still works'
            : 'Sending new codes is paused. Try again later'
          : null));
  const mailApp = useMemo(() => mailAppFor(email), [email]);
  const templateCount = ALL_TEMPLATE_FILES.length;

  const pauseEmail = (seconds: number) => {
    const at = readClocks();
    setEmailPausedUntil(momentAfter(seconds > 0 ? seconds * 1000 : Number.POSITIVE_INFINITY, at));
    setNow(at);
  };

  const goToCode = (address: string, resendAfterSeconds: number, life: CodeLife | null) => {
    const sentAt = readClocks();
    setEmail(address);
    setResendAt(momentAfter(Math.max(0, resendAfterSeconds) * 1000, sentAt));
    setCodeLife(life);
    setNow(sentAt);
    setCode('');
    setCodeError(null);
    setCodeNotice(null);
    setUnsent(null);
    lastFailedCode.current = null;
    setStep('code');
  };

  const sendCode = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (isSending || storage.busyProvider) return;
    const address = normalizeEmailAddress(email);
    if (!looksLikeEmail(address)) {
      setStartError('Enter an email address like name@example.com');
      emailRef.current?.focus();
      return;
    }
    setIsSending(true);
    setStartError(null);
    const askedAt = readClocks();
    try {
      const sent = await check.run((proof) => requestEmailCode(address, proof));
      goToCode(address, sent.resendAfter, codeLifeOf(address, sent.expiresIn, askedAt));
    } catch (error) {
      // Stopped by changing the address while the check waited for a tick.
      if (isAbortError(error)) return;
      // A code went to this address moments ago, so the useful thing is the
      // box to type it in, with the wait on Resend. How long that code works
      // is known only when it was sent from here.
      if (error instanceof EmailSignInError && error.reason === 'wait') {
        goToCode(address, error.retryAfter, codeLife?.email === address ? codeLife : null);
      } else if (error instanceof EmailSignInError && error.reason === 'off') {
        // The box stopped sending mail. The form makes way for a note.
        pauseEmail(error.retryAfter);
      } else {
        setStartError(sendErrorText(error));
      }
    } finally {
      setIsSending(false);
    }
  };

  const resendCode = async () => {
    if (isVerifying || isResending || resendIn > 0 || emailPaused) return;
    setIsResending(true);
    setCodeError(null);
    setCodeNotice(null);
    setUnsent(null);
    const askedAt = readClocks();
    try {
      const sent = await check.run((proof) => requestEmailCode(email, proof));
      goToCode(email, sent.resendAfter, codeLifeOf(email, sent.expiresIn, askedAt));
      setCodeNotice('Check your inbox for the new code');
    } catch (error) {
      if (isAbortError(error)) return;
      const reason = error instanceof EmailSignInError ? error.reason : 'unknown';
      if (error instanceof EmailSignInError && reason === 'wait') {
        const at = readClocks();
        setResendAt(momentAfter(error.retryAfter * 1000, at));
        setNow(at);
      } else if (error instanceof EmailSignInError && (reason === 'send' || reason === 'off')) {
        if (reason === 'off') pauseEmail(error.retryAfter);
        // The box only retires a code once the next one has been mailed
        // (045_email_auth.pb.js), so after a send that failed the code already
        // in the inbox is still the one to type, until it runs out.
        setUnsent(error);
      } else {
        setCodeError(sendErrorText(error));
      }
    } finally {
      setIsResending(false);
      codeRef.current?.focus();
    }
  };

  const finish = () => {
    onHold(false);
    onEmailSignedIn({ email, isNew: isNewRef.current });
  };

  const verify = async (value: string) => {
    const digits = value.replace(/\D+/g, '');
    if (digits.length !== 6) {
      setCodeError('Enter the 6-digit code from your email');
      codeRef.current?.focus();
      return;
    }
    if (isVerifying || isResending) return;
    setIsVerifying(true);
    setCodeError(null);
    setCodeNotice(null);
    setUnsent(null);
    onHold(true);
    try {
      const result = await check.run((proof) => signInWithEmailCode(email, digits, proof));
      isNewRef.current = result.isNew;
      if (result.needsName) {
        setStep('name');
      } else {
        finish();
      }
    } catch (error) {
      onHold(false);
      // Stopped by going back while the check waited for a tick. The code was
      // never looked at, so nothing about it changes.
      if (isAbortError(error)) return;
      // A check that did not go through says nothing about the code, so the
      // same six digits may be sent again as they are.
      const reason = error instanceof EmailSignInError ? error.reason : 'unknown';
      if (reason !== 'captcha') lastFailedCode.current = digits;
      setCodeError(codeErrorText(error));
      // The life the box gave the code says how long it works only while
      // nothing else has ended it. Once it may have, no note says it works.
      if (!codeStillWorksAfter(error)) setCodeLife(null);
      // A code that cannot work any more is cleared, so the next thing typed
      // is a new one; a wrong one stays selected to type over.
      if (reason === 'expired' || reason === 'locked' || reason === 'used') {
        setCode('');
      }
      window.setTimeout(() => codeRef.current?.select(), 0);
    } finally {
      setIsVerifying(false);
    }
  };

  const saveName = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (!value) {
      nameRef.current?.focus();
      return;
    }
    setIsSavingName(true);
    setNameError(null);
    try {
      await setDiscoverName(value);
      finish();
    } catch {
      setNameError('Try again or add your name later in Account');
    } finally {
      setIsSavingName(false);
    }
  };

  const changeEmail = () => {
    setStep('start');
    setCode('');
    setCodeError(null);
    setCodeNotice(null);
    setUnsent(null);
    setStartError(null);
    window.setTimeout(() => {
      emailRef.current?.focus();
      emailRef.current?.select();
    }, 0);
  };

  const title = step === 'start' ? 'Sign in' : step === 'code' ? 'Enter code' : 'Your name';
  const welcome = lapsedEmail
    ? 'Your sign-in ended. Sign in again to see your cloud projects'
    : hasBackend
      ? 'Your first sign-in creates an account'
      : 'Connect Google Drive or GitHub to save a copy of your projects';

  return (
    <DialogPortal>
      <DialogOverlay className="bg-neutral-950/55 backdrop-blur-[2px]" />
      <DialogPrimitive.Content
        // The zoom keyframes set `transform`, which replaces the -50% translate
        // that centres the card while they run. The slide classes put the same
        // -50% into the keyframes, so the card opens and closes in the middle.
        className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-1.5rem)] w-[min(460px,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[30px] border border-white/80 bg-gradient-to-b from-[#fbfbfa] to-[#efefec] shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_40px_80px_-32px_rgba(0,0,0,0.55)] outline-none duration-200 dark:border-white/[0.08] dark:from-[#1b1e23] dark:to-[#141619] dark:shadow-[0_1px_0_rgba(255,255,255,0.05)_inset,0_40px_80px_-32px_rgba(0,0,0,0.9)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:zoom-in-[0.98] data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-1/2 data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-1/2 motion-reduce:animate-none md:w-[min(1040px,calc(100vw-3rem))]"
        style={{ fontFamily: SANS }}
        onOpenAutoFocus={(event) => {
          // A wait may have run out while this was closed: a pause on the
          // email form, or the life of the code in the inbox.
          setNow(readClocks());
          // Straight into the address when there is one to type, except on a
          // touch screen, where focus would throw the keyboard over the cards.
          const field = step === 'start' ? emailRef.current : step === 'code' ? codeRef.current : nameRef.current;
          if (!field) return;
          event.preventDefault();
          if (window.matchMedia?.('(pointer: coarse)').matches) return;
          field.focus();
        }}
      >
        {/* Both sides sit on the one card above, so the editor never shows
            through between them. */}
        <div className="grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
          {/* ---------------------------------------------------------------- left */}
          {/* On a window under 50rem tall, such as the app at its smallest or a
              screen scaled to 125% or 150%, this side keeps the spacing it has
              on a phone, so the card still fits with the human check showing. */}
          <section className="relative flex min-h-full flex-col px-6 py-5 sm:p-10 sm:[@media(max-height:50rem)]:py-5">
            <div className="flex items-center gap-3">
              <span aria-hidden="true">
                <Logo withBackground className="h-9 w-9 drop-shadow-[0_4px_10px_rgba(69,126,128,0.35)]" />
              </span>
              <span
                className="text-[11.5px] font-medium uppercase tracking-[0.2em] text-neutral-800 dark:text-neutral-200"
                style={{ fontFamily: MONO }}
              >
                Open Screenshot Generator
              </span>
            </div>

            <div key={step} className="mt-6 flex flex-1 flex-col duration-300 animate-in fade-in-0 slide-in-from-bottom-1 motion-reduce:animate-none sm:mt-12 sm:[@media(max-height:50rem)]:mt-6">
              <DialogPrimitive.Title className="text-[44px] font-semibold leading-[0.95] tracking-[-0.035em] text-neutral-950 dark:text-white sm:text-[56px] sm:[@media(max-height:50rem)]:text-[44px]">
                {title}
              </DialogPrimitive.Title>

              {step === 'start' && (
                <>
                  <DialogPrimitive.Description className="mt-4 text-pretty text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400">
                    {hint || welcome}
                  </DialogPrimitive.Description>

                  <div className="mt-6 sm:mt-8 sm:[@media(max-height:50rem)]:mt-6">
                    <StorageProviderButtons
                      signIn={storage}
                      variant="hero"
                      disabled={isSending && !waitingForTick}
                      // The icon, not the 20px button around it, ends level
                      // with the right edge of the buttons above.
                      info={<StorageSignInInfo className="-mr-[3px]" />}
                    />
                  </div>

                  {emailPaused && (
                    <p role="status" className="mt-5 text-pretty text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-400 sm:mt-7 sm:[@media(max-height:50rem)]:mt-5">
                      Email sign-in isn&apos;t working right now. Use Google or GitHub, or try again later
                    </p>
                  )}

                  {emailEnabled && !emailPaused && (
                    <form className="mt-4 sm:mt-6 sm:[@media(max-height:50rem)]:mt-4" onSubmit={sendCode} noValidate>
                      <div
                        className="flex items-center gap-4 text-[11px] uppercase tracking-[0.22em] text-neutral-400 dark:text-neutral-500"
                        style={{ fontFamily: MONO }}
                      >
                        <span className="h-px flex-1 bg-black/10 dark:bg-white/10" />
                        Or email
                        <span className="h-px flex-1 bg-black/10 dark:bg-white/10" />
                      </div>
                      <input
                        ref={emailRef}
                        type="email"
                        name="email"
                        inputMode="email"
                        autoComplete="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-label="Email address"
                        aria-invalid={!!startError}
                        aria-describedby={startError ? 'signin-email-error' : undefined}
                        placeholder="you@example.com"
                        value={email}
                        readOnly={(isSending && !waitingForTick) || !!storage.busyProvider}
                        onChange={(event) => {
                          // A new address is a new try, so a check waiting for
                          // its tick ends here.
                          if (waitingForTick) check.stop();
                          setEmail(event.target.value);
                          if (startError) setStartError(null);
                        }}
                        className={cn(FIELD, 'mt-3 h-12 sm:mt-5 sm:[@media(max-height:50rem)]:mt-3 px-4 text-[15px]')}
                        style={{ fontFamily: MONO }}
                      />
                      {startError && (
                        <p id="signin-email-error" role="alert" className={ERROR}>
                          {startError}
                        </p>
                      )}
                      <HumanCheckPanel view={check.view} onConfirm={check.confirm} className="mt-2.5" />
                      <button type="submit" disabled={isSending || !!storage.busyProvider} className={cn(PRIMARY, 'mt-2.5')} style={PRIMARY_STYLE}>
                        {isSending && !waitingForTick && <Loader2Icon className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                        {isSending && !waitingForTick ? 'Sending code' : 'Send code'}
                      </button>
                    </form>
                  )}

                  <Legal className="mt-auto pt-5 sm:pt-7 sm:[@media(max-height:50rem)]:pt-5" />
                </>
              )}

              {step === 'code' && (
                <>
                  <div className="mt-4 flex items-start gap-1">
                    <DialogPrimitive.Description className="min-w-0 text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400">
                      Enter the 6-digit code sent to{' '}
                      <span className="break-all font-medium text-neutral-900 dark:text-neutral-100">{email}</span>
                    </DialogPrimitive.Description>
                    {/* 2px down puts the 20px button in the middle of the
                        first line of the words, which is 24px tall. */}
                    <InfoTip label="Help with email codes" className="mt-0.5">
                      <p>Check your spam folder if the code is missing</p>
                      <p>
                        Only the latest code works
                        {codeLife && <>. It expires after {lifeText(codeLife.seconds)}</>}
                      </p>
                    </InfoTip>
                  </div>

                  <form
                    className="mt-8"
                    noValidate
                    onSubmit={(event) => {
                      event.preventDefault();
                      void verify(code);
                    }}
                  >
                    <input
                      ref={codeRef}
                      name="code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]*"
                      maxLength={12}
                      aria-label="Sign-in code"
                      aria-invalid={!!codeAlert}
                      aria-describedby={codeAlert ? 'signin-code-error' : undefined}
                      placeholder="000000"
                      value={code}
                      readOnly={isVerifying || isResending}
                      onChange={(event) => {
                        // Pasted "123 456" or "123-456" arrive as digits only.
                        const digits = event.target.value.replace(/\D+/g, '').slice(0, 6);
                        setCode(digits);
                        if (codeAlert && digits !== lastFailedCode.current) {
                          setCodeError(null);
                          setUnsent(null);
                        }
                        if (digits.length === 6 && digits !== lastFailedCode.current) void verify(digits);
                      }}
                      className={cn(
                        FIELD,
                        'h-16 text-center text-[28px] font-medium tracking-[0.5em] placeholder:tracking-[0.5em] placeholder:text-neutral-300 dark:placeholder:text-neutral-600',
                        codeAlert && 'border-red-400 focus:border-red-400 focus:ring-red-400/20 dark:border-red-400/70'
                      )}
                      // The spacing after the last digit would push the code off
                      // centre, so the same amount goes in front of the first.
                      style={{ fontFamily: MONO, paddingLeft: '0.5em' }}
                    />
                    {codeAlert && (
                      <p id="signin-code-error" role="alert" className={ERROR}>
                        {codeAlert}
                      </p>
                    )}
                    {codeStatus && check.view.phase === 'idle' && (
                      <p role="status" className="mt-2 text-[13px] text-neutral-600 dark:text-neutral-400">
                        {codeStatus}
                      </p>
                    )}
                    <HumanCheckPanel view={check.view} onConfirm={check.confirm} className="mt-2.5" />
                    <button
                      type="submit"
                      disabled={isVerifying || isResending || code.length !== 6}
                      className={cn(PRIMARY, 'mt-2.5')}
                      style={PRIMARY_STYLE}
                    >
                      {isVerifying && !waitingForTick && <Loader2Icon className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                      {isVerifying && !waitingForTick ? 'Signing in' : 'Sign in'}
                    </button>
                  </form>

                  {mailApp && (
                    <a
                      href={mailApp.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(event) => {
                        event.preventDefault();
                        void openExternal(mailApp.url);
                      }}
                      className="mt-3 inline-flex h-10 items-center justify-center gap-2 self-center rounded-full border border-black/10 bg-white/70 px-4 text-[13px] font-medium text-neutral-700 transition-colors hover:bg-white hover:text-neutral-950 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5F9EA0]/30 dark:border-white/10 dark:bg-white/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
                    >
                      <MailIcon className="h-4 w-4" aria-hidden="true" />
                      {mailApp.label}
                    </a>
                  )}

                  <Legal className="mt-auto pt-5 sm:pt-7 sm:[@media(max-height:50rem)]:pt-5" />

                  <div className="mt-6 flex items-center justify-between gap-4">
                    <button
                      type="button"
                      className={QUIET}
                      onClick={() => {
                        // Going back ends a check that waits for its tick.
                        check.stop();
                        if (resume && onLeaveResume) onLeaveResume();
                        else changeEmail();
                      }}
                      disabled={(isVerifying || isResending) && !waitingForTick}
                    >
                      <ArrowLeftIcon className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {resume && onLeaveResume ? 'Back to your account' : 'Back to sign-in options'}
                    </button>
                    <button
                      type="button"
                      className={QUIET}
                      disabled={resendIn > 0 || isResending || isVerifying || emailPaused}
                      onClick={() => void resendCode()}
                    >
                      {isResending && !waitingForTick && <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                      {resendIn > 0 ? `Resend in ${resendIn} ${resendIn === 1 ? 'second' : 'seconds'}` : 'Resend code'}
                    </button>
                  </div>
                </>
              )}

              {step === 'name' && (
                <>
                  <DialogPrimitive.Description className="mt-4 text-pretty text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400">
                    People will see this name on your Discover posts and when you edit together
                  </DialogPrimitive.Description>

                  <form className="mt-8" onSubmit={saveName} noValidate>
                    <input
                      ref={nameRef}
                      name="name"
                      type="text"
                      autoComplete="name"
                      maxLength={60}
                      aria-label="Your name"
                      aria-invalid={!!nameError}
                      aria-describedby={nameError ? 'signin-name-error' : undefined}
                      placeholder="Your name"
                      value={name}
                      readOnly={isSavingName}
                      onChange={(event) => {
                        setName(event.target.value);
                        if (nameError) setNameError(null);
                      }}
                      className={cn(FIELD, 'h-12 px-4 text-[15px]')}
                    />
                    {nameError && (
                      <p id="signin-name-error" role="alert" className={ERROR}>
                        {nameError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={isSavingName || !name.trim()}
                      className={cn(PRIMARY, 'mt-2.5')}
                      style={PRIMARY_STYLE}
                    >
                      {isSavingName && <Loader2Icon className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                      Save name
                    </button>
                  </form>

                  <div className="mt-auto flex justify-center pt-7">
                    <button type="button" className={QUIET} onClick={finish} disabled={isSavingName}>
                      Skip
                    </button>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* --------------------------------------------------------------- right */}
          <TemplateShowcase templateCount={templateCount} />
        </div>

        <DialogPrimitive.Close
          aria-label="Close"
          className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-black/10 bg-white/85 text-neutral-700 shadow-sm backdrop-blur transition-colors hover:bg-white hover:text-neutral-950 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5F9EA0]/35 dark:border-white/10 dark:bg-neutral-900/80 dark:text-neutral-300 dark:hover:text-white md:right-5 md:top-5"
        >
          <XIcon className="h-4 w-4" aria-hidden="true" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

const FIELD =
  'w-full rounded-2xl border border-black/10 bg-white text-neutral-950 shadow-[inset_0_1px_2px_rgba(16,24,40,0.05)] outline-none transition-[border-color,box-shadow] placeholder:text-neutral-400 focus:border-[#5F9EA0] focus:ring-4 focus:ring-[#5F9EA0]/20 disabled:opacity-70 dark:border-white/10 dark:bg-black/30 dark:text-white dark:placeholder:text-neutral-500';

const PRIMARY =
  'flex h-12 w-full items-center justify-center rounded-2xl border border-[#3B6E70] text-[14px] font-semibold tracking-wide text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_12px_24px_-14px_rgba(47,96,98,0.95)] transition-[filter,transform,opacity] duration-150 hover:brightness-[1.07] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5F9EA0]/35 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:brightness-100';

/**
 * The logo's teal as a gradient, darker than the brand colour where the label
 * sits so white text holds 4.5:1 against it.
 */
const PRIMARY_STYLE: React.CSSProperties = {
  backgroundImage: 'linear-gradient(100deg, #5A9B9D 0%, #46807F 50%, #386B6D 100%)',
  textShadow: '0 1px 0 rgba(0,0,0,0.18)',
};

const ERROR = 'mt-2 text-[13px] leading-snug text-red-600 dark:text-red-400';

const QUIET =
  'inline-flex items-center rounded-md text-[13px] font-medium text-neutral-500 transition-colors hover:text-neutral-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5F9EA0]/40 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:text-neutral-500 dark:text-neutral-400 dark:hover:text-white';

function Legal({ className }: { className?: string }) {
  const link = (url: string, label: string) => (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        event.preventDefault();
        void openExternal(url);
      }}
      className="text-neutral-800 underline decoration-neutral-300 underline-offset-4 transition-colors hover:decoration-neutral-800 dark:text-neutral-200 dark:decoration-neutral-600 dark:hover:decoration-neutral-200"
    >
      {label}
    </a>
  );
  return (
    <p className={cn('text-center text-[13px] text-neutral-500 dark:text-neutral-400', className)}>
      By continuing, you agree to our {link(TERMS_URL, 'terms')} and {link(PRIVACY_URL, 'privacy policy')}
    </p>
  );
}

/**
 * The template previews on the wall: bright sets whose strips read at a glance.
 * Four rows of two, each repeated so a row is always wider than the panel.
 */
const WALL: [string, string][] = [
  ['strutly-steps', 'popsleeve-covers'],
  ['snugmallow-meditation', 'kikzo-football'],
  ['signsy-asl', 'sunup-alarm'],
  ['repwell-fitness', 'hoppi-screen-time'],
];

const previewSrc = (id: string) => withBasePath(`/data/projects/previews/${id}.jpg`);

// Memoised: the human check redraws this screen as its progress moves, and
// the wall has nothing to change.
const TemplateShowcase = React.memo(function TemplateShowcase({ templateCount }: { templateCount: number }) {
  const deck = [WALL[0][0], WALL[1][0], WALL[2][0], WALL[3][1], WALL[1][1]];
  return (
    <aside
      aria-hidden="true"
      className="relative hidden p-3 md:block"
    >
      <div className="relative h-full min-h-[560px] overflow-hidden rounded-[22px] border border-black/[0.05] bg-[#e8e8e5] shadow-[inset_0_1px_3px_rgba(0,0,0,0.06)] dark:border-white/[0.05] dark:bg-[#0e1013]">
        {/* The wall. Wider than the panel and turned a little, so no edge of a
            row is ever in view. */}
        <div className="pointer-events-none absolute -left-1/3 -right-1/3 -top-10 flex -rotate-[7deg] flex-col gap-3.5">
          {WALL.map((row, index) => (
            <div
              key={index}
              className={cn('osg-signin-drift flex w-max', index % 2 === 1 && 'osg-signin-drift-reverse')}
              style={
                {
                  '--osg-drift': `${88 + index * 14}s`,
                  animationDelay: `-${index * 11}s`,
                } as React.CSSProperties
              }
            >
              {/* Two identical halves: the row slides by one half and starts
                  over, which lands on the same picture. */}
              {[0, 1].map((half) => (
                <div key={half} className="flex">
                  {[...row, ...row].map((id, at) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={`${half}-${at}`}
                      src={previewSrc(id)}
                      alt=""
                      draggable={false}
                      decoding="async"
                      className="mr-3.5 h-[112px] w-[336px] max-w-none rounded-[14px] object-cover shadow-[0_14px_28px_-16px_rgba(0,0,0,0.55)] ring-1 ring-black/5 dark:ring-white/10"
                      onError={(event) => {
                        // The desktop app fetches template pictures on first
                        // use. One not here yet leaves a soft gap, not a
                        // broken-image icon.
                        event.currentTarget.style.visibility = 'hidden';
                      }}
                    />
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>

        {/* The panel's own colour rises over the wall, so the words below sit
            on a quiet ground. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[62%] bg-gradient-to-t from-[#e8e8e5] from-[38%] via-[#e8e8e5]/85 to-transparent dark:from-[#0e1013] dark:via-[#0e1013]/85" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-[#e8e8e5]/70 to-transparent dark:from-[#0e1013]/70" />

        <div className="absolute inset-x-0 bottom-0 p-9 lg:p-11">
          <div className="flex items-center gap-4">
            <div className="flex">
              {deck.map((id, at) => (
                <span
                  key={id}
                  className="-ml-2 h-11 w-[30px] rounded-[9px] bg-neutral-300 bg-no-repeat shadow-[0_6px_14px_-8px_rgba(0,0,0,0.6)] ring-2 ring-[#e8e8e5] first:ml-0 dark:ring-[#0e1013]"
                  style={{
                    backgroundImage: `url("${previewSrc(id)}")`,
                    backgroundSize: 'auto 100%',
                    backgroundPosition: '50% 50%',
                    transform: `rotate(${[-6, 3, -2, 5, -4][at]}deg)`,
                  }}
                />
              ))}
            </div>
            <span className="text-[15px] text-neutral-600 dark:text-neutral-400">
              {templateCount} screenshot templates
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
});

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** A web inbox for the big mail services, so the code is one click away. */
function mailAppFor(email: string): { label: string; url: string } | null {
  const domain = normalizeEmailAddress(email).split('@')[1] ?? '';
  if (!domain) return null;
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return { label: 'Open Gmail', url: 'https://mail.google.com/mail/' };
  }
  if (/^(outlook|hotmail|live|msn)\.[a-z.]+$/.test(domain)) {
    return { label: 'Open Outlook', url: 'https://outlook.live.com/mail/' };
  }
  if (domain === 'icloud.com' || domain === 'me.com' || domain === 'mac.com') {
    return { label: 'Open iCloud Mail', url: 'https://www.icloud.com/mail' };
  }
  if (/^(yahoo|ymail)\.[a-z.]+$/.test(domain)) {
    return { label: 'Open Yahoo Mail', url: 'https://mail.yahoo.com/' };
  }
  if (domain === 'proton.me' || domain === 'protonmail.com' || domain === 'pm.me') {
    return { label: 'Open Proton Mail', url: 'https://mail.proton.me/' };
  }
  return null;
}

/** A code's life the way a person would say it, rounded down so it never sounds longer than it is. */
function lifeText(seconds: number): string {
  const whole = Math.floor(seconds);
  if (whole < 120 && whole % 60 !== 0) return `${whole} ${whole === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.floor(whole / 60);
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** How long to wait, the way a person would say it. */
function waitText(seconds: number): string {
  if (seconds <= 90) return 'a minute';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? 'an hour' : `${hours} hours`;
}

/** Why a code could not be sent, in the person's words. The account view uses it too. */
export function sendErrorText(error: unknown): string {
  if (!(error instanceof EmailSignInError)) return 'Try again in a moment';
  switch (error.reason) {
    case 'invalid':
      return 'Check your email address and try again';
    case 'address':
      return `Too many codes sent to this address. Try again in ${waitText(error.retryAfter)}`;
    case 'ip':
      return `Too many requests from this network. Try again in ${waitText(error.retryAfter)}`;
    case 'busy':
      return `Email sign-in is busy. Try again in ${waitText(error.retryAfter)}, or use Google or GitHub`;
    case 'off':
      return 'Email sign-in is unavailable. Use Google or GitHub';
    case 'send':
      return "Couldn't send a code. Try again or use Google or GitHub";
    case 'captcha':
      return "The check didn't go through. Try again in a moment";
    case 'network':
      return 'Check your internet connection and try again';
    default:
      return 'Try again in a moment';
  }
}

function codeErrorText(error: unknown): string {
  if (!(error instanceof EmailSignInError)) return 'Try again in a moment';
  switch (error.reason) {
    case 'wrong': {
      const left = error.attemptsLeft ?? 0;
      if (left <= 0) return 'Too many tries. Choose Resend code';
      return `Wrong code, ${left === 1 ? '1 try' : `${left} tries`} left`;
    }
    case 'format':
      return 'Enter the 6-digit code from your email';
    case 'expired':
      return 'That code expired. Choose Resend code';
    case 'locked':
      return 'Too many tries. Choose Resend code';
    case 'used':
      return 'That code was already used. Choose Resend code';
    case 'github_account':
      return 'Go back and choose Continue with GitHub';
    case 'google_account':
      return 'Go back and choose Continue with Google';
    case 'banned':
      return "This account can't sign in";
    case 'off':
      return 'Email sign-in is unavailable. Go back to use Google or GitHub';
    case 'captcha':
      return "The check didn't go through. Try again in a moment";
    case 'network':
      return 'Check your internet connection and try again';
    default:
      return 'Try again in a moment';
  }
}
