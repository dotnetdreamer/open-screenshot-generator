// The palette opens at the width the user left it at, but the loading shell
// (EditorChromeSkeleton) is on screen before any bundle can say which that is.
// So this script runs blocking in <head>, beside the theme's and for the same
// reason, and puts the width in a CSS variable for the shell to read.
//
// Not a client module: layout.tsx runs on the server, where importing from one
// gives a reference in place of the string.

/** Where the layout is kept (workspaceLayout.ts). */
export const LAYOUT_STORAGE_KEY = 'open-screenshot-generator.workspace-layout';

/** The palette's width at each stop, in pixels. */
export const PALETTE_PX = { wide: 288, narrow: 184, hidden: 0 } as const;

/** The variable the shell reads. Unset, the palette is wide. */
export const PALETTE_WIDTH_VAR = '--palette-width';

export const LAYOUT_BOOT_SCRIPT = `(function(){try{var w=${JSON.stringify(PALETTE_PX)}[JSON.parse(localStorage.getItem(${JSON.stringify(
  LAYOUT_STORAGE_KEY
)})).panels.editor.size];if(typeof w==='number')document.documentElement.style.setProperty(${JSON.stringify(
  PALETTE_WIDTH_VAR
)},w+'px');}catch(e){}})();`;
