import assert from 'node:assert/strict';
import test from 'node:test';
import React, { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getFlatDeviceChrome, renderDeviceBody } from '../../src/components/open-screenshot-generator/elements/deviceChrome';
import { getDeviceDescriptor } from '../../src/lib/deviceRegistry';
import type { DeviceType } from '../../src/types/artboard';

// The flat frames of tablets and Macs. An iPad has to look like an iPad and an
// Android tablet like an Android tablet: with one plain slab for both, only
// the status bar in the screenshot told them apart.

// The test build compiles JSX to React.createElement, and the component file
// imports React as a type only.
(globalThis as { React?: typeof React }).React = React;

type BodyOptions = { frameColor?: string; frameOpacity?: number; frameStyle?: 'solid' | 'outline' };

/** The body of a device as HTML, upright and 1000 wide unless a box is given. */
function body(deviceType: DeviceType, options: BodyOptions = {}, box?: { width: number; height: number }): string {
  const size = box ?? { width: 1000, height: Math.round(1000 / getDeviceDescriptor(deviceType).nativeAspect) };
  const chrome = getFlatDeviceChrome(deviceType, size.width, options.frameColor);
  return renderToStaticMarkup(createElement(Fragment, null, renderDeviceBody(chrome, size, options)));
}

/** The style of the first node that carries the attribute. */
function styleOf(html: string, attribute: string): Record<string, string> {
  const match = new RegExp(`${attribute}[^>]*style="([^"]*)"`).exec(html);
  assert.ok(match, `no ${attribute} in ${html.slice(0, 200)}`);
  return Object.fromEntries(match[1].split(';').filter(Boolean).map((rule) => {
    const colon = rule.indexOf(':');
    return [rule.slice(0, colon), rule.slice(colon + 1)];
  }));
}

const LENS = 'data-device-camera="lens"';
const GLASS = 'data-device-glass="true"';

test('an iPad has its camera in the long side, a 7-inch Android tablet over the screen', () => {
  for (const device of ['ipad-pro-13', 'ipad-11', 'tablet-10'] as const) {
    const lens = styleOf(body(device), LENS);
    assert.ok(lens.right && !lens.left, device);
    // Near the middle of the long side, inside the bezel.
    assert.ok(Math.abs(parseFloat(lens.top) - 50) < 5, device);
    const bezel = getDeviceDescriptor(device).screen!.paddingPercent.right * 10;
    const radius = parseFloat(lens.width) / 2;
    assert.ok(parseFloat(lens.right) - radius > 0 && parseFloat(lens.right) + radius < bezel, device);
  }
  const small = styleOf(body('tablet-7'), LENS);
  assert.equal(small.left, '50%');
  assert.ok(parseFloat(small.top) > 0 && small.top.endsWith('px'));
});

test('a tablet on its side has the camera where a turned tablet has it', () => {
  // Turned to the left: the right side is on top, and the top is on the left.
  const ipad = styleOf(body('ipad-pro-13', {}, { width: 1376, height: 1032 }), LENS);
  assert.ok(ipad.top.endsWith('px') && ipad.left.endsWith('%') && !ipad.right);
  const small = styleOf(body('tablet-7', {}, { width: 1280, height: 800 }), LENS);
  assert.ok(small.left.endsWith('px') && small.top === '50%');
});

test('an iPad and an Android tablet have corners of their own', () => {
  for (const ipad of ['ipad-pro-13', 'ipad-11'] as const) {
    const { bodyRadiusFactor, screen } = getDeviceDescriptor(ipad);
    // The body runs parallel to the screen, so the bezel is as wide in the
    // corner as along the sides.
    assert.ok(Math.abs(bodyRadiusFactor! - screen!.paddingPercent.top / 100 - screen!.radiusFactor) < 1e-9, ipad);
    for (const android of ['tablet-7', 'tablet-10'] as const) {
      const other = getDeviceDescriptor(android);
      assert.ok(bodyRadiusFactor! > other.bodyRadiusFactor! * 1.4, `${ipad} ${android}`);
      // A Galaxy Tab's screen has square corners.
      assert.ok(screen!.radiusFactor > other.screen!.radiusFactor * 5, `${ipad} ${android}`);
    }
  }
});

test('a dark frame colour is the metal edge, and the glass inside it stays black', () => {
  for (const device of ['ipad-pro-13', 'ipad-11', 'tablet-7', 'tablet-10'] as const) {
    // The grey-brown a design gives its phone to show on a dark artboard.
    const glass = styleOf(body(device, { frameColor: '#5f584f' }), GLASS);
    assert.equal(glass['background-color'], '#070708', device);
    const [width, , edge] = glass.border.split(' ');
    assert.equal(edge.toUpperCase(), '#8F8A84', device);
    // Thinner than a quarter of the bezel, so it is an edge and not a frame.
    assert.ok(parseFloat(width) >= 1 && parseFloat(width) < getDeviceDescriptor(device).screen!.paddingPercent.top * 2.6, device);
  }
  // Without a colour of its own the frame is a dark one too.
  assert.match(body('ipad-11'), /data-device-glass/);
});

test('a painted, see-through or hollow tablet keeps its look', () => {
  // Light and bright colours cover the whole front, and so does a colour that
  // cannot be read. The camera is still there.
  for (const frameColor of ['#FFFFFF', '#A855F7', '#f4eddd', 'rebeccapurple']) {
    const html = body('ipad-pro-13', { frameColor });
    assert.doesNotMatch(html, /data-device-glass/, frameColor);
    assert.match(html, /data-device-camera="lens"/, frameColor);
  }
  assert.equal(body('ipad-pro-13', { frameOpacity: 0.4 }), '');
  assert.equal(body('ipad-pro-13', { frameStyle: 'outline' }), '');
  // A phone is told apart by its island or camera hole.
  assert.equal(body('iphone-15-pro', { frameColor: '#5f584f' }), '');
});

test('a MacBook has black glass round its screen and a notch of the same glass', () => {
  const lid = (options: BodyOptions) => styleOf(body('macbook', options), 'data-device-chassis="lid"');
  const notch = (frameColor?: string) =>
    renderToStaticMarkup(createElement(Fragment, null, getFlatDeviceChrome('macbook', 1000, frameColor).notch));
  assert.equal(lid({ frameColor: '#5f584f' })['background-color'], '#070708');
  assert.match(lid({ frameColor: '#5f584f' }).border, /#8F8A84$/i);
  // A colour set for the notch itself still wins.
  assert.match(notch('#5f584f'), /background-color:var\(--notch-bg, #070708\)/);
  // A painted lid keeps its colour, and its notch goes with it.
  assert.match(lid({ frameColor: '#FFFFFF' })['background-color'], /^var\(--frame-bg/);
  assert.match(notch('#FFFFFF'), /var\(--notch-bg, var\(--frame-bg, #1a1a1e\)\)/);
  // The see-through preset fades the whole Mac, screen shell and base.
  assert.match(body('macbook', { frameOpacity: 0.4 }), /data-device-chassis-root="true" style="opacity:0.4"/);
});
