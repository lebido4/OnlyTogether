import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../src/errors.js';
import { parseVideoSource } from '../src/validation.js';

const DEFAULT_SEED = 0x5eed1234;
const DEFAULT_CASES = 1500;
const YOUTUBE_ID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
const RUTUBE_ID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
const ASCII_CHARS =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:/?#[]@!$&\'()*+,;=._~-% <>"`\\\n\t';

function envInteger(name, fallback) {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

class Rng {
  constructor(seed) {
    this.state = seed >>> 0;
  }

  next() {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state;
  }

  int(max) {
    return this.next() % max;
  }

  pick(items) {
    return items[this.int(items.length)];
  }

  bool() {
    return (this.next() & 1) === 1;
  }
}

function randomString(rng, chars, minLength, maxLength) {
  const length = minLength + rng.int(maxLength - minLength + 1);
  let value = '';
  for (let index = 0; index < length; index += 1) {
    value += rng.pick(chars);
  }
  return value;
}

function randomIntegerText(rng, { signed = false } = {}) {
  const digits = randomString(rng, '0123456789', 1, 12).replace(/^0+/, '') || '0';
  return signed && rng.bool() ? `-${digits}` : digits;
}

function randomQuery(rng) {
  const pairs = 1 + rng.int(5);
  const result = [];
  for (let index = 0; index < pairs; index += 1) {
    result.push(
      `${randomString(rng, ASCII_CHARS, 0, 12)}=${randomString(rng, ASCII_CHARS, 0, 20)}`
    );
  }
  return result.join('&');
}

function randomUrlLikeInput(rng) {
  const host = rng.pick([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'youtu.be',
    'rutube.ru',
    'vk.com',
    'vk.ru',
    'vkvideo.ru',
    randomString(rng, ASCII_CHARS, 0, 24)
  ]);
  const protocol = rng.pick(['https://', 'http://', '//', '', 'ftp://']);
  const path = randomString(rng, ASCII_CHARS, 0, 80);
  const query = rng.bool() ? `?${randomQuery(rng)}` : '';
  return `${protocol}${host}/${path}${query}`;
}

function randomIframeInput(rng) {
  const quote = rng.pick(['"', "'"]);
  const src = rng.pick([randomUrlLikeInput(rng), randomString(rng, ASCII_CHARS, 0, 120)]);
  return `<iframe ${randomString(rng, ASCII_CHARS, 0, 24)} src=${quote}${src}${quote}></iframe>`;
}

function randomFuzzInput(rng) {
  return rng.pick([
    () => randomString(rng, ASCII_CHARS, 0, 256),
    () => randomUrlLikeInput(rng),
    () => randomIframeInput(rng),
    () => `https://vk.com/video${randomIntegerText(rng, { signed: true })}_${randomIntegerText(rng)}`,
    () => `https://rutube.ru/video/${randomString(rng, ASCII_CHARS, 0, 100)}/`,
    () => `https://www.youtube.com/watch?v=${randomString(rng, ASCII_CHARS, 0, 40)}`,
    () => ({ toString: () => randomUrlLikeInput(rng) })
  ])();
}

function assertAppError(error, input, seed, index) {
  assert.ok(
    error instanceof AppError,
    `Unexpected error for seed=${seed} case=${index} input=${JSON.stringify(input)}: ${error?.stack ?? error}`
  );
  assert.equal(error.status, 400);
  assert.match(
    error.code,
    /^(VALIDATION_ERROR|INVALID_VIDEO_URL|INVALID_YOUTUBE_URL|INVALID_RUTUBE_URL|INVALID_VK_VIDEO_URL|UNSUPPORTED_VIDEO_URL)$/
  );
}

function assertParsedVideoSource(result, input, seed, index) {
  assert.ok(result, `Empty result for seed=${seed} case=${index} input=${JSON.stringify(input)}`);
  assert.match(result.provider, /^(youtube|rutube|vk)$/);
  assert.equal(typeof result.providerLabel, 'string');
  assert.equal(typeof result.videoId, 'string');
  assert.equal(typeof result.videoUrl, 'string');
  assert.equal(typeof result.embedUrl, 'string');
  assert.ok(result.videoId.length > 0);
  assert.doesNotThrow(() => new URL(result.videoUrl));
  assert.doesNotThrow(() => new URL(result.embedUrl));
}

test('parseVideoSource fuzzes arbitrary user input without unexpected crashes', () => {
  const seed = envInteger('FUZZ_SEED', DEFAULT_SEED);
  const cases = envInteger('FUZZ_CASES', DEFAULT_CASES);
  const rng = new Rng(seed);

  for (let index = 0; index < cases; index += 1) {
    const input = randomFuzzInput(rng);
    try {
      assertParsedVideoSource(parseVideoSource(input), input, seed, index);
    } catch (error) {
      assertAppError(error, input, seed, index);
    }
  }
});

test('parseVideoSource keeps generated valid YouTube, RUTUBE and VK URLs canonical', () => {
  const seed = envInteger('FUZZ_SEED', DEFAULT_SEED) ^ 0xa11ce;
  const cases = Math.max(100, Math.floor(envInteger('FUZZ_CASES', DEFAULT_CASES) / 5));
  const rng = new Rng(seed);

  for (let index = 0; index < cases; index += 1) {
    const youtubeId = randomString(rng, YOUTUBE_ID_CHARS, 11, 11);
    const youtubeInput = rng.pick([
      `https://www.youtube.com/watch?v=${youtubeId}`,
      `https://youtu.be/${youtubeId}`,
      `https://m.youtube.com/shorts/${youtubeId}`,
      `<iframe src="https://www.youtube.com/embed/${youtubeId}?start=${rng.int(300)}"></iframe>`
    ]);
    const youtube = parseVideoSource(youtubeInput);
    assert.equal(youtube.provider, 'youtube');
    assert.equal(youtube.videoId, youtubeId);
    assert.equal(youtube.videoUrl, `https://www.youtube.com/watch?v=${youtubeId}`);
    assert.equal(new URL(youtube.embedUrl).searchParams.get('enablejsapi'), '1');

    const rutubeId = randomString(rng, RUTUBE_ID_CHARS, 8, 36);
    const privateKey = randomString(rng, RUTUBE_ID_CHARS, 8, 24);
    const rutubeInput = rng.pick([
      `https://rutube.ru/video/${rutubeId}/`,
      `https://rutube.ru/shorts/${rutubeId}/`,
      `https://rutube.ru/play/embed/${rutubeId}/`,
      `https://rutube.ru/video/private/${rutubeId}/?p=${privateKey}`
    ]);
    const rutube = parseVideoSource(rutubeInput);
    assert.equal(rutube.provider, 'rutube');
    assert.equal(rutube.videoId, rutubeId);
    assert.match(rutube.embedUrl, /^https:\/\/rutube\.ru\/play\/embed\//);

    const ownerId = randomIntegerText(rng, { signed: true });
    const videoId = randomIntegerText(rng);
    const hash = randomString(rng, RUTUBE_ID_CHARS, 6, 18);
    const vkInput = rng.pick([
      `https://vk.com/video${ownerId}_${videoId}`,
      `https://vk.ru/video${ownerId}_${videoId}?hash=${hash}`,
      `https://vkvideo.ru/video_ext.php?oid=${ownerId}&id=${videoId}&hash=${hash}&hd=3`
    ]);
    const vk = parseVideoSource(vkInput);
    assert.equal(vk.provider, 'vk');
    assert.equal(vk.videoId, `${ownerId}_${videoId}`);
    assert.equal(vk.videoUrl, `https://vk.com/video${ownerId}_${videoId}`);
    assert.equal(new URL(vk.embedUrl).searchParams.get('js_api'), '1');
  }
});
