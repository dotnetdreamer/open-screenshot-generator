"use client";
import { Suspense, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { OpenScreenshotGeneratorLayout } from "@/components/open-screenshot-generator/OpenScreenshotGeneratorLayout";
import { AppReadySignal } from "@/components/open-screenshot-generator/AppReadySignal";
import { EditorChromeSkeleton } from "@/components/open-screenshot-generator/EditorChromeSkeleton";
import { PANEL_PARAM } from "@/lib/panels/url";

// The panel window's own root. Split out of the main bundle because the editor
// never needs it and a panel window is opened one at a time, by hand.
const DetachedPanelsWindow = dynamic(
  () =>
    import("@/components/open-screenshot-generator/panels/DetachedPanelsWindow").then(
      (module) => module.DetachedPanelsWindow
    ),
  { ssr: false }
);

/** Nothing to subscribe to: once the page is in the browser, the answer stays true. */
const subscribeToNothing = () => () => {};

/**
 * Which of the two apps this document is.
 *
 * `?panel=` means a detached panel window: the same bundle, on another monitor,
 * showing the editor's dock and nothing else. Everything below the Suspense
 * boundary is client only under `output: 'export'`, so reading the query here
 * costs nothing extra and cannot mismatch hydration. The skeleton that the
 * static HTML carries is hidden in a panel window before first paint by the
 * boot script in lib/panels/boot.ts.
 */
function EditorOrPanel() {
  const params = useSearchParams();
  // The export never renders this on the server, so its first render is
  // already in the browser. `next dev` renders it on the server too, without
  // what only the browser has (the project in the address, the tabs in session
  // storage), and React then logs "Hydration failed" and draws the editor
  // again. So until hydration is over this draws the skeleton, as the
  // export's HTML does.
  const inBrowser = useSyncExternalStore(subscribeToNothing, () => true, () => false);
  if (!inBrowser) return <EditorChromeSkeleton />;
  if (params.get(PANEL_PARAM)) return <DetachedPanelsWindow />;
  return (
    <>
      <OpenScreenshotGeneratorLayout />
      {/* Closes the desktop splash. A panel window must never send it: the
          splash belongs to the editor's first paint, not to a tool window. */}
      <AppReadySignal />
    </>
  );
}

export default function HomePage() {
  return (
    <main className="h-screen w-screen flex flex-col bg-background text-foreground overflow-hidden">
      {/* Suspense is required because both branches read the URL, and
          useSearchParams bails out of static prerendering (output: 'export').
          The fallback paints the editor frame into the static HTML so the app
          appears instantly instead of a blank page until the bundle hydrates. */}
      <Suspense fallback={<EditorChromeSkeleton />}>
        <EditorOrPanel />
      </Suspense>
    </main>
  );
}
