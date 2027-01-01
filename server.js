import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import ffmpegPath from 'ffmpeg-static';

import generateMotionHandler from './api/generate-motion.js';
import generateVideoHandler from './api/generate-video.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Health check so frontend knows Node.js HyperFrames Render Engine is online
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    engine: 'node-hyperframes',
    puppeteer: true,
    ffmpeg: Boolean(ffmpegPath)
  });
});

// Reuse serverless API handlers seamlessly
app.all('/api/generate-motion', (req, res) => generateMotionHandler(req, res));
app.all('/api/generate-video', (req, res) => generateVideoHandler(req, res));

// Deterministic Frame-by-Frame HyperFrames Node.js Render Endpoint (MP4 / MOV / WebM)
app.post('/api/render-node', async (req, res) => {
  const {
    html,
    width = 1920,
    height = 1080,
    fps = 30,
    duration = 10,
    format = 'mp4',
    crf = 18
  } = req.body || {};

  if (!html) {
    return res.status(400).json({ error: 'Missing HyperFrames HTML composition.' });
  }

  const safeW = Math.min(3840, Math.max(320, parseInt(width, 10) || 1920));
  const safeH = Math.min(3840, Math.max(320, parseInt(height, 10) || 1080));
  const safeFps = Math.min(60, Math.max(15, parseInt(fps, 10) || 30));
  const safeDur = Math.min(60, Math.max(1, parseFloat(duration) || 10));
  const totalFrames = Math.ceil(safeFps * safeDur);
  const ext = ['mp4', 'mov', 'webm'].includes(format) ? format : 'mp4';

  const tmpOut = path.join(os.tmpdir(), `hyperframes-${Date.now()}.${ext}`);
  let browser = null;

  try {
    console.log(`[HyperFrames Node] Rendering ${safeW}x${safeH} @ ${safeFps}fps (${totalFrames} frames) -> .${ext}`);

    browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        `--window-size=${safeW},${safeH}`
      ]
    });

    const page = await browser.newPage();
    await page.setViewport({ width: safeW, height: safeH, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30000 });

    // Build FFmpeg arguments for MP4 / MOV / WebM
    const ffmpegArgs = [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'png',
      '-framerate', String(safeFps),
      '-i', '-'
    ];

    if (ext === 'webm') {
      ffmpegArgs.push(
        '-c:v', 'libvpx-vp9',
        '-crf', String(crf),
        '-b:v', '0',
        '-pix_fmt', 'yuv420p',
        tmpOut
      );
    } else if (ext === 'mov') {
      ffmpegArgs.push(
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', String(crf),
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-f', 'mov',
        tmpOut
      );
    } else {
      ffmpegArgs.push(
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', String(crf),
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        tmpOut
      );
    }

    const ffmpeg = spawn(ffmpegPath, ffmpegArgs);
    let ffmpegErr = '';
    ffmpeg.stderr.on('data', (chunk) => { ffmpegErr += chunk.toString(); });

    const ffmpegDone = new Promise((resolve, reject) => {
      ffmpeg.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg exited with code ${code}: ${ffmpegErr.slice(-300)}`));
      });
      ffmpeg.on('error', reject);
    });

    // Deterministic frame-by-frame capture
    for (let frame = 0; frame < totalFrames; frame++) {
      const t = frame / safeFps;
      await page.evaluate((timeSec, totalDur) => {
        if (typeof window.__hfSeek === 'function') {
          window.__hfSeek(timeSec, totalDur);
        }
      }, t, safeDur);

      const pngBuffer = await page.screenshot({ type: 'png' });
      const canWrite = ffmpeg.stdin.write(pngBuffer);
      if (!canWrite) {
        await new Promise((r) => ffmpeg.stdin.once('drain', r));
      }
    }

    ffmpeg.stdin.end();
    await ffmpegDone;
    await browser.close();
    browser = null;

    const mimeMap = {
      mp4: 'video/mp4',
      mov: 'video/quicktime',
      webm: 'video/webm'
    };

    res.setHeader('Content-Type', mimeMap[ext]);
    res.setHeader('Content-Disposition', `attachment; filename="hyperframes-${safeW}x${safeH}-${safeFps}fps.${ext}"`);

    const stream = fs.createReadStream(tmpOut);
    stream.pipe(res);
    stream.on('close', () => {
      fs.unlink(tmpOut, () => {});
    });
  } catch (err) {
    if (browser) await browser.close().catch(() => {});
    fs.unlink(tmpOut, () => {});
    console.error('[HyperFrames Render Error]', err);
    res.status(500).json({ error: err.message || 'Node.js HyperFrames render failed.' });
  }
});

app.listen(PORT, () => {
  console.log(`\n🚀 MotionHero Pro (HyperFrames + Node.js Engine) running at:`);
  console.log(`   http://localhost:${PORT}\n`);
});
