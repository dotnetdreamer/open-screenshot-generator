"use client";

// Write with AI, above the caption: a caption from a line about the post and
// the words on the project's screenshots, or one caption fitted to each
// network's length and style. It goes to the AI the person set up for Growth
// (Claude Code, Codex or the AI panel), and Undo puts back what was there.

import React, { useEffect, useMemo, useState } from 'react';
import { Loader2Icon, SparklesIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useToast } from '@/hooks/use-toast';
import { growthAiLabel, growthAiUnavailableReason, isGrowthAiAvailable, onGrowthAiChange, refreshGrowthAi, runSocialPrompt } from '@/lib/growth/ai';
import { captionPrompt, cleanCaption, networkPrompt, overLimit, projectWords, readNetworkCaptions } from '@/lib/social/aiWriting';
import { NETWORKS } from '@/lib/social/networks';
import type { NetworkId } from '@/lib/social/types';
import { SocialTextarea as Textarea, useSocialView } from './SocialShared';

function useSocialAi(): { available: boolean; label: string | null; reason: string | null } {
  const read = () => ({ available: isGrowthAiAvailable(), label: growthAiLabel(), reason: growthAiUnavailableReason() });
  const [ai, setAi] = useState(read);
  useEffect(() => {
    if (!isGrowthAiAvailable()) refreshGrowthAi();
    setAi(read());
    return onGrowthAiChange(() => setAi(read()));
  }, []);
  return ai;
}

export function AiWriter({
  caption,
  networks,
  onCaption,
  onNetworkCaptions,
}: {
  caption: string;
  networks: NetworkId[];
  onCaption: (caption: string) => void;
  onNetworkCaptions: (captions: Partial<Record<NetworkId, string>>) => void;
}) {
  const { project, state } = useSocialView();
  const { toast } = useToast();
  const ai = useSocialAi();
  const [open, setOpen] = useState(false);
  const [about, setAbout] = useState('');
  const [busy, setBusy] = useState<'one' | 'each' | null>(null);
  const words = useMemo(() => projectWords(project.artboards as never), [project.artboards]);
  const workspace = state.workspace?.name;
  const appName = workspace && workspace !== 'My workspace' ? workspace : project.name;

  const write = async (mode: 'one' | 'each') => {
    setBusy(mode);
    const brief = { about, appName, projectWords: words, networks, caption };
    try {
      if (mode === 'one') {
        const answer = cleanCaption(await runSocialPrompt(captionPrompt(brief)));
        if (!answer) throw new Error('The AI sent back no caption. Try again');
        onCaption(answer);
      } else {
        const captions = readNetworkCaptions(await runSocialPrompt(networkPrompt(brief)), networks);
        if (!captions) throw new Error("The AI's answer couldn't be read. Try again");
        onNetworkCaptions(captions);
        const long = overLimit(captions);
        if (long.length > 0) toast({ title: 'Some captions are a little long', description: `Check ${long.map((network) => NETWORKS[network].name).join(' and ')}: the counters show how much to cut.` });
      }
      setOpen(false);
    } catch (error) {
      console.error('Social: Write with AI failed', error);
      toast({ title: "The AI didn't write a caption", description: error instanceof Error ? error.message : 'Try again.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" title={ai.available ? `Writes with ${ai.label}` : (ai.reason ?? undefined)}>
          <SparklesIcon className="mr-1 h-3.5 w-3.5 text-[hsl(var(--social-accent))]" />
          Write with AI
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96" align="start">
        {!ai.available ? (
          <p className="text-sm text-muted-foreground">{ai.reason ?? 'Set up an AI first'}</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            <p className="text-xs font-medium">What&apos;s the post about?</p>
            <Textarea value={about} onChange={(event) => setAbout(event.target.value)} rows={3} placeholder="A new dark mode, out today" className="text-sm" autoFocus />
            <p className="text-[11px] text-muted-foreground">
              {words.length > 0 ? `${ai.label} also reads the words on ${project.name || 'the open project'}'s screenshots.` : `${ai.label} writes it.`}
              {caption.trim() ? ' It improves the caption you have.' : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void write('one')} disabled={busy !== null || (!about.trim() && !caption.trim() && words.length === 0)}>
                {busy === 'one' && <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                {caption.trim() ? 'Make the caption better' : 'Write the caption'}
              </Button>
              {networks.length > 1 && (
                <Button size="sm" variant="outline" onClick={() => void write('each')} disabled={busy !== null || (!about.trim() && !caption.trim() && words.length === 0)} title="A caption of its own for each network, in its style and length">
                  {busy === 'each' && <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Write one for each network
                </Button>
              )}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
