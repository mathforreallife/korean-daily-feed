// End-to-end tests for speaking answers (build step 6, spec §5 with PLAN §18),
// on both projects (iphone-webkit, desktop-chromium).
//
// A small lesson of speaking exercises is served as today's lesson from the
// mocked Supabase. SpeechRecognition, getUserMedia, MediaRecorder and
// speechSynthesis are fakes (speechFakes.ts); the Gemini endpoint is answered
// with page.route. Attempts are read from the recorded Supabase writes.
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { recordSupabaseWrites, signedIn, type SupabaseWrites } from './fixtures';
import {
  fakeState,
  fireLateResult,
  geminiMimeForProject,
  installSpeechFakes,
  mockGemini,
  scriptGetUserMedia,
  recorderTypesFor,
  scriptRecognition,
  serveLessonAndSettings,
  TEST_GEMINI_KEY,
  type GeminiCall,
  type GeminiReply,
  type SpeechFakeOptions,
} from './speechFakes';

// ── The lesson ───────────────────────────────────────────────────────────────

type Ex = Record<string, unknown> & { id: string };

function repeat(id: string, ko: string, en: string): Ex {
  return { id, type: 'speak_repeat', skill: 'speaking', refs: ['word:w0001'], est_seconds: 20, hands_free: true, ko, en };
}

function respond(id: string, prompt_ko: string, expected_ko: string[]): Ex {
  return {
    id,
    type: 'speak_respond',
    skill: 'speaking',
    refs: ['word:w0001'],
    est_seconds: 30,
    hands_free: false,
    prompt_ko,
    prompt_en: 'Say where you are going.',
    expected_ko,
    model_answer_ko: expected_ko[0],
  };
}

const DIALOGUE: Ex = {
  id: 'd1',
  type: 'dialogue',
  skill: 'speaking',
  refs: ['word:w0001'],
  est_seconds: 60,
  hands_free: false,
  scenario: 'A colleague says hello.',
  lines: [
    { speaker: 'them', ko: '안녕하세요.', en: 'Hello.' },
    {
      speaker: 'you',
      ko: '안녕하세요. 반가워요.',
      en: 'Hello. Nice to meet you.',
      options: ['안녕하세요. 반가워요.', '안녕하세요. 반가워서.', '안녕히 가세요. 반가워요.'],
      answer: 0,
      refs: ['word:w0001'],
    },
    { speaker: 'them', ko: '이름이 뭐예요?', en: "What's your name?" },
    {
      speaker: 'you',
      ko: '제 이름은 지수예요.',
      en: 'My name is 지수.',
      options: ['제 이름은 지수예요.', '제 이름이 지수예요.', '제 이름은 지수이에요.'],
      answer: 0,
      refs: ['word:w0001'],
    },
  ],
};

function lessonOf(exercises: Ex[]) {
  return {
    schema_version: 1,
    id: '2026-01-01-daily',
    for_date: '2026-01-01',
    kind: 'daily',
    unit_id: 'u03',
    title: 'Speaking test',
    summary: 'Say a few sentences.',
    new_word_ids: [],
    names: ['지수'],
    review_refs: [],
    grammar_ids: [],
    sections: [{ id: 's1', kind: 'speaking', title: 'Speaking', minutes: 2, exercises }],
  };
}

// ── Setup ────────────────────────────────────────────────────────────────────

interface Setup {
  writes: SupabaseWrites;
  gemini: { calls: GeminiCall[]; replies: GeminiReply[] };
  errors: string[];
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/ERR_INTERNET_DISCONNECTED|Failed to load resource|network connection was lost|Load failed|Failed to fetch/i.test(text)) {
      return;
    }
    errors.push(`console: ${text}`);
  });
  return errors;
}

async function setup(
  page: Page,
  info: TestInfo,
  o: { exercises: Ex[]; key?: boolean; fakes?: Partial<SpeechFakeOptions> },
): Promise<Setup> {
  await signedIn(page);
  const writes = await recordSupabaseWrites(page);
  await serveLessonAndSettings(page, lessonOf(o.exercises), { geminiKey: o.key ? TEST_GEMINI_KEY : null });
  await installSpeechFakes(page, { recorderTypes: recorderTypesFor(info.project.name), ...o.fakes });
  const gemini = await mockGemini(page);
  const errors = collectErrors(page);
  await page.goto('./#/lesson');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Speaking test');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('progressbar', { name: 'Lesson progress' })).toBeVisible();
  return { writes, gemini, errors };
}

const exercise = (page: Page) => page.locator('.lesson-exercise');
const controls = (page: Page) => page.locator('.lesson-exercise .speak-controls').first();
const feedback = (page: Page) => page.locator('.feedback-bar');
const micButton = (page: Page) => exercise(page).getByRole('button', { name: /^(Tap and say it|Tap to record)$/ });

async function attempts(writes: SupabaseWrites, n: number) {
  await expect.poll(() => writes.rows('attempts').length, { timeout: 10_000 }).toBe(n);
  return writes.rows('attempts');
}

async function expectTitle(page: Page, title: string) {
  await expect(feedback(page).locator('.feedback-title')).toHaveText(title);
}

/** Taps the mic and waits until it is listening. */
async function tapMic(page: Page) {
  await micButton(page).click();
}

async function tryAgain(page: Page) {
  await controls(page).getByRole('button', { name: /^Try again/ }).click();
}

/** Records with Gemini: waits for "Recording…", lets 0.7 s pass (the minimum clip is 0.5 s), then Done. */
async function recordAndDone(page: Page) {
  await expect(controls(page).getByText('Recording… say it now')).toBeVisible();
  await page.waitForTimeout(700);
  await controls(page).getByRole('button', { name: 'Done' }).click();
}

const SKIP = 'Skip, I said it';

// ── Tests ────────────────────────────────────────────────────────────────────

