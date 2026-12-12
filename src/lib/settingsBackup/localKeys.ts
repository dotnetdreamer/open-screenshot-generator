// The localStorage keys of the settings that their own components keep (the
// right panel, the timeline, the tips at startup), named once here so those
// components and the settings file read and write the same ones.

export const RIGHT_PANEL_KEYS = {
  open: 'abs-right-dock-open',
  tab: 'abs-right-dock-tab',
  width: 'abs-right-dock-width',
  layersHeight: 'abs-right-dock-layers-height',
} as const;

export const TIMELINE_KEYS = {
  open: 'abs-timeline-open',
  height: 'abs-timeline-height',
} as const;

export const STARTUP_TIPS_KEY = 'open-screenshot-generator.show-startup-tips';

/**
 * What each of those settings is while its key is not there, as on a new
 * install. The settings file writes them out too, so restoring a file saved
 * at the defaults puts the defaults back. Widths and heights in pixels.
 */
export const RIGHT_PANEL_DEFAULTS = { open: true, tab: 'properties', width: 320, layersHeight: 260 } as const;
export const TIMELINE_DEFAULTS = { open: true, height: 160 } as const;
export const STARTUP_TIPS_DEFAULT = true;

/**
 * Sent on `window` once a settings file has been put in place. A component
 * that reads its settings when it mounts reads them again on it, and treats a
 * key that is not there as its default.
 */
export const SETTINGS_APPLIED_EVENT = 'osg:settings-applied';
