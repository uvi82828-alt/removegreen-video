import test from 'node:test';
import assert from 'node:assert/strict';
import { alphaForPixel, detectGreen, keyFrame, stabilizeAlpha } from '../src/chroma.js';

test('green pixels become transparent while non-green pixels remain', () => {
  const image = { data: new Uint8ClampedArray([34, 197, 94, 255, 220, 30, 30, 255]) };
  const result = keyFrame(image, { r: 34, g: 197, b: 94 }, { strength: 62, edge: 28, spill: 35 });
  assert.equal(result.data[3], 0);
  assert.ok(result.data[7] > 0);
});

test('existing alpha transparency is preserved for transparent video frames', () => {
  const image = { data: new Uint8ClampedArray([0, 0, 0, 0, 220, 30, 30, 180]) };
  const result = keyFrame(image, { r: 34, g: 197, b: 94 }, { strength: 62, edge: 28, spill: 35 });
  assert.equal(result.data[3], 0);
  assert.equal(result.data[7], 180);
});

test('alpha responds to strength and edge settings', () => {
  const low = alphaForPixel(40, 150, 65, { r: 34, g: 197, b: 94 }, 35, 20, 30).alpha;
  const high = alphaForPixel(40, 150, 65, { r: 34, g: 197, b: 94 }, 75, 20, 30).alpha;
  assert.ok(high <= low);
});

test('edge and spill controls change processed pixels', () => {
  const target = { r: 34, g: 197, b: 94 };
  const tight = alphaForPixel(0, 15, 0, target, 62, 0, 35).alpha;
  const soft = alphaForPixel(0, 15, 0, target, 62, 100, 35).alpha;
  assert.notEqual(tight, soft);

  const noSpill = keyFrame({ data: new Uint8ClampedArray([0, 45, 0, 255]) }, target, { strength: 62, edge: 28, spill: 0 });
  const heavySpill = keyFrame({ data: new Uint8ClampedArray([0, 45, 0, 255]) }, target, { strength: 62, edge: 28, spill: 100 });
  assert.ok(heavySpill.data[1] < noSpill.data[1]);
});

test('green detector finds dominant green samples', () => {
  const result = detectGreen({ data: new Uint8ClampedArray([20, 180, 50, 255, 25, 190, 55, 255, 220, 20, 20, 255, 0, 0, 0, 255]) });
  assert.ok(result.g > result.r);
  assert.ok(result.g > result.b);
});

test('alpha stabilization keeps a boundary detail through a threshold flicker without retaining full green', () => {
  const previous = new Uint8ClampedArray([220]);
  const frame = { data: new Uint8ClampedArray([20, 180, 50, 72]) };
  stabilizeAlpha(frame, previous);
  assert.ok(frame.data[3] > 72);
  assert.ok(frame.data[3] < 140);
  assert.equal(previous[0], frame.data[3]);
});

test('alpha stabilization allows a fully transparent pixel to disappear', () => {
  const previous = new Uint8ClampedArray([220]);
  const frame = { data: new Uint8ClampedArray([34, 197, 94, 0]) };
  stabilizeAlpha(frame, previous);
  assert.equal(frame.data[3], 0);
});

test('spill removal preserves opaque subject RGB and only corrects translucent edges', () => {
  const target = { r: 34, g: 197, b: 94 };
  const settings = { strength: 62, edge: 28, spill: 100 };
  const skin = keyFrame({ data: new Uint8ClampedArray([190, 130, 110, 255]) }, target, settings);
  assert.ok(skin.data[3] >= 245);
  assert.deepEqual(Array.from(skin.data.slice(0, 3)), [190, 130, 110]);

  const greenEdge = keyFrame({ data: new Uint8ClampedArray([20, 100, 40, 255]) }, target, settings);
  assert.ok(greenEdge.data[3] > 0 && greenEdge.data[3] < 255);
  assert.ok(greenEdge.data[1] < 100);
});

test('dark mixed pixels retain a narrow fine-detail alpha while bright green is removed', () => {
  const target = { r: 34, g: 197, b: 94 };
  const cableEdge = alphaForPixel(20, 100, 40, target, 62, 28, 35);
  const green = alphaForPixel(34, 197, 94, target, 62, 28, 35);
  assert.ok(cableEdge.alpha >= 64);
  assert.equal(green.alpha, 0);
});

test('alpha stabilization initializes from a new frame buffer', () => {
  const frame = { data: new Uint8ClampedArray([20, 180, 50, 0, 220, 30, 30, 255]) };
  const next = stabilizeAlpha(frame, null);
  assert.deepEqual(Array.from(next), [0, 255]);
});