test.describe('speaking answers', () => {
  test('mic only from a tap, after cancelling TTS; an exact answer is right', async ({ page }, info) => {
    const { writes, errors } = await setup(page, info, {
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    await expect(micButton(page)).toBeVisible();
    await expect(micButton(page)).toHaveAccessibleName('Tap and say it');
    let st = await fakeState(page);
    expect(st.mic).toEqual([]); // nothing before the tap
    expect(st.spoken.map((s) => s.text)).toContain('학교에 가요.'); // the prompt auto-played

    await scriptRecognition(page, { interim: '학교에', final: ['학교에 가요'], delayMs: 400 });
    await tapMic(page);
    await expect(controls(page).getByText('Listening… say it now')).toBeVisible();
    await expectTitle(page, 'Correct!');
    await expect(controls(page).locator('.speak-heard-text')).toHaveText('«학교에 가요»');
    await expect(controls(page).locator('.speak-heard-text')).toHaveAttribute('lang', 'ko');

    st = await fakeState(page);
    expect(st.mic).toHaveLength(1);
    expect(st.mic[0]).toMatchObject({
      kind: 'recognition',
      afterGesture: true,
      ttsCancelledBefore: true,
      lang: 'ko-KR',
      maxAlternatives: 5,
      continuous: false,
      interimResults: true,
    });
    expect(st.recActive).toBe(false);

    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({
      exercise_id: 'r1',
      correct: true,
      answer_given: '학교에 가요',
      helped: false,
      partial: false,
      detail: { engine: 'browser', similarity: 1, band: 'correct', tries: 1, best_expected: '학교에 가요.' },
    });
    expect(errors).toEqual([]);
  });

  test('close → "Almost!" with the heard Hangul and highlights; a pass on try 2 is fully right', async ({ page }, info) => {
    const { writes } = await setup(page, info, { exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    await scriptRecognition(page, { final: ['학교에 안 가요'] });
    await tapMic(page);
    const c = controls(page);
    await expect(c.getByText('Almost! Listen and try again.')).toBeVisible();
    await expect(c.locator('.speak-heard-text')).toHaveText('«학교에 안 가요»');
    await expect(c.locator('.speak-heard-text')).toHaveAttribute('lang', 'ko');
    await expect(c.locator('.speak-diff')).toHaveAttribute('lang', 'ko');
    await expect(c.locator('.speak-diff .speak-extra')).toHaveText('안');
    await expect(c.getByRole('button', { name: SKIP })).toBeVisible();
    await expect(c.getByRole('button', { name: /Try again \(2 left\)/ })).toBeVisible();

    await scriptRecognition(page, { final: ['학교에 가요'] });
    await tryAgain(page);
    await expectTitle(page, 'Correct!');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, partial: false, helped: false, answer_given: '학교에 가요' });
    expect(row!.detail).toMatchObject({ tries: 2, similarity: 1 });
  });

  test('second miss explains the mistake and plays the right sentence; 3 misses are wrong', async ({ page }, info) => {
    const { writes } = await setup(page, info, { exercises: [repeat('r1', '물 주세요.', 'Water, please.')] });
    const c = controls(page);
    await scriptRecognition(page, { final: ['물 줘요'] }, { final: ['불 줘요'] }, { final: ['불 줘요'] });
    await tapMic(page);
    await expect(c.getByText(/^(Almost!|Not quite\.) Listen and try again\.$/)).toBeVisible();
    const spokenBefore = (await fakeState(page)).spoken.length;

    await tryAgain(page);
    await expect(c.getByText('Not quite yet. Here is what was different.')).toBeVisible();
    await expect(c.locator('.speak-heard-text')).toHaveText('«불 줘요»');
    await expect(c.locator('.speak-lines')).toContainText('You said ㅂ where it should be ㅁ in 물');
    await expect(c.locator('.speak-tips li').first()).toBeVisible();
    await expect(c.locator('.speak-diff .speak-wrong').first()).toHaveText('물');

    // Auto-play: normal then slow, only after the mic was released.
    await expect.poll(async () => (await fakeState(page)).spoken.length).toBe(spokenBefore + 2);
    const st = await fakeState(page);
    expect(st.spoken.slice(-2).map((s) => [s.text, s.rate])).toEqual([
      ['물 주세요.', 0.9],
      ['물 주세요.', 0.6],
    ]);
    const lastEnd = st.log.lastIndexOf('rec.end');
    const firstExplainSpeak = st.log.findIndex((l, i) => i > lastEnd && l.startsWith('tts.speak:물 주세요.'));
    expect(lastEnd).toBeGreaterThan(-1);
    expect(firstExplainSpeak).toBeGreaterThan(lastEnd);

    // Replay buttons.
    await c.getByRole('button', { name: 'Play the right sentence slowly' }).click();
    await expect.poll(async () => (await fakeState(page)).spoken.at(-1)?.rate).toBe(0.6);
    await c.getByRole('button', { name: 'Play the right sentence', exact: true }).click();
    await expect.poll(async () => (await fakeState(page)).spoken.at(-1)?.rate).toBe(0.9);

    await c.getByRole('button', { name: 'Try again (last try)' }).click();
    await expectTitle(page, 'Not quite');
    await expect(feedback(page).locator('.feedback-answer')).toContainText('물 주세요.');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: false, answer_given: '물 줘요' });
    expect(row!.detail).toMatchObject({ engine: 'browser', tries: 3 });
  });

  test('digits are read as Korean numbers: 커피 2잔 주세요 passes', async ({ page }, info) => {
    const { writes } = await setup(page, info, { exercises: [repeat('r1', '커피 두 잔 주세요.', 'Two coffees, please.')] });
    await scriptRecognition(page, { final: ['커피 2잔 주세요'] });
    await tapMic(page);
    await expectTitle(page, 'Correct!');
    await expect(controls(page).locator('.speak-heard-text')).toHaveText('«커피 2잔 주세요»');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, answer_given: '커피 2잔 주세요' });
  });

  test('speak_respond grades the closest accepted answer', async ({ page }, info) => {
    const { writes } = await setup(page, info, {
      exercises: [respond('p1', '어디에 가요?', ['학교에 가요.', '저는 회사에 가요.'])],
    });
    await scriptRecognition(page, { final: ['저는 회사에 가요'] });
    await tapMic(page);
    await expectTitle(page, 'Correct!');
    const [row] = await attempts(writes, 1);
    expect(row!.detail).toMatchObject({ best_expected: '저는 회사에 가요.', similarity: 1 });
  });

  test('errors: friendly message and Try again; 2 in a row without a key → add-a-key hint; Skip counts as helped', async ({
    page,
  }, info) => {
    const { writes } = await setup(page, info, { exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    const c = controls(page);
    await scriptRecognition(page, { error: 'no-speech' }, { error: 'network' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText("I didn't hear anything.");
    await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(c.getByText(/add a free Gemini key/)).toHaveCount(0);
    await tryAgain(page);
    await expect(c.getByRole('alert')).toContainText('Speech checking needs the internet.');
    await expect(c.getByText('To check your speaking another way, add a free Gemini key in Settings → Speech recognition.')).toBeVisible();
    await expect(c.getByRole('button', { name: 'Check with Gemini instead' })).toHaveCount(0);

    await c.getByRole('button', { name: SKIP }).click();
    await expectTitle(page, 'Marked as said');
    await expect(controls(page)).toContainText('You marked this as said.');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, helped: true, answer_given: '' });
    expect(row!.detail).toMatchObject({ engine: 'self', self_graded: true, errors: ['no-speech', 'network'] });
  });

  test('2 errors with a key → Gemini: recorded after the tap, mic released before the upload, exact request', async ({
    page,
  }, info) => {
    const { writes, gemini } = await setup(page, info, {
      key: true,
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    const c = controls(page);
    await scriptRecognition(page, { error: 'no-speech' }, { error: 'no-speech' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toBeVisible();
    await expect(c.getByRole('button', { name: 'Check with Gemini instead' })).toHaveCount(0);
    await tryAgain(page);
    gemini.replies.push({ transcript: '학교에 가요' });
    await c.getByRole('button', { name: 'Check with Gemini instead' }).click();
    await recordAndDone(page);
    await expectTitle(page, 'Correct!');

    const st = await fakeState(page);
    const gum = st.mic.filter((m) => m.kind === 'getUserMedia');
    expect(gum).toHaveLength(1);
    expect(gum[0]).toMatchObject({ afterGesture: true, ttsCancelledBefore: true });
    expect(gum[0]!.constraints).toMatchObject({ audio: { echoCancellation: true } });
    expect(st.live).toBe(0);

    expect(gemini.calls).toHaveLength(1);
    const call = gemini.calls[0]!;
    expect(call.liveAtRequest).toBe(0);
    expect(call.method).toBe('POST');
    expect(call.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    expect(call.url).not.toContain('key=');
    expect(call.headers['x-goog-api-key']).toBe(TEST_GEMINI_KEY);
    expect(call.headers['content-type']).toBe('application/json');
    expect(call.headers['api-revision']).toBeUndefined();
    const inline = (call.body as { contents: { parts: { inlineData?: { mimeType: string; data: string } }[] }[] })
      .contents[0]!.parts.find((p) => p.inlineData)!.inlineData!;
    expect(inline.mimeType).toBe(geminiMimeForProject(info.project.name));
    expect(inline.data).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(JSON.stringify(call.body)).not.toContain('학교');

    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, answer_given: '학교에 가요' });
    expect(row!.detail).toMatchObject({ engine: 'gemini', errors: ['no-speech', 'no-speech'] });

    // Gemini stays on for the rest of the page load: the next exercise records directly.
    await feedback(page).getByRole('button', { name: 'Continue' }).click();
    await expect(micButton(page)).toHaveAccessibleName('Tap to record');
    const recStarts = (await fakeState(page)).mic.filter((m) => m.kind === 'recognition').length;
    gemini.replies.push({ transcript: '물 주세요' });
    await tapMic(page);
    await recordAndDone(page);
    await expectTitle(page, 'Correct!');
    const after = await fakeState(page);
    expect(after.mic.filter((m) => m.kind === 'recognition')).toHaveLength(recStarts);
    expect(after.mic.filter((m) => m.kind === 'getUserMedia')).toHaveLength(2);
  });

  test('one service-not-allowed offers Gemini at once with the Dictation/Siri text', async ({ page }, info) => {
    await setup(page, info, { key: true, exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    await scriptRecognition(page, { error: 'service-not-allowed' });
    await tapMic(page);
    const alert = controls(page).getByRole('alert');
    if (info.project.name.includes('webkit')) {
      await expect(alert).toContainText("Safari's speech recognition is off.");
      await expect(alert).toContainText('Turn on Dictation (Settings → General → Keyboard → Enable Dictation) or Siri');
    } else {
      await expect(alert).toContainText("This browser's speech recognition is off.");
    }
    await expect(alert.getByRole('button', { name: 'Check with Gemini instead' })).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('Gemini errors (429, offline, 403) show their messages; the key never appears on the page', async ({
    page,
    context,
  }, info) => {
    const { gemini } = await setup(page, info, { key: true, exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    const c = controls(page);
    await scriptRecognition(page, { error: 'service-not-allowed' });
    await tapMic(page);

    gemini.replies.push({ status: 429, body: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } } });
    await c.getByRole('button', { name: 'Check with Gemini instead' }).click();
    await recordAndDone(page);
    await expect(c.getByRole('alert')).toContainText('The free Gemini limit is used up for now.');

    // A used-up quota goes back to the browser's recogniser (it may work now);
    // when that fails again, Gemini is offered again.
    const recBefore = (await fakeState(page)).mic.filter((m) => m.kind === 'recognition').length;
    await scriptRecognition(page, { error: 'service-not-allowed' });
    await tryAgain(page);
    await expect(c.getByRole('button', { name: 'Check with Gemini instead' })).toBeVisible();
    expect((await fakeState(page)).mic.filter((m) => m.kind === 'recognition')).toHaveLength(recBefore + 1);

    await context.setOffline(true);
    await c.getByRole('button', { name: 'Check with Gemini instead' }).click();
    await recordAndDone(page);
    await expect(c.getByRole('alert')).toContainText('Speech checking needs the internet.');
    await context.setOffline(false);

    gemini.replies.push({ status: 403, body: { error: { code: 403, status: 'PERMISSION_DENIED' } } });
    await tryAgain(page);
    await recordAndDone(page);
    await expect(c.getByRole('alert')).toContainText("Gemini didn't accept your key.");
    await expect(c.getByRole('button', { name: 'Check with Gemini instead' })).toHaveCount(0);

    // Gemini is off now: Try again goes back to the browser's recogniser.
    const before = (await fakeState(page)).mic.filter((m) => m.kind === 'recognition').length;
    await scriptRecognition(page, { error: 'no-speech' });
    await tryAgain(page);
    await expect(c.getByRole('alert')).toContainText("I didn't hear anything.");
    expect((await fakeState(page)).mic.filter((m) => m.kind === 'recognition')).toHaveLength(before + 1);

    expect(await page.content()).not.toContain(TEST_GEMINI_KEY);
  });

  test('recognition not allowed → Gemini offered; a blocked mic for recording too → the mic message, no more offers', async ({
    page,
  }, info) => {
    const { gemini } = await setup(page, info, { key: true, exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    const c = controls(page);
    await scriptRecognition(page, { error: 'not-allowed' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText('The microphone is blocked for this site.');
    await scriptGetUserMedia(page, 'NotAllowedError');
    await c.getByRole('button', { name: 'Check with Gemini instead' }).click();
    await expect(c.getByRole('alert')).toContainText('The microphone is blocked for this site.');
    await expect(c.getByRole('button', { name: 'Check with Gemini instead' })).toHaveCount(0);
    await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(c.getByRole('button', { name: SKIP })).toBeVisible();
    expect(gemini.calls).toEqual([]);
    expect((await fakeState(page)).live).toBe(0);
  });

  test('a Gemini model that does not exist (404) says so', async ({ page }, info) => {
    const { gemini } = await setup(page, info, {
      key: true,
      fakes: { noRecognition: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.')],
    });
    gemini.replies.push({ status: 404, body: { error: { code: 404, status: 'NOT_FOUND' } } });
    await expect(micButton(page)).toHaveAccessibleName('Tap to record');
    await tapMic(page);
    await recordAndDone(page);
    await expect(controls(page).getByRole('alert')).toContainText('Gemini model “gemini-3.5-flash-lite” wasn\'t found.');
    // No engine left: only Skip.
    await expect(controls(page).getByRole('button', { name: /^Try again/ })).toHaveCount(0);
    await expect(controls(page).getByRole('button', { name: SKIP })).toBeVisible();
  });

  test('"Can\'t speak now" while listening aborts the session, releases the mic and records nothing', async ({
    page,
  }, info) => {
    const { writes } = await setup(page, info, {
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    await scriptRecognition(page, { hang: true });
    await tapMic(page);
    await expect(controls(page).getByText('Listening… say it now')).toBeVisible();
    await page.getByRole('button', { name: 'Can’t speak now' }).click();
    await expect.poll(async () => (await fakeState(page)).recAborts).toBe(1);
    expect((await fakeState(page)).recActive).toBe(false);
    await fireLateResult(page, '학교에 가요');
    await page.waitForTimeout(300);
    await expect(feedback(page)).toHaveCount(0);
    expect(writes.rows('attempts')).toEqual([]);
  });

  test('"Can\'t speak now" while recording for Gemini stops the tracks and sends nothing', async ({ page }, info) => {
    const { writes, gemini } = await setup(page, info, {
      key: true,
      fakes: { noRecognition: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    await expect(micButton(page)).toHaveAccessibleName('Tap to record');
    await tapMic(page);
    await expect(controls(page).getByText('Recording… say it now')).toBeVisible();
    await expect.poll(async () => (await fakeState(page)).live).toBe(1);
    await page.getByRole('button', { name: 'Can’t speak now' }).click();
    await expect.poll(async () => (await fakeState(page)).live).toBe(0);
    await page.waitForTimeout(300);
    expect(gemini.calls).toEqual([]);
    expect(writes.rows('attempts')).toEqual([]);
  });

  test('no recognition and no key → manual mode; "I said it" counts as helped', async ({ page }, info) => {
    const { writes } = await setup(page, info, {
      fakes: { noRecognition: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    const c = controls(page);
    await expect(c).toContainText('Speech checking isn’t available in this browser.');
    await expect(c).toContainText('Add a free Gemini key in Settings → Speech recognition');
    await c.getByRole('button', { name: 'I said it' }).click();
    await expectTitle(page, 'Marked as said');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, helped: true, answer_given: '' });
    expect(row!.detail).toMatchObject({ engine: 'self', self_graded: true });

    await feedback(page).getByRole('button', { name: 'Continue' }).click();
    await controls(page).getByRole('button', { name: 'I couldn\'t' }).click();
    await expectTitle(page, 'Not quite');
    const rows = await attempts(writes, 2);
    expect(rows[1]).toMatchObject({ correct: false, helped: false });
    expect((await fakeState(page)).mic).toEqual([]);
  });

  test('Home Screen app without a recogniser, with a key, uses Gemini automatically', async ({ page }, info) => {
    test.skip(!info.project.name.includes('webkit'), 'The Home Screen app is an iPhone thing');
    const { gemini } = await setup(page, info, {
      key: true,
      fakes: { standalone: true, noRecognition: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.')],
    });
    await expect(micButton(page)).toHaveAccessibleName('Tap to record');
    gemini.replies.push({ transcript: '학교에 가요' });
    await tapMic(page);
    await recordAndDone(page);
    await expectTitle(page, 'Correct!');
    expect((await fakeState(page)).mic.map((m) => m.kind)).toEqual(['getUserMedia']);
  });

  test('dialogue: the practice mic gives instant feedback, records no attempt, hides while speaking is paused', async ({
    page,
  }, info) => {
    const { writes } = await setup(page, info, { exercises: [DIALOGUE] });
    const e = exercise(page);
    await e.getByRole('radio', { name: '안녕하세요. 반가워요.', exact: true }).click();
    await e.getByRole('button', { name: 'Check' }).click();
    const practice = e.locator('.speak-controls.practice').first();
    await expect(practice.getByRole('button', { name: 'Say it' })).toBeVisible();

    await scriptRecognition(page, { final: ['안녕하세요 반가워요'] }, { final: ['안녕히 가세요'] });
    await practice.getByRole('button', { name: 'Say it' }).click();
    await expect(practice.locator('.speak-practice-result.correct')).toContainText('«안녕하세요 반가워요»');
    let st = await fakeState(page);
    expect(st.mic.at(-1)).toMatchObject({ kind: 'recognition', afterGesture: true, ttsCancelledBefore: true });
    // The next line was shown without being spoken into the open mic.
    await expect(e.getByText('이름이 뭐예요?')).toBeVisible();

    await practice.getByRole('button', { name: 'Say it again' }).click();
    await expect(practice.locator('.speak-verdict')).toHaveText(/^(Almost!|Not quite\.)$/);
    expect(writes.rows('attempts')).toEqual([]);

    // Pausing speaking hides the practice mic; the dialogue goes on.
    await page.getByRole('button', { name: 'Can’t speak now' }).click();
    await expect(e.locator('.speak-controls.practice')).toHaveCount(0);
    await e.getByRole('radio', { name: '제 이름은 지수예요.', exact: true }).click();
    await e.getByRole('button', { name: 'Check' }).click();
    await expectTitle(page, 'Correct!');
    const rows = await attempts(writes, 1);
    expect(rows[0]!.exercise_id).toBe('d1');
    st = await fakeState(page);
    expect(st.mic.filter((m) => !m.afterGesture)).toEqual([]);
  });

  test('layout: 44 px targets, a 64 px mic, 16 px Hangul, no sideways scroll', async ({ page }, info) => {
    await setup(page, info, { exercises: [repeat('r1', '물 주세요.', 'Water, please.')] });
    const mic = micButton(page);
    const box = (await mic.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(64);
    expect(box.height).toBeGreaterThanOrEqual(64);

    await scriptRecognition(page, { final: ['물 줘요'] }, { final: ['불 줘요'] });
    await tapMic(page);
    await tryAgain(page);
    const c = controls(page);
    await expect(c.locator('.speak-explain')).toBeVisible();
    for (const b of await c.getByRole('button').all()) {
      const bb = (await b.boundingBox())!;
      expect(bb.height, await b.innerText()).toBeGreaterThanOrEqual(44);
      expect(bb.width, await b.innerText()).toBeGreaterThanOrEqual(44);
    }
    const sizes = await c.locator('[lang="ko"]').evaluateAll((els) =>
      els.map((el) => parseFloat(getComputedStyle(el).fontSize)),
    );
    expect(sizes.length).toBeGreaterThan(0);
    for (const s of sizes) expect(s).toBeGreaterThanOrEqual(16);
    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowX).toBeLessThanOrEqual(0);
    // Hangul only: no romanized Korean in the explanation.
    expect(await c.innerText()).not.toMatch(/\b(mul|bul|juseyo|jwoyo)\b/i);
  });
});

test.describe('reduced motion', () => {
  test('the listening mic pulses only without reduced motion', async ({ page }, info) => {
    await setup(page, info, { exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    await scriptRecognition(page, { hang: true });
    await tapMic(page);
    const mic = controls(page).locator('.speak-mic.listening');
    await expect(mic).toBeVisible();
    expect(await mic.evaluate((el) => getComputedStyle(el).animationName)).toBe('speak-pulse');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await mic.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// App-tester pass on step 6: every state on screen (screenshots in
// tests/e2e/__screens__/step6/<project>/), keyboard use on the PC, the explain
// screen's playback, the Gemini path's edge cases, "Can't speak now" /
// "Already know" / Help interplay, offline, and the Settings speech section.
// ═════════════════════════════════════════════════════════════════════════════

const SCREENS = fileURLToPath(new URL('./__screens__/step6/', import.meta.url));

async function snap(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: `${SCREENS}${info.project.name}/${name}.png`, fullPage: true, animations: 'disabled' });
}

/**
 * Scrolled as far as the page lets it go towards the middle of the screen, the
 * element's centre hits the element itself (not the tab bar or a sticky bar).
 */
async function expectReachable(loc: Locator, label: string) {
  const hit = await loc.evaluate((el) => {
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (at && (at === el || el.contains(at))) return null;
    const desc = (n: Element | null) => (n ? `${n.tagName.toLowerCase()}.${[...n.classList].join('.')}` : 'nothing');
    return `${desc(at)} in ${desc(at?.parentElement ?? null)} (target at y=${Math.round(r.top)}..${Math.round(r.bottom)}, viewport ${innerHeight})`;
  });
  expect.soft(hit, `${label} is covered`).toBeNull();
}

/** 44 px targets (not covered), 16 px Korean and inputs, Hangul only, no sideways scroll. */
async function checkScreen(page: Page, scope: Locator, label: string) {
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect.soft(overflowX, `${label}: sideways scroll`).toBeLessThanOrEqual(0);
  for (const b of await scope.getByRole('button').all()) {
    if (!(await b.isVisible())) continue;
    const name = ((await b.getAttribute('aria-label')) ?? (await b.innerText())).trim();
    const bb = (await b.boundingBox())!;
    expect.soft(bb.height, `${label}: "${name}" height`).toBeGreaterThanOrEqual(44);
    expect.soft(bb.width, `${label}: "${name}" width`).toBeGreaterThanOrEqual(44);
    if (await b.isEnabled()) await expectReachable(b, `${label}: "${name}"`);
  }
  const ko = await scope.locator('[lang="ko"]').evaluateAll((els) =>
    els
      .filter((el) => (el as HTMLElement).offsetParent !== null && el.textContent!.trim() !== '')
      .map((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), text: el.textContent! })),
  );
  for (const k of ko) {
    expect.soft(k.size, `${label}: Korean "${k.text}" font size`).toBeGreaterThanOrEqual(16);
    expect.soft(k.text, `${label}: Latin letters in Korean text`).not.toMatch(/[A-Za-z]/);
  }
  const inputs = await scope
    .locator('input:not([type=radio]):not([type=checkbox]):not([type=range])')
    .evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
  for (const size of inputs) expect.soft(size, `${label}: input font size`).toBeGreaterThanOrEqual(16);
}

async function expectMicNeverOverlappedTts(page: Page) {
  expect((await fakeState(page)).ttsWhileMicOpen).toEqual([]);
}

test.describe('step 6 screens and flows', () => {
  test('browser path: idle → listening → Almost → explain → pass on the last try is fully right (screens)', async ({
    page,
  }, info) => {
    const { writes, errors } = await setup(page, info, { exercises: [repeat('r1', '물 주세요.', 'Water, please.')] });
    const c = controls(page);
    await expect(micButton(page)).toBeVisible();
    await checkScreen(page, exercise(page), 'idle');
    await snap(page, info, '01-idle');

    await scriptRecognition(
      page,
      // Long enough for the listening screen's checks (Done and Cancel) on a slow WebKit.
      { interim: '물', final: ['물 줘요'], delayMs: 4000 },
      { final: ['불 줘요'] },
      { final: ['물 주세요'] },
    );
    await tapMic(page);
    await expect(c.getByText('Listening… say it now')).toBeVisible();
    await expect(c.locator('.speak-interim')).toHaveText('물');
    // The exercise's own play buttons are off while the mic is open (spec §3.6.4).
    await expect(exercise(page).getByRole('button', { name: 'Play again' })).toBeDisabled();
    await expect(exercise(page).getByRole('button', { name: 'Play slowly' })).toBeDisabled();
    await checkScreen(page, exercise(page), 'listening');
    await snap(page, info, '02-listening');

    await expect(c.getByText(/^(Almost!|Not quite\.) Listen and try again\.$/)).toBeVisible();
    await expect(exercise(page).getByRole('button', { name: 'Play again' })).toBeEnabled();
    await checkScreen(page, exercise(page), 'feedback');
    await snap(page, info, '03-feedback-almost');

    await tryAgain(page);
    await expect(c.locator('.speak-explain')).toBeVisible();
    await expect(c.locator('.speak-lines')).toContainText('You said ㅂ where it should be ㅁ in 물');
    await checkScreen(page, exercise(page), 'explain');
    await snap(page, info, '04-explain');

    await c.getByRole('button', { name: 'Try again (last try)' }).click();
    await expectTitle(page, 'Correct!');
    await expect(c.locator('.speak-heard-text')).toHaveText('«물 주세요»');
    await checkScreen(page, page.locator('.lesson-exercise, .feedback-bar'), 'done-correct');
    await snap(page, info, '05-done-correct-on-try-3');

    const [row] = await attempts(writes, 1);
    // PLAN §18: a pass on ANY try is fully right.
    expect(row).toMatchObject({ correct: true, partial: false, helped: false, answer_given: '물 주세요' });
    expect(row!.detail).toMatchObject({ engine: 'browser', tries: 3, band: 'correct', similarity: 1 });
    await expectMicNeverOverlappedTts(page);
    expect(errors).toEqual([]);
  });

  test('three misses: wrong, with what was heard and the right answer (screen)', async ({ page }, info) => {
    const { writes, errors } = await setup(page, info, {
      exercises: [respond('p1', '어디에 가요?', ['학교에 가요.', '회사에 가요.'])],
    });
    const c = controls(page);
    await scriptRecognition(page, { final: ['학생이에요'] }, { final: ['학교예요'] }, { final: ['핵교에 가세요'] });
    await tapMic(page);
    await expect(c.getByText(/^(Almost!|Not quite\.) Listen and try again\.$/)).toBeVisible();
    await tryAgain(page);
    await expect(c.locator('.speak-explain')).toBeVisible();
    await c.getByRole('button', { name: 'Try again (last try)' }).click();
    await expectTitle(page, 'Not quite');
    await expect(c.locator('.speak-done.wrong .speak-heard-text')).toBeVisible();
    await expect(c.locator('.speak-done.wrong .speak-diff')).toBeVisible();
    await checkScreen(page, page.locator('.lesson-exercise, .feedback-bar'), 'done-wrong');
    await snap(page, info, '06-done-wrong');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: false, helped: false });
    expect(row!.detail).toMatchObject({ tries: 3 });
    expect(errors).toEqual([]);
  });

  test('the explain playback stops when the mic opens, and never plays into the open mic', async ({ page }, info) => {
    await setup(page, info, {
      exercises: [repeat('r1', '물 주세요.', 'Water, please.')],
      fakes: { ttsMs: 1500 },
    });
    const c = controls(page);
    await scriptRecognition(page, { final: ['물 줘요'] }, { final: ['불 줘요'] }, { hang: true });
    await tapMic(page);
    await tryAgain(page);
    await expect(c.locator('.speak-explain')).toBeVisible();
    // The normal-speed playback is running; tap the last try straight away.
    await expect.poll(async () => (await fakeState(page)).spoken.at(-1)?.rate).toBe(0.9);
    await c.getByRole('button', { name: 'Try again (last try)' }).click();
    await expect(c.getByText('Listening… say it now')).toBeVisible();
    await page.waitForTimeout(2000); // longer than one utterance: the slow one must not follow
    const st = await fakeState(page);
    expect(st.mic.at(-1)).toMatchObject({ kind: 'recognition', ttsCancelledBefore: true });
    expect(st.spoken.filter((s) => s.rate === 0.6 && s.text === '물 주세요.')).toEqual([]);
    expect(st.ttsWhileMicOpen).toEqual([]);
  });

  test('"Skip, I said it" on the explain screen counts as helped and stops the explain playback', async ({
    page,
  }, info) => {
    const { writes } = await setup(page, info, {
      exercises: [repeat('r1', '물 주세요.', 'Water, please.')],
      fakes: { ttsMs: 1500 },
    });
    const c = controls(page);
    await scriptRecognition(page, { final: ['물 줘요'] }, { final: ['불 줘요'] });
    await tapMic(page);
    await tryAgain(page);
    await expect(c.locator('.speak-explain')).toBeVisible();
    await expect.poll(async () => (await fakeState(page)).spoken.at(-1)?.rate).toBe(0.9);
    const before = (await fakeState(page)).spoken.length;
    await c.getByRole('button', { name: SKIP }).click();
    await expectTitle(page, 'Marked as said');
    await snap(page, info, '07-done-skip-i-said-it');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, helped: true, partial: false, answer_given: '' });
    expect(row!.detail).toMatchObject({ engine: 'self', self_graded: true, tries: 2 });
    // The slow replay of the explanation shouldn't start after the learner moved on.
    await page.waitForTimeout(2000);
    const after = (await fakeState(page)).spoken.slice(before);
    expect(
      after.filter((s) => s.text === '물 주세요.' && s.rate === 0.6),
      'slow explain replay after Skip',
    ).toEqual([]);
  });

  test('error screens: no-key hint, then Skip (screens)', async ({ page }, info) => {
    const { errors } = await setup(page, info, { exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    const c = controls(page);
    await scriptRecognition(page, { error: 'no-speech' }, { error: 'no-speech' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText("I didn't hear anything.");
    await checkScreen(page, exercise(page), 'error-1');
    await snap(page, info, '08-error-first');
    await tryAgain(page);
    await expect(c.getByText(/add a free Gemini key/)).toBeVisible();
    await checkScreen(page, exercise(page), 'error-no-key');
    await snap(page, info, '09-error-no-key-hint');
    expect(errors).toEqual([]);
  });

  test('more error codes: aborted by the browser, audio-capture, language-not-supported without a key', async ({
    page,
  }, info) => {
    await setup(page, info, { exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    const c = controls(page);
    await scriptRecognition(page, { error: 'aborted' }, { error: 'audio-capture' }, { error: 'language-not-supported' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText('Listening stopped.');
    await tryAgain(page);
    await expect(c.getByRole('alert')).toContainText("Couldn't use the microphone.");
    await tryAgain(page);
    await expect(c.getByRole('alert')).toContainText("This browser can't recognise Korean.");
    // The browser can't help any more and there is no key: no Try again, the key hint and Skip.
    await expect(c.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(c.getByText(/add a free Gemini key/)).toBeVisible();
    await expect(c.getByRole('button', { name: SKIP })).toBeVisible();
    await snap(page, info, '10-error-no-korean-no-key');
  });

  test('language-not-supported with a key: Gemini offered at once and it works (screens)', async ({ page }, info) => {
    const { gemini, writes } = await setup(page, info, {
      key: true,
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.')],
    });
    const c = controls(page);
    await scriptRecognition(page, { error: 'language-not-supported' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText("This browser can't recognise Korean.");
    await expect(c.getByRole('button', { name: 'Check with Gemini instead' })).toBeVisible();
    await checkScreen(page, exercise(page), 'error-gemini-offer');
    await snap(page, info, '11-error-gemini-offer');
    gemini.replies.push({ transcript: '학교에 가요', delayMs: 5000 });
    await c.getByRole('button', { name: 'Check with Gemini instead' }).click();
    await expect(c.getByText('Recording… say it now')).toBeVisible();
    await checkScreen(page, exercise(page), 'gemini-recording');
    await snap(page, info, '12-gemini-recording');
    await page.waitForTimeout(700);
    await c.getByRole('button', { name: 'Done' }).click();
    await expect(c.getByText('Checking…')).toBeVisible();
    await expect(c.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await checkScreen(page, exercise(page), 'gemini-checking');
    await snap(page, info, '13-gemini-checking');
    // The fake reply is held for 5 s so the "Checking…" screen can be shot; wait past that.
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!', { timeout: 15_000 });
    const [row] = await attempts(writes, 1);
    expect(row!.detail).toMatchObject({ engine: 'gemini', errors: ['language-not-supported'] });
    await expectMicNeverOverlappedTts(page);
  });

  test('Gemini: Cancel while checking drops the reply; blocked and empty replies are explained; 503 is retried once', async ({
    page,
  }, info) => {
    const { gemini, writes } = await setup(page, info, {
      key: true,
      fakes: { noRecognition: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.')],
    });
    const c = controls(page);

    // Cancel while checking: back to the mic, no try, no attempt, the late reply is ignored.
    gemini.replies.push({ transcript: '학교에 가요', delayMs: 1500 });
    await tapMic(page);
    await recordAndDone(page);
    await expect(c.getByText('Checking…')).toBeVisible();
    await c.getByRole('button', { name: 'Cancel' }).click();
    await expect(micButton(page)).toBeVisible();
    await page.waitForTimeout(2000);
    await expect(feedback(page)).toHaveCount(0);
    expect(writes.rows('attempts')).toEqual([]);

    // Blocked by Gemini's safety filter.
    gemini.replies.push({ raw: { promptFeedback: { blockReason: 'OTHER' }, candidates: [] } });
    await tapMic(page);
    await recordAndDone(page);
    await expect(c.getByRole('alert')).toContainText("Gemini couldn't check that.");

    // An empty transcript is "didn't hear anything", not a graded try.
    gemini.replies.push({ transcript: '' });
    await tryAgain(page);
    await recordAndDone(page);
    await expect(c.getByRole('alert')).toContainText("I didn't hear anything.");

    // 503 then a good reply: one automatic retry.
    const callsBefore = gemini.calls.length;
    gemini.replies.push({ status: 503, body: { error: { code: 503, status: 'UNAVAILABLE' } } }, { transcript: '학교에 가요' });
    await tryAgain(page);
    await recordAndDone(page);
    await expectTitle(page, 'Correct!');
    expect(gemini.calls.length - callsBefore).toBe(2);
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, partial: false });
    expect(row!.detail).toMatchObject({ engine: 'gemini', tries: 1 });
    expect((await fakeState(page)).live).toBe(0);
  });

  test('the WebKit quirk: only an interim result before end is still graded', async ({ page }, info) => {
    const { writes } = await setup(page, info, { exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    await scriptRecognition(page, { interimOnly: '학교에 가요' });
    await tapMic(page);
    await expectTitle(page, 'Correct!');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, answer_given: '학교에 가요' });
  });

  test('"Already know" while listening aborts the mic, records no attempt and moves on', async ({ page }, info) => {
    const { writes } = await setup(page, info, {
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    await scriptRecognition(page, { hang: true });
    await tapMic(page);
    await expect(controls(page).getByText('Listening… say it now')).toBeVisible();
    await page.getByRole('button', { name: 'Already know' }).click();
    await expect.poll(async () => (await fakeState(page)).recAborts).toBe(1);
    expect((await fakeState(page)).recActive).toBe(false);
    await expect(exercise(page).getByText('물 주세요.').first()).toBeVisible();
    await fireLateResult(page, '학교에 가요');
    await page.waitForTimeout(300);
    expect(writes.rows('attempts')).toEqual([]);
    // The next exercise starts at the mic button, not listening.
    await expect(micButton(page)).toBeVisible();
    expect((await fakeState(page)).mic).toHaveLength(1);
  });

  test('"Can\'t speak now" on the feedback screen records nothing and leaves the mic closed', async ({
    page,
  }, info) => {
    const { writes } = await setup(page, info, {
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    await scriptRecognition(page, { final: ['학교에 안 가요'] });
    await tapMic(page);
    await expect(controls(page).getByText('Almost! Listen and try again.')).toBeVisible();
    await page.getByRole('button', { name: 'Can’t speak now' }).click();
    await page.waitForTimeout(500);
    expect(writes.rows('attempts')).toEqual([]);
    const st = await fakeState(page);
    expect(st.mic).toHaveLength(1);
    expect(st.recActive).toBe(false);
    expect(st.live).toBe(0);
  });

  test('Help, then a right answer, counts as helped; Help does not open the mic', async ({ page }, info) => {
    const { writes } = await setup(page, info, { exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    await page.getByRole('button', { name: 'Help' }).click();
    await expect(page.getByRole('region', { name: 'Help' })).toBeVisible();
    expect((await fakeState(page)).mic).toEqual([]);
    await scriptRecognition(page, { final: ['학교에 가요'] });
    await tapMic(page);
    await expect(feedback(page)).toBeVisible();
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, helped: true });
  });

  test('speak_respond: the example answer plays nothing into the open mic', async ({ page }, info) => {
    await setup(page, info, { exercises: [respond('p1', '어디에 가요?', ['학교에 가요.'])] });
    await scriptRecognition(page, { hang: true });
    await tapMic(page);
    await expect(controls(page).getByText('Listening… say it now')).toBeVisible();
    await expect(exercise(page).getByRole('button', { name: 'Play the question again' })).toBeDisabled();
    const toggle = exercise(page).getByRole('button', { name: 'Show an example answer' });
    if ((await toggle.count()) > 0 && (await toggle.isEnabled())) await toggle.click();
    await page.waitForTimeout(300);
    await expectMicNeverOverlappedTts(page);
    await snap(page, info, '14-respond-listening');
  });

  test('offline: a spoken answer is queued and sent when back online', async ({ page, context }, info) => {
    const { writes } = await setup(page, info, { exercises: [repeat('r1', '학교에 가요.', 'I go to school.')] });
    await context.setOffline(true);
    await scriptRecognition(page, { final: ['학교에 가요'] });
    await tapMic(page);
    await expectTitle(page, 'Correct!');
    await page.waitForTimeout(800);
    expect(writes.rows('attempts')).toEqual([]);
    await context.setOffline(false);
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ exercise_id: 'r1', correct: true, answer_given: '학교에 가요' });
  });

  test('manual mode screen', async ({ page }, info) => {
    const { errors } = await setup(page, info, {
      fakes: { noRecognition: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.')],
    });
    await expect(controls(page)).toContainText('Speech checking isn’t available in this browser.');
    await checkScreen(page, exercise(page), 'manual');
    await snap(page, info, '15-manual');
    expect(errors).toEqual([]);
  });

  test('dialogue practice: one mic at a time, compact errors, no Skip, nothing recorded (screens)', async ({
    page,
  }, info) => {
    const { writes, errors } = await setup(page, info, { exercises: [DIALOGUE] });
    const e = exercise(page);
    await e.getByRole('radio', { name: '안녕하세요. 반가워요.', exact: true }).click();
    await e.getByRole('button', { name: 'Check' }).click();
    const first = e.locator('.speak-controls.practice').first();
    await expect(first.getByRole('button', { name: 'Say it' })).toBeVisible();
    await checkScreen(page, e, 'practice-idle');
    await snap(page, info, '16-dialogue-practice-idle');

    await scriptRecognition(page, { error: 'no-speech' });
    await first.getByRole('button', { name: 'Say it' }).click();
    await expect(first.getByRole('alert')).toContainText("I didn't hear anything.");
    await expect(first.getByRole('button', { name: SKIP })).toHaveCount(0);
    await expect(first.getByRole('button', { name: 'Try again' })).toBeVisible();
    await checkScreen(page, e, 'practice-error');
    await snap(page, info, '17-dialogue-practice-error');

    // Answer the second turn too: both practice mics are on screen.
    await e.getByRole('radio', { name: '제 이름은 지수예요.', exact: true }).click();
    await e.getByRole('button', { name: 'Check' }).click();
    await expectTitle(page, 'Correct!');
    const mics = e.locator('.speak-controls.practice');
    await expect(mics).toHaveCount(2);
    await scriptRecognition(page, { hang: true }, { final: ['제 이름은 지수예요'] });
    await first.getByRole('button', { name: 'Try again' }).click();
    await expect(first.getByText('Listening… say it now')).toBeVisible();
    await snap(page, info, '18-dialogue-practice-listening');
    await mics.nth(1).getByRole('button', { name: 'Say it' }).click();
    // Starting the second aborts the first (one session at a time).
    await expect.poll(async () => (await fakeState(page)).recAborts).toBe(1);
    await expect(first.getByText('Listening… say it now')).toHaveCount(0);
    await expect(mics.nth(1).locator('.speak-practice-result.correct')).toContainText('«제 이름은 지수예요»');
    await snap(page, info, '19-dialogue-practice-correct');
    const rows = await attempts(writes, 1);
    expect(rows[0]!.exercise_id).toBe('d1');
    await page.waitForTimeout(300);
    expect(writes.rows('attempts')).toHaveLength(1);
    await expectMicNeverOverlappedTts(page);
    expect(errors).toEqual([]);
  });
});

// ── The iPhone Home Screen app (standalone) ──────────────────────────────────
// Newer WebKit has webkitSpeechRecognition there (WebKit 321436/326069/331739,
// caniuse #7609), so it is feature-detected and used, with quick fallbacks.

test.describe('the Home Screen app (standalone)', () => {
  test.skip(({ browserName }) => browserName !== 'webkit', 'The Home Screen app is an iPhone thing');

  test('a recogniser there is used: from a tap, after TTS is cancelled, never under play-and-record, fresh each tap', async ({
    page,
  }, info) => {
    const { writes, errors } = await setup(page, info, {
      key: true,
      fakes: { standalone: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    await expect(micButton(page)).toHaveAccessibleName('Tap and say it');
    expect((await fakeState(page)).mic).toEqual([]);
    await scriptRecognition(page, { final: ['학교에 가요'] });
    await tapMic(page);
    await expectTitle(page, 'Correct!');
    await feedback(page).getByRole('button', { name: 'Continue' }).click();
    await scriptRecognition(page, { final: ['물 주세요'] });
    await tapMic(page);
    await expectTitle(page, 'Correct!');

    const st = await fakeState(page);
    expect(st.mic.map((m) => m.kind)).toEqual(['recognition', 'recognition']);
    for (const m of st.mic) {
      expect(m).toMatchObject({ afterGesture: true, ttsCancelledBefore: true, lang: 'ko-KR', audioSession: 'auto' });
    }
    expect(st.log).not.toContain('audio:play-and-record');
    // The first recogniser is aborted (it had ended) before the second is created.
    expect(st.recStaleAborts).toBeGreaterThanOrEqual(1);
    const second = st.log.lastIndexOf('rec.start');
    expect(st.log.slice(0, second)).toContain('rec.abort-ended');
    const rows = await attempts(writes, 2);
    expect(rows.map((r) => r.detail)).toMatchObject([{ engine: 'browser' }, { engine: 'browser' }]);
    await expectMicNeverOverlappedTts(page);
    expect(errors).toEqual([]);
  });

  test('service-not-allowed with a key: Gemini offered at once and it works; the audio session only for recording', async ({
    page,
  }, info) => {
    const { writes, gemini, errors } = await setup(page, info, {
      key: true,
      fakes: { standalone: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.')],
    });
    const c = controls(page);
    await scriptRecognition(page, { error: 'service-not-allowed' });
    await tapMic(page);
    const alert = c.getByRole('alert');
    await expect(alert).toContainText("Safari's speech recognition didn't work in the Home Screen app.");
    await expect(alert).toContainText('Use Gemini to check your speaking instead.');
    await expect(alert).not.toContainText('open the app in Safari');
    await expect(c.getByRole('button', { name: SKIP })).toBeVisible();
    gemini.replies.push({ transcript: '학교에 가요' });
    await alert.getByRole('button', { name: 'Check with Gemini instead' }).click();
    await recordAndDone(page);
    await expectTitle(page, 'Correct!');
    const st = await fakeState(page);
    const gum = st.mic.filter((m) => m.kind === 'getUserMedia');
    expect(gum).toHaveLength(1);
    expect(gum[0]).toMatchObject({ afterGesture: true, ttsCancelledBefore: true, audioSession: 'play-and-record' });
    expect(st.audioSession).toBe('auto');
    expect(st.mic.find((m) => m.kind === 'recognition')).toMatchObject({ audioSession: 'auto' });
    const [row] = await attempts(writes, 1);
    expect(row!.detail).toMatchObject({ engine: 'gemini', errors: ['service-not-allowed'] });
    await expectMicNeverOverlappedTts(page);
    expect(errors).toEqual([]);
  });

  test('service-not-allowed without a key: the add-a-key hint links to Settings; Skip stays', async ({ page }, info) => {
    const { writes, errors } = await setup(page, info, {
      fakes: { standalone: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.')],
    });
    const c = controls(page);
    await scriptRecognition(page, { error: 'service-not-allowed' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText("Safari's speech recognition didn't work in the Home Screen app.");
    await expect(c.getByText('To check your speaking another way, add a free Gemini key in Settings → Speech recognition.')).toBeVisible();
    const link = c.getByRole('link', { name: 'Open Settings' });
    await expect(link).toHaveAttribute('href', '#/settings');
    await expect(c.getByRole('button', { name: 'Check with Gemini instead' })).toHaveCount(0);
    await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible();
    await checkScreen(page, exercise(page), 'home-screen-error');
    await expectLinkTapArea(link);
    await c.getByRole('button', { name: SKIP }).click();
    await expectTitle(page, 'Marked as said');
    const [row] = await attempts(writes, 1);
    expect(row).toMatchObject({ correct: true, helped: true });
    expect(errors).toEqual([]);
  });

  test('heard nothing at all: Gemini offered after the first; two in a row → Gemini for the next exercise', async ({
    page,
  }, info) => {
    const { gemini, errors } = await setup(page, info, {
      key: true,
      fakes: { standalone: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    const c = controls(page);
    await scriptRecognition(page, { error: 'no-speech' }, { error: 'no-speech' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText("I didn't hear anything.");
    await expect(c.getByRole('button', { name: 'Check with Gemini instead' })).toBeVisible();
    await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(c.getByRole('button', { name: SKIP })).toBeVisible();
    await tryAgain(page);
    // The second silent one in a row: the recogniser, not the voice.
    await expect(c.getByRole('alert')).toContainText("Safari's speech recognition didn't respond in the Home Screen app.");
    await expect(c.getByRole('alert')).toContainText('Use Gemini to check your speaking instead.');
    await expect(c.getByRole('alert')).not.toContainText('louder');
    await c.getByRole('button', { name: SKIP }).click();
    await expectTitle(page, 'Marked as said');
    await feedback(page).getByRole('button', { name: 'Continue' }).click();
    // The next exercise records for Gemini straight away.
    await expect(micButton(page)).toHaveAccessibleName('Tap to record');
    gemini.replies.push({ transcript: '물 주세요' });
    await tapMic(page);
    await recordAndDone(page);
    await expectTitle(page, 'Correct!');
    const st = await fakeState(page);
    expect(st.mic.map((m) => m.kind)).toEqual(['recognition', 'recognition', 'getUserMedia']);
    for (const m of st.mic) expect(m).toMatchObject({ afterGesture: true, ttsCancelledBefore: true });
    await expectMicNeverOverlappedTts(page);
    expect(errors).toEqual([]);
  });

  test('heard nothing without a key: the hint after 2 in a row, then at once on the next exercise; names Safari', async ({
    page,
  }, info) => {
    const { errors } = await setup(page, info, {
      fakes: { standalone: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), repeat('r2', '물 주세요.', 'Water, please.')],
    });
    const c = controls(page);
    await scriptRecognition(page, { error: 'no-speech' }, { error: 'no-speech' }, { error: 'no-speech' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText("I didn't hear anything.");
    await expect(c.getByText(/add a free Gemini key/)).toHaveCount(0);
    await tryAgain(page);
    const stuck = "Safari's speech recognition didn't respond in the Home Screen app.";
    await expect(c.getByRole('alert')).toContainText(stuck);
    await expect(c.getByRole('alert')).toContainText('Try again, open the app in Safari, or skip this one.');
    await expect(c.getByText(/add a free Gemini key/)).toBeVisible();
    await c.getByRole('button', { name: SKIP }).click();
    await feedback(page).getByRole('button', { name: 'Continue' }).click();
    // A new exercise: the page's recogniser is still not responding, so the first silent try says so.
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText(stuck);
    await expect(c.getByRole('alert')).not.toContainText('louder');
    await expect(c.getByText(/add a free Gemini key/)).toBeVisible();
    await expect(c.getByRole('link', { name: 'Open Settings' })).toBeVisible();
    await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(c.getByRole('button', { name: SKIP })).toBeVisible();
    await checkScreen(page, exercise(page), 'home-screen-stuck');
    expect(errors).toEqual([]);
  });

  test('a blocked mic without a key: says how to allow it, no add-a-key hint or Settings link', async ({ page }, info) => {
    const { errors } = await setup(page, info, {
      fakes: { standalone: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.')],
    });
    const c = controls(page);
    await scriptRecognition(page, { error: 'not-allowed' });
    await tapMic(page);
    await expect(c.getByRole('alert')).toContainText('The microphone is blocked for this site.');
    await expect(c.getByText(/Gemini key/)).toHaveCount(0);
    await expect(c.getByRole('link', { name: 'Open Settings' })).toHaveCount(0);
    await expect(c.getByRole('button', { name: SKIP })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('no recogniser and no key: leads with the key, links to Settings, then Safari; self-grading works', async ({
    page,
  }, info) => {
    const { writes, errors } = await setup(page, info, {
      fakes: { standalone: true, noRecognition: true },
      exercises: [repeat('r1', '학교에 가요.', 'I go to school.'), DIALOGUE],
    });
    const c = controls(page);
    await expect(c).toContainText(
      'Speech checking isn’t available in the Home Screen app on this iPhone. Add a free Gemini key in Settings → Speech recognition, or open the app in Safari.',
    );
    const link = c.getByRole('link', { name: 'Open Settings' });
    await expect(link).toHaveAttribute('href', '#/settings');
    await checkScreen(page, exercise(page), 'home-screen-manual');
    await expectLinkTapArea(link);
    await snap(page, info, '28-home-screen-manual');
    await c.getByRole('button', { name: 'I said it' }).click();
    await expectTitle(page, 'Marked as said');
    await attempts(writes, 1);

    // The dialogue's practice mic: one short line instead of nothing.
    await feedback(page).getByRole('button', { name: 'Continue' }).click();
    const e = exercise(page);
    await e.getByRole('radio', { name: '안녕하세요. 반가워요.', exact: true }).click();
    await e.getByRole('button', { name: 'Check' }).click();
    await expect(e.locator('.speak-controls.practice .speak-practice-note').first()).toHaveText(
      'It can’t be checked in the Home Screen app. Add a Gemini key in Settings to check it.',
    );
    expect((await fakeState(page)).mic).toEqual([]);

    // The link asks first, like the lesson's close button; "Cancel" stays on the same exercise.
    await page.goto('./#/');
    await page.goto('./#/lesson');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    const asked: string[] = [];
    page.once('dialog', (d) => {
      asked.push(d.message());
      void d.dismiss();
    });
    await controls(page).getByRole('link', { name: 'Open Settings' }).click();
    await expect.poll(() => asked).toEqual(['Leave this lesson? Your answers so far are saved.']);
    await expect(page).toHaveURL(/#\/lesson$/);
    await expect(controls(page).getByRole('button', { name: 'I said it' })).toBeVisible();
    // "OK" opens Settings.
    page.once('dialog', (d) => {
      asked.push(d.message());
      void d.accept();
    });
    await controls(page).getByRole('link', { name: 'Open Settings' }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    expect(asked).toHaveLength(2);
    await expect(page.locator('section[aria-labelledby="settings-speech"]')).toContainText(
      'Add a Gemini key below to check speaking, or open the app in Safari.',
    );
    expect(errors).toEqual([]);
  });
});

/** The "Open Settings" link: a 44 px target of its own, not covered by anything. */
async function expectLinkTapArea(link: Locator) {
  const bb = (await link.boundingBox())!;
  expect.soft(bb.height, 'Open Settings height').toBeGreaterThanOrEqual(44);
  expect.soft(bb.width, 'Open Settings width').toBeGreaterThanOrEqual(44);
  await expectReachable(link, 'Open Settings');
}

test.describe('PC keyboard', () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, 'The PC has a physical keyboard; the iPhone does not');
  });

  async function tabTo(page: Page, name: RegExp, max = 40) {
    for (let i = 0; i < max; i++) {
      await page.keyboard.press('Tab');
      const label = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el ? (el.getAttribute('aria-label') ?? el.innerText ?? '').trim() : '';
      });
      if (name.test(label)) return i + 1;
    }
    throw new Error(`Tab never reached ${name}`);
  }

  test('the whole speaking flow works with Tab, Enter and Space', async ({ page }, info) => {
    const { writes } = await setup(page, info, { exercises: [repeat('r1', '물 주세요.', 'Water, please.')] });
    await scriptRecognition(page, { final: ['물 줘요'] }, { final: ['불 줘요'] });
    await tabTo(page, /^Tap and say it$/);
    await page.keyboard.press('Enter');
    await expect(controls(page).getByText(/Listen and try again\.$/)).toBeVisible();
    expect((await fakeState(page)).mic[0]).toMatchObject({ afterGesture: true, ttsCancelledBefore: true });
    await tabTo(page, /Try again \(2 left\)$/);
    await page.keyboard.press('Space');
    await expect(controls(page).locator('.speak-explain')).toBeVisible();
    await tabTo(page, /^Play the right sentence slowly$/);
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await fakeState(page)).spoken.at(-1)?.rate).toBe(0.6);
    await tabTo(page, /^Skip, I said it$/);
    await page.keyboard.press('Enter');
    await expectTitle(page, 'Marked as said');
    await attempts(writes, 1);
  });

  test('after the mic result, keyboard focus stays in the speaking controls', async ({ page }, info) => {
    await setup(page, info, { exercises: [repeat('r1', '물 주세요.', 'Water, please.')] });
    await scriptRecognition(page, { final: ['물 줘요'] });
    await tabTo(page, /^Tap and say it$/);
    await page.keyboard.press('Enter');
    await expect(controls(page).getByText(/Listen and try again\.$/)).toBeVisible();
    // One Tab should land on a control of the feedback screen, not jump back to the top of the page.
    await page.keyboard.press('Tab');
    const where = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const inside = !!el?.closest('.lesson-exercise');
      return { inside, what: `${el?.tagName} ${(el?.getAttribute('aria-label') ?? el?.innerText ?? '').trim().slice(0, 40)}` };
    });
    expect(where.inside, `focus went to: ${where.what}`).toBe(true);
  });
});

// ── Settings → Speech recognition ────────────────────────────────────────────

async function openSettings(
  page: Page,
  info: TestInfo,
  o: { key?: boolean; speechModel?: string; fakes?: Partial<SpeechFakeOptions> } = {},
) {
  await signedIn(page);
  const writes = await recordSupabaseWrites(page);
  await serveLessonAndSettings(page, lessonOf([repeat('r1', '학교에 가요.', 'I go to school.')]), {
    geminiKey: o.key ? TEST_GEMINI_KEY : null,
    speechModel: o.speechModel,
  });
  await installSpeechFakes(page, { recorderTypes: recorderTypesFor(info.project.name), ...o.fakes });
  const gemini = await mockGemini(page);
  const errors = collectErrors(page);
  await page.goto('./#/settings');
  const section = page.locator('section[aria-labelledby="settings-speech"]');
  await expect(section.getByRole('heading', { name: 'Speech recognition' })).toBeVisible();
  return { writes, gemini, errors, section };
}

function settingsWrites(writes: SupabaseWrites) {
  return [...writes.rows('settings'), ...(writes.patches['settings'] ?? [])];
}

test.describe('Settings: speech recognition', () => {
  test('status, recognition test from a tap, data note, layout (screens)', async ({ page }, info) => {
    const { section, errors } = await openSettings(page, info);
    const webkit = info.project.name.includes('webkit');
    await expect(section).toContainText(
      webkit ? 'Speech checking: Safari’s Korean recognition' : 'Speech checking: this browser’s Korean recognition',
    );
    await expect(section).toContainText('Gemini fallback: no key');
    await expect(section.locator('.settings-data-note')).toContainText('EEA');
    await expect(section.locator('.settings-data-note')).toContainText('Don’t say anything private.');
    await expect(section.getByLabel('Gemini model')).toHaveValue('gemini-3.5-flash-lite');
    await expect(section.getByLabel('Gemini API key')).toHaveAttribute('type', 'password');
    await expect(section.getByRole('button', { name: 'Test key' })).toBeDisabled();
    expect((await fakeState(page)).mic).toEqual([]);
    await checkScreen(page, section, 'settings');
    await section.scrollIntoViewIfNeeded();
    await snap(page, info, '20-settings-speech');

    await scriptRecognition(page, { interim: '안녕', final: ['안녕하세요'], delayMs: 1200 });
    await section.getByRole('button', { name: 'Test speech recognition' }).click();
    await expect(section.getByText('Listening… say something in Korean.')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Done' })).toBeVisible();
    await snap(page, info, '21-settings-mic-listening');
    await expect(section.getByText('Heard:')).toBeVisible();
    await expect(section.locator('.settings-status [lang="ko"]')).toHaveText('«안녕하세요»');
    const st = await fakeState(page);
    expect(st.mic).toHaveLength(1);
    expect(st.mic[0]).toMatchObject({ kind: 'recognition', afterGesture: true, ttsCancelledBefore: true, lang: 'ko-KR' });
    await snap(page, info, '22-settings-mic-heard');

    await scriptRecognition(page, { error: 'service-not-allowed' });
    await section.getByRole('button', { name: 'Test speech recognition' }).click();
    await expect(section.locator('.settings-problem')).toContainText(
      webkit ? "Safari's speech recognition is off." : "This browser's speech recognition is off.",
    );
    await snap(page, info, '23-settings-mic-error');
    expect(errors).toEqual([]);
  });

  test('leaving Settings while the recognition test listens stops the mic', async ({ page }, info) => {
    const { section } = await openSettings(page, info);
    await scriptRecognition(page, { hang: true });
    await section.getByRole('button', { name: 'Test speech recognition' }).click();
    await expect(section.getByRole('button', { name: 'Done' })).toBeVisible();
    await page.goto('./#/');
    await expect.poll(async () => (await fakeState(page)).recActive).toBe(false);
  });

  test('key: Show/Hide, Test key (works, refused, quota), Save with Enter, Remove; the key never in the URL', async ({
    page,
  }, info) => {
    const { section, writes, gemini, errors } = await openSettings(page, info);
    const input = section.getByLabel('Gemini API key');
    await input.fill('typed-test-key');
    await section.getByRole('button', { name: 'Show key' }).click();
    await expect(input).toHaveAttribute('type', 'text');
    await section.getByRole('button', { name: 'Hide key' }).click();
    await expect(input).toHaveAttribute('type', 'password');

    // Test the typed (unsaved) key.
    gemini.replies.push({ transcript: '' });
    await section.getByRole('button', { name: 'Test key' }).click();
    await expect(section.getByText('Key works with gemini-3.5-flash-lite.')).toBeVisible();
    expect(gemini.calls).toHaveLength(1);
    expect(gemini.calls[0]!.headers['x-goog-api-key']).toBe('typed-test-key');
    expect(gemini.calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    await snap(page, info, '24-settings-key-works');

    gemini.replies.push({
      status: 400,
      body: {
        error: {
          code: 400,
          status: 'INVALID_ARGUMENT',
          message: 'API key not valid. Please pass a valid API key.',
          details: [{ reason: 'API_KEY_INVALID' }],
        },
      },
    });
    await section.getByRole('button', { name: 'Test key' }).click();
    await expect(section.locator('.settings-problem')).toContainText("Gemini didn't accept your key.");
    await expect(section.locator('.settings-problem')).toContainText('Check that you copied the whole key');
    await snap(page, info, '25-settings-key-refused');

    gemini.replies.push({ status: 429, body: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } } });
    await section.getByRole('button', { name: 'Test key' }).click();
    await expect(section.locator('.settings-problem')).toContainText('The free Gemini limit is used up for now.');

    // Save with Enter in the field.
    await input.press('Enter');
    await expect(section.getByText('Saved', { exact: true })).toBeVisible();
    await expect(section).toContainText('Gemini fallback: key saved');
    await expect
      .poll(() => settingsWrites(writes).map((r) => r.gemini_api_key).at(-1), { timeout: 10_000 })
      .toBe('typed-test-key');
    for (const call of gemini.calls) expect(call.url).not.toContain('key=');
    expect(await section.innerText()).not.toContain('typed-test-key');

    await section.getByRole('button', { name: 'Remove key' }).click();
    await expect(section).toContainText('Gemini fallback: no key');
    await expect(input).toHaveValue('');
    expect(errors).toEqual([]);
  });

  test('model: a saved gemini-2.5-flash moves to the default; a retiring model warns; "Use the default" fixes it', async ({
    page,
  }, info) => {
    const { section, writes } = await openSettings(page, info, { key: true, speechModel: 'gemini-2.5-flash' });
    const model = section.getByLabel('Gemini model');
    await expect(model).toHaveValue('gemini-3.5-flash-lite');
    await expect
      .poll(() => settingsWrites(writes).map((r) => r.speech_model).at(-1), { timeout: 10_000 })
      .toBe('gemini-3.5-flash-lite');
    await expect(section.getByText('Default: gemini-3.5-flash-lite')).toBeVisible();

    await model.fill('gemini-2.5-pro');
    const warning = section.getByRole('alert');
    await expect(warning).toContainText('This model is being retired (1 Dec 2026). Use the default.');
    await checkScreen(page, section, 'settings-retiring');
    await snap(page, info, '26-settings-retiring-model');
    await section.getByRole('button', { name: 'Use the default' }).click();
    await expect(model).toHaveValue('gemini-3.5-flash-lite');
    await expect(warning).toHaveCount(0);

    // A typed legacy name is normalised when saved.
    await model.fill('gemini-2.5-flash');
    await model.press('Enter');
    await expect(model).toHaveValue('gemini-3.5-flash-lite');

    // A custom model is kept and saved.
    await model.fill('gemini-3.5-transcribe');
    await model.press('Enter');
    await expect
      .poll(() => settingsWrites(writes).map((r) => r.speech_model).at(-1), { timeout: 10_000 })
      .toBe('gemini-3.5-transcribe');
  });

  test('no recognition here: says so and offers no test button', async ({ page }, info) => {
    const { section } = await openSettings(page, info, { fakes: { noRecognition: true } });
    await expect(section).toContainText('Speech checking: not available in this browser');
    await expect(section.getByRole('button', { name: 'Test speech recognition' })).toHaveCount(0);
  });

  test('Home Screen app without a recogniser: leads with a Gemini key, then Safari; no test button', async ({
    page,
  }, info) => {
    test.skip(!info.project.name.includes('webkit'), 'The Home Screen app is an iPhone thing');
    const { section } = await openSettings(page, info, { fakes: { standalone: true, noRecognition: true } });
    await expect(section).toContainText('Speech checking: not available in the Home Screen app');
    await expect(section).toContainText(
      'Safari’s speech recognition isn’t available in the Home Screen app here. Add a Gemini key below to check speaking, or open the app in Safari.',
    );
    await expect(section.getByRole('button', { name: 'Test speech recognition' })).toHaveCount(0);
    await snap(page, info, '27-settings-home-screen');
  });

  test('Home Screen app with a recogniser: the normal status, and the test works from a tap', async ({ page }, info) => {
    test.skip(!info.project.name.includes('webkit'), 'The Home Screen app is an iPhone thing');
    const { section, errors } = await openSettings(page, info, { fakes: { standalone: true } });
    await expect(section).toContainText('Speech checking: Safari’s Korean recognition');
    await expect(section).not.toContainText('Home Screen app');
    await scriptRecognition(page, { final: ['안녕하세요'] });
    await section.getByRole('button', { name: 'Test speech recognition' }).click();
    await expect(section.locator('.settings-status [lang="ko"]')).toHaveText('«안녕하세요»');
    const st = await fakeState(page);
    expect(st.mic).toHaveLength(1);
    expect(st.mic[0]).toMatchObject({ kind: 'recognition', afterGesture: true, ttsCancelledBefore: true, audioSession: 'auto' });
    expect(errors).toEqual([]);
  });

  test('keyboard (PC): Tab reaches the recognition test and Enter starts it', async ({ page, isMobile }, info) => {
    test.skip(isMobile, 'PC only');
    const { section } = await openSettings(page, info);
    await scriptRecognition(page, { final: ['안녕하세요'] });
    const btn = section.getByRole('button', { name: 'Test speech recognition' });
    let reached = false;
    const hidden: string[] = [];
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await btn.evaluate((el) => el === document.activeElement);
      // A focused control must not sit under the fixed tab bar (it would be invisible to a keyboard user).
      const under = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body || el.closest('.tabbar')) return null;
        const r = el.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return at && !el.contains(at) && at.closest('.tabbar') ? (el.getAttribute('aria-label') ?? el.innerText).trim() : null;
      });
      if (under) hidden.push(under);
    }
    expect(reached).toBe(true);
    expect.soft(hidden, 'focused controls hidden under the tab bar').toEqual([]);
    await page.keyboard.press('Enter');
    await expect(section.locator('.settings-status [lang="ko"]')).toHaveText('«안녕하세요»');
    expect((await fakeState(page)).mic[0]).toMatchObject({ afterGesture: true });
  });
});
