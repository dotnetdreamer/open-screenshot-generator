"use client";

// Whether AI tools can read the site: which AI crawlers and agents the
// site's robots.txt lets in, llms.txt (with an AI draft to start from), and
// whether the home page has its words without JavaScript.

import React, { useState } from 'react';
import { BotIcon, CheckCircle2Icon, DownloadIcon, FileTextIcon, HelpCircleIcon, Loader2Icon, MinusCircleIcon, SparklesIcon, XCircleIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { saveBlobToDisk } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { draftLlmsTxt } from '@/lib/seo/ai';
import type { AgentRole, LlmsVerdict } from '@/lib/seo/checks';
import { llmsIsWebPage, llmsUnread } from '@/lib/seo/report';
import { MOVED_REASON, movedFrom } from '@/lib/seo/state';
import { getKnowledgeState } from '@/lib/seo/sync';
import { Gated } from '../growth/GrowthShared';
import { CopyButton } from '../storeCompliance/StoreComplianceShared';
import { InfoTip } from '../capture/InfoTip';
import { Card, CardTitle, EmptyState, useSeoView } from './SeoShared';

const ROLE_WORDS: Record<AgentRole, string> = {
  training: 'Collects pages to train AI',
  search: 'Finds pages to use in AI answers',
  user: 'Opens a page when someone asks it to',
  control: 'Controls how the company can use your pages for AI',
  ads: 'Checks where ads send people',
};

const TOOL_WORDS: Record<string, string> = {
  GPTBot: 'ChatGPT',
  'OAI-SearchBot': 'ChatGPT search',
  'ChatGPT-User': 'ChatGPT',
  'OAI-AdsBot': 'ChatGPT ads',
  ClaudeBot: 'Claude',
  'Claude-SearchBot': 'Claude search',
  'Claude-User': 'Claude',
  PerplexityBot: 'Perplexity',
  'Perplexity-User': 'Perplexity',
  'Google-Extended': 'Gemini and Google AI',
  'Google-Agent': 'Google AI',
  'Applebot-Extended': 'Apple Intelligence',
  CCBot: 'Common Crawl (used by several AI companies)',
};

export function SeoAiSearch() {
  const view = useSeoView();
  const run = view.run;
  if (!run) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <EmptyState icon={BotIcon} title="Check your site first">
          <p className="max-w-sm text-sm text-muted-foreground">See which AI tools can read your pages</p>
          {view.site && (
            <Button className="mt-1" onClick={() => view.check()}>
              Check now
            </Button>
          )}
        </EmptyState>
      </div>
    );
  }
  // Per page when the run has it; a run from before looked at "/" alone.
  const access = run.aiAccess === undefined ? undefined : run.aiAccess;
  const accessOf = (token: string, rootAllowed: boolean): { home: boolean; blocked: string[] } | null => {
    if (access === null) return null;
    const entry = access?.find((item) => item.token === token);
    return entry ? { home: entry.homeAllowed, blocked: entry.blocked } : { home: rootAllowed, blocked: [] };
  };
  const rows = run.robots.agents.map((agent) => ({ agent, access: accessOf(agent.token, agent.rootAllowed) }));
  const keptOut = rows.filter((row) => row.access && !row.access.home).length;
  const partly = rows.filter((row) => row.access?.home && row.access.blocked.length).length;
  const summary =
    access === null
      ? "Your browser couldn't read robots.txt, so try checking your site in the desktop app"
      : keptOut
        ? `${keptOut} AI ${keptOut === 1 ? 'tool is' : 'tools are'} blocked from your home page`
        : partly
          ? `${partly} AI ${partly === 1 ? 'tool is' : 'tools are'} blocked from some pages`
          : 'All the AI tools below can read the pages we checked';
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 p-4 md:p-6">
      <div>
        <h2 className="text-base font-semibold">AI search</h2>
        <p className="text-xs text-muted-foreground">
          {summary}
        </p>
      </div>

      <Card className="p-0">
        <div className="border-b p-4">
          <CardTitle
            icon={BotIcon}
            title="Which AI tools can read your pages?"
            hint={
              access === null
                ? "The rules in robots.txt tell AI tools which pages they can read"
                : run.robots.reachable === 'missing'
                  ? "Your site has no robots.txt file, so these tools can read any page"
                  : run.robots.reachable === 'server-error'
                    ? 'Some tools may skip your site because it returned an error for robots.txt'
                    : `Pages checked against the rules in robots.txt (${run.pages.filter((page) => page.checks).length})`
            }
            actions={
              <InfoTip label="How AI tools use your pages">
                You can use robots.txt to let AI tools find your pages for search while blocking tools that collect text for training
              </InfoTip>
            }
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="seo-ai-agents">
            <thead className="bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">AI tool</th>
                <th className="px-4 py-2 font-medium">What it does</th>
                <th className="px-4 py-2 font-medium">Access</th>
              </tr>
            </thead>
            <tbody className="divide-y [&>tr:nth-child(even)]:bg-transparent">
              {rows.map(({ agent, access: reads }) => (
                <tr key={agent.token}>
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{TOOL_WORDS[agent.token] ?? agent.vendor}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">{agent.token}</p>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {ROLE_WORDS[agent.role]}
                    {agent.behaviour === 'generally ignores' || agent.behaviour === 'may not apply' ? <span className="block text-[11px]">May ignore the rules in robots.txt</span> : null}
                  </td>
                  <td className="px-4 py-2.5" data-testid={`seo-ai-access-${agent.token}`}>
                    {!reads ? (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <HelpCircleIcon className="h-3.5 w-3.5" />
                        Unknown
                      </span>
                    ) : !reads.home ? (
                      <span className={cn('inline-flex items-center gap-1 text-xs', agent.role === 'search' ? 'text-[hsl(var(--rules-high))]' : 'text-muted-foreground')}>
                        <XCircleIcon className="h-3.5 w-3.5" />
                        Home page blocked
                      </span>
                    ) : reads.blocked.length ? (
                      <span
                        className={cn('inline-flex items-center gap-1 text-xs', agent.role === 'search' ? 'text-[hsl(var(--rules-medium))]' : 'text-muted-foreground')}
                        title={`Blocked from ${reads.blocked.join(', ')}`}
                      >
                        <MinusCircleIcon className="h-3.5 w-3.5" />
                        Blocked from {reads.blocked.length} {reads.blocked.length === 1 ? 'page' : 'pages'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-[hsl(var(--growth-good))]">
                        <CheckCircle2Icon className="h-3.5 w-3.5" />
                        Allowed
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <LlmsCard verdict={run.llms} existing={run.llmsText} />

      {run.rendered && (
        <Card>
          <CardTitle
            icon={FileTextIcon}
            title="What AI tools see on your home page"
            hint="Many AI tools skip JavaScript, the code that can add text after a page loads"
          />
          <p className="text-sm">
            {run.rendered.status === 'fail'
              ? `Without JavaScript the page looks almost empty (${run.rendered.words} words)`
              : run.rendered.status === 'warn'
                ? `These tools see only ${run.rendered.words} words and may miss key details`
                : `These tools can read ${run.rendered.words} words without JavaScript`}
          </p>
        </Card>
      )}
    </div>
  );
}

const LLMS_WORDS: Record<LlmsVerdict['lighthouse'], { title: string; tone: string }> = {
  pass: { title: 'Your llms.txt file passed the format check', tone: 'text-[hsl(var(--growth-good))]' },
  fail: { title: 'Your llms.txt file needs changes', tone: 'text-[hsl(var(--rules-medium))]' },
  'not-applicable': { title: "No llms.txt file found", tone: 'text-muted-foreground' },
};

function LlmsCard({ verdict, existing }: { verdict: LlmsVerdict; existing: string | null }) {
  const view = useSeoView();
  const [draft, setDraft] = useState<{ text: string; verdict: LlmsVerdict } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A file the check couldn't read says nothing either way.
  const unread = llmsUnread(verdict);
  // A web page where the file should be: the site has no llms.txt, so there are no mistakes to list or file to show.
  const webPage = llmsIsWebPage(verdict);
  const words = unread
    ? { title: "We couldn't check whether your site has an llms.txt file", tone: 'text-muted-foreground' }
    : webPage
      ? { title: 'The llms.txt address opens a web page instead of a text file', tone: 'text-[hsl(var(--rules-medium))]' }
      : LLMS_WORDS[verdict.lighthouse];
  const write = async () => {
    if (!view.run) return;
    setBusy(true);
    setProblem(null);
    try {
      setDraft(await draftLlmsTxt({ run: view.run, siteName: view.site?.name ?? '', knowledge: getKnowledgeState() }));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The AI didn't reply, so try again");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card data-testid="seo-llms">
      <CardTitle
        icon={FileTextIcon}
        title="Site guide for AI tools (llms.txt)"
        hint="This optional file lists your key pages for AI tools, though Google Search doesn't use it"
        actions={
          <Gated reason={!view.ai.available ? view.ai.reason : movedFrom(view.site, view.run) ? MOVED_REASON : null}>
            <Button size="sm" variant="outline" className="h-8" disabled={busy} onClick={() => void write()}>
              {busy ? <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <SparklesIcon className="mr-1.5 h-3.5 w-3.5" />}
              {busy ? 'Writing draft' : draft ? 'Try another draft' : verdict.lighthouse === 'pass' ? 'Draft a new file with AI' : 'Draft with AI'}
            </Button>
          </Gated>
        }
      />
      <p className={cn('text-sm font-medium', words.tone)}>{words.title}</p>
      {!unread && !webPage && verdict.errors.length > 0 && verdict.lighthouse === 'fail' && (
        <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
          {verdict.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
      {problem && (
        <p className="mt-2 text-sm text-[hsl(var(--rules-critical))]" role="alert">
          {problem}
        </p>
      )}
      {draft && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className={cn('text-xs', draft.verdict.lighthouse === 'pass' ? 'text-[hsl(var(--growth-good))]' : 'text-[hsl(var(--rules-medium))]')}>
              {draft.verdict.lighthouse === 'pass' ? 'This draft passed the Lighthouse format check' : `The draft needs changes (${draft.verdict.errors.join(', ')})`}
            </p>
            <div className="ml-auto flex gap-2">
              <CopyButton text={draft.text} label="Copy" />
              <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => void saveBlobToDisk(new Blob([draft.text], { type: 'text/markdown' }), 'llms.txt')}>
                <DownloadIcon className="h-3.5 w-3.5" />
                Save
              </Button>
            </div>
          </div>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border bg-background p-3 font-mono text-xs text-foreground">{draft.text}</pre>
          <p className="text-xs text-muted-foreground">Review the draft, then upload it as llms.txt in your site's main folder alongside robots.txt</p>
        </div>
      )}
      {!draft && existing && !webPage && verdict.lighthouse !== 'not-applicable' && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">Show your current file</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border bg-background p-3 font-mono text-xs text-foreground">{existing.slice(0, 20000)}</pre>
        </details>
      )}
    </Card>
  );
}
