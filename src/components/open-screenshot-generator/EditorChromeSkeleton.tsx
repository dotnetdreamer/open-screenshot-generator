import { Skeleton } from "@/components/ui/skeleton";
import { PALETTE_PX, PALETTE_WIDTH_VAR } from "@/lib/layoutBoot";

/**
 * Static shell shown as the Suspense fallback for the editor. Because
 * OpenScreenshotGeneratorLayout calls useSearchParams under `output: 'export'`,
 * the page bails out to client-side rendering — without a fallback the served
 * HTML is blank until the whole JS bundle downloads and hydrates. This paints the
 * editor's frame (activity bar, palette, toolbar, canvas, right dock) from the first
 * byte, so the app looks present immediately and there's no white flash before
 * hydration.
 *
 * Widths mirror the real chrome (the bar 4.5rem, the palette as the user left it,
 * right dock w-80/20rem) so the swap to the live UI doesn't shift layout.
 *
 * No strip is reserved under the toolbar for LocaleViewNotice, for the same
 * reason none is reserved for LocalFontNotice above it: this shell renders
 * before the project has been read out of Dexie, so it cannot know whether
 * either one applies, and a strip reserved unconditionally would shift the
 * canvas down on every load that does not need it, which is most of them. The
 * locale strip has the stronger guarantee of the two: activeLocale is plain
 * component state that starts at null (the base language) on every load, so
 * the notice provably cannot be showing at the moment of the swap. If it ever
 * becomes persisted and restored before first paint, reserve its height here.
 */
export function EditorChromeSkeleton() {
  return (
    // data-editor-chrome-skeleton is what globals.css hides in a detached panel
    // window, which is served this same HTML and has no editor to frame.
    <div
      className="flex h-full w-full overflow-hidden bg-background"
      aria-hidden="true"
      data-editor-chrome-skeleton
    >
      {/* The activity bar (ActivityBar.tsx) */}
      <div className="hidden w-[4.5rem] shrink-0 flex-col items-center gap-3 border-r bg-sidebar py-3 md:flex">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-12 rounded-md" />
        ))}
      </div>

      {/* The palette (SidePanel.tsx). Its border is inside, so a hidden one
          leaves no line. */}
      <aside className="hidden shrink-0 overflow-hidden lg:flex" style={{ width: `var(${PALETTE_WIDTH_VAR}, ${PALETTE_PX.wide}px)` }}>
        <div className="flex w-full min-w-0 flex-col border-r bg-sidebar">
          <div className="flex items-center gap-3 border-b px-2 py-2.5">
            <Skeleton className="h-10 w-10 shrink-0 rounded-lg" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-40 max-w-full" />
              <Skeleton className="h-2.5 w-32 max-w-full" />
            </div>
          </div>
          <div className="flex flex-col gap-4 p-3">
            <Skeleton className="h-9 w-full rounded-md" />
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 9 }).map((_, i) => (
                <Skeleton key={i} className="aspect-square w-full rounded-md" />
              ))}
            </div>
            <Skeleton className="h-3 w-24" />
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="aspect-square w-full rounded-md" />
              ))}
            </div>
          </div>
        </div>
      </aside>

      {/* Center: tab strip, toolbar, canvas */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* The project tab strip (tabs/ProjectTabBar.tsx), as tall as the real
            one. It is hidden on a phone until a second tab exists, so it is
            reserved from md up only. */}
        <div className="hidden h-10 shrink-0 items-end gap-1 border-b bg-muted/60 pl-1.5 md:flex dark:bg-muted/30">
          <div className="-mb-px flex h-[33px] w-52 items-center gap-2 rounded-t-[10px] border border-b-0 bg-card px-2.5">
            <Skeleton className="h-3.5 w-3.5 rounded-[3px]" />
            <Skeleton className="h-3 w-28" />
          </div>
        </div>
        <div className="flex h-12 shrink-0 items-center gap-2 border-b bg-card px-3">
          <Skeleton className="h-7 w-16 rounded-md" />
          <Skeleton className="h-7 w-16 rounded-md" />
          <div className="mx-1 h-5 w-px bg-border" />
          <Skeleton className="h-7 w-7 rounded-md" />
          <Skeleton className="h-7 w-7 rounded-md" />
          <div className="mx-1 h-5 w-px bg-border" />
          <Skeleton className="h-7 w-24 rounded-md" />
          <div className="ml-auto flex items-center gap-2">
            <Skeleton className="h-7 w-20 rounded-md" />
            <Skeleton className="h-7 w-20 rounded-md" />
          </div>
        </div>
        <div className="flex flex-1 items-start gap-4 overflow-hidden p-6">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-3">
              <Skeleton className="h-[560px] w-[270px] rounded-[2rem]" />
              <Skeleton className="h-4 w-24 rounded" />
            </div>
          ))}
        </div>
      </div>

      {/* Right dock (matches w-80 / 20rem) */}
      <aside className="hidden h-full w-80 shrink-0 flex-col border-l bg-card lg:flex">
        <div className="flex h-9 items-center border-b px-3">
          <Skeleton className="h-3.5 w-24" />
        </div>
        <div className="flex flex-col gap-4 p-4">
          <Skeleton className="h-24 w-full rounded-md" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-9 w-full rounded-md" />
          <Skeleton className="h-9 w-full rounded-md" />
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-9 w-full rounded-md" />
        </div>
      </aside>
    </div>
  );
}
