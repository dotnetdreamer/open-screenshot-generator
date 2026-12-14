// Where a phone mockup's screen sits inside its element, for drawing a
// recording into it (videoExport.ts) and for finding where that recording
// plays on the board (storeCut in src/lib/storePreview/posterFrame.ts).

import { getDeviceDescriptor } from '@/lib/deviceRegistry';
import type { VideoDeviceElementProps } from '@/types/artboard';

// Screen rect relative to the element box. Mirrors deviceChrome's
// bezelPx()/screen style math exactly (all four insets derive from width).
export function deviceScreenRectLocal(el: Pick<VideoDeviceElementProps, 'deviceType' | 'size' | 'scale'>) {
  const screen = getDeviceDescriptor(el.deviceType).screen;
  const boxW = el.size.width * (el.scale || 1);
  const boxH = el.size.height * (el.scale || 1);
  const padding = screen?.paddingPercent ?? { top: 3.5, right: 3.5, bottom: 3.5, left: 3.5 };
  const px = (percent: number) => (boxW * percent) / 100;
  return {
    x: px(padding.left),
    y: px(padding.top),
    width: boxW - px(padding.left) - px(padding.right),
    height: boxH - px(padding.top) - px(padding.bottom),
    radius: screen ? boxW * screen.radiusFactor : boxW * 0.05,
    ...(screen?.radiusBottomFactor !== undefined ? { radiusBottom: boxW * screen.radiusBottomFactor } : {}),
  };
}
