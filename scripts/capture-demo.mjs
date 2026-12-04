import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_URL = process.env.DEMO_APP_URL || 'http://127.0.0.1:3000';
const DEMO_DIR = path.resolve(process.cwd(), 'demo');
const TMP_DIR = path.join(DEMO_DIR, 'tmp');

const SCENES = [
  {
    name: 'scene1',
    tabText: null,
    narration:
      'StockGuard Base is an ERC-8056 multiplier-safe portfolio agent and compliance policy vault built for Base Stocks Maxxing. On the Live B20 Market tab, it reads real Coinbase Tokenized Stocks and Base Mainnet Chainlink NAV feeds, flagging live corporate-action multipliers such as Sandisk SNDKc at 8x and Nvidia NVDAc at 1.0005x.',
  },
  {
    name: 'scene2',
    tabText: 'Agentic Rebalancer',
    narration:
      'In the Agentic Rebalancer, natural-language mandates are converted into share-equivalent B20 token orders using ERC-8056 uiMultiplier math, validated across six policy gates, and signed with our registered Base Agent Builder Code bc_xqqwd4jb.',
  },
  {
    name: 'scene3',
    tabText: 'Guardrail Stress Lab',
    narration:
      'In the Guardrail Stress Lab, StockGuard deterministically blocks US-jurisdiction trading, naive 1-to-1 sizing traps on 8x SNDKc, stale weekend Chainlink NAV feeds, spoofed tickers, and daily spend-cap breaches before any transaction reaches Base.',
  },
  {
    name: 'scene4',
    tabText: 'Builder Code & ERC-8021',
    narration:
      'Finally, the ERC-8021 Verifier proves trailing attribution bytes for Builder Code bc_xqqwd4jb directly inside rebalance calldata. Safe, compliant, multiplier-aware agentic stock finance on Base.',
  },
];

function synthesizeVoice(text, outWav) {
  const escaped = text.replace(/'/g, "''");
  const psScript = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = $synth.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Name -like '*Zira*' }
if ($voices) { $synth.SelectVoice($voices[0].VoiceInfo.Name) }
$synth.Rate = 1
$synth.SetOutputToWaveFile('${outWav.replace(/'/g, "''")}')
$synth.Speak('${escaped}')
$synth.Dispose()
`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], { stdio: 'pipe' });
}

function getWavDuration(wavPath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', wavPath],
    { encoding: 'utf8' },
  ).trim();
  const parsed = Number(out);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15;
}

fs.mkdirSync(TMP_DIR, { recursive: true });
console.log(`Launching headless Edge against ${APP_URL}...`);
const browser = await chromium.launch({
  executablePath: EDGE_PATH,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});

const consoleErrors = [];
const failedRequests = [];

try {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400) failedRequests.push(`${res.status()} ${res.url()}`);
  });

  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const clips = [];
  for (const sc of SCENES) {
    if (sc.tabText) {
      await page.getByRole('button', { name: new RegExp(sc.tabText, 'i') }).click();
      await page.waitForTimeout(600);
    }
    if (sc.name === 'scene2') {
      await page.getByRole('button', { name: /Corporate-Action 8x Check/i }).click();
      await page.waitForTimeout(800);
    }
    if (sc.name === 'scene4') {
      await page.getByRole('button', { name: /Decode Trailing ERC-8021 Bytes/i }).click();
      await page.waitForTimeout(700);
    }

    const imgPath = path.join(TMP_DIR, `${sc.name}.png`);
    const wavPath = path.join(TMP_DIR, `${sc.name}.wav`);
    const mp4Path = path.join(TMP_DIR, `${sc.name}.mp4`);

    await page.screenshot({ path: imgPath, fullPage: false });
    synthesizeVoice(sc.narration, wavPath);
    const dur = getWavDuration(wavPath) + 0.4;

    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-loop', '1',
        '-i', imgPath,
        '-i', wavPath,
        '-c:v', 'libx264',
        '-tune', 'stillimage',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-t', dur.toFixed(2),
        '-shortest',
        mp4Path,
      ],
      { stdio: 'pipe' },
    );
    clips.push(mp4Path);
    console.log(`Built ${sc.name}.mp4 (${dur.toFixed(2)}s)`);
  }

  const concatList = path.join(TMP_DIR, 'concat.txt');
  fs.writeFileSync(concatList, clips.map((c) => `file '${c.replace(/\\/g, '/')}'`).join('\n'));

  const outMp4 = path.join(DEMO_DIR, 'stockguard-base-demo.mp4');
  execFileSync(
    'ffmpeg',
    ['-y', '-f', 'concat', '-safe', '0', '-i', concatList, '-c', 'copy', outMp4],
    { stdio: 'pipe' },
  );
  console.log('FINAL DEMO VIDEO:', outMp4);
  console.log('CONSOLE ERRORS:', consoleErrors.length, consoleErrors);
  console.log('FAILED REQUESTS:', failedRequests.length, failedRequests);
  if (consoleErrors.length > 0 || failedRequests.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
