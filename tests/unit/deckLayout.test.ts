import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deckBoardBox, deckScale } from '@/components/open-screenshot-generator/start/quickstart/deckLayout';

// What TemplateMatchCard makes of a box: its boards, the 8px gaps between
// them and 24px of padding.
function cardWidth(canvas: { width: number; height: number }, scale: number): number {
  const box = deckBoardBox(canvas, scale);
  return box.boardWidth * box.boardsShown + 8 * (box.boardsShown - 1) + 24;
}

// The deck's flex-wrap: how many cards of this width sit on one row, 16px apart.
function perRow(deckWidth: number, width: number): number {
  return Math.floor((deckWidth + 16) / (width + 16));
}

const PHONE = { width: 1290, height: 2796 };
const MAC = { width: 2880, height: 1800 };
const WATCH = { width: 410, height: 502 };

test('three cards across the desktop window, where full size fitted two', () => {
  // The deck in the desktop app's own 1440px window.
  assert.equal(perRow(1310, cardWidth(PHONE, 1)), 2, 'full size, as it was');
  const scale = deckScale(1310);
  assert.ok(scale < 1 && scale > 0.95, `scale ${scale}`);
  for (const canvas of [PHONE, MAC, WATCH]) assert.ok(perRow(1310, cardWidth(canvas, scale)) >= 3, `three of ${canvas.width}x${canvas.height}`);
});

test('full size where three fit, then two, then one, never larger', () => {
  assert.equal(deckScale(1400), 1);
  assert.equal(deckScale(2400), 1);
  // Three would need the boards below three quarters: two at full size.
  const two = deckScale(960);
  assert.equal(two, 1);
  assert.equal(perRow(960, cardWidth(PHONE, two)), 2);
  // A phone screen: one card, smaller.
  const one = deckScale(390);
  assert.ok(one < 1);
  assert.equal(perRow(390, cardWidth(MAC, one)), 1);
  assert.equal(deckScale(0), 1, 'before the deck is measured');
});

test('a smaller card shows the same boards, smaller', () => {
  for (const scale of [1, 0.9, 0.8, 0.75]) assert.equal(deckBoardBox(PHONE, scale).boardsShown, 3);
  assert.equal(deckBoardBox(MAC, 0.8).boardsShown, 1);
  const full = deckBoardBox(PHONE);
  const smaller = deckBoardBox(PHONE, 0.8);
  assert.ok(Math.abs(smaller.boardHeight - full.boardHeight * 0.8) < 1e-9);
});
