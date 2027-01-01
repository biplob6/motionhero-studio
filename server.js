import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import ffmpegPath from 'ffmpeg-static';

import stockDirectorHandler from './api/stock-director.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '30mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Health check for frontend to detect Node.js Master Renderer
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    engine: 'adobe-stock-node-renderer',
    puppeteer: true,
    ffmpeg: Boolean(ffmpegPath)
  });
});

// AI Stock Director & Metadata Endpoint
app.all('/api/stock-director', (req, res) => stockDirectorHandler(req, res));

// Deterministic Frame-by-Frame 4K Master Renderer for Adobe Stock
// Outputs silent (-an), zero-dropped-frame H.264 MP4 or Apple ProRes 422 HQ MOV
app.post('/api/render-stock', async (req, res) => {
  const {
    config,
    width = 3840,
    height = 2160,
    fps = 30,
    duration = 10,
    format = 'mp4', // 'mp4' | 'mov-prores' | 'mov-h264'
    crf = 14
  } = req.body || {};

  if (!config) {
    return res.status(400).json({ error: 'Missing scene config.' });
  }

  const safeW = Math.min(3840, Math.max(640, parseInt(width, 10) || 3840));
  const safeH = Math.min(3840, Math.max(360, parseInt(height, 10) || 2160));
  const safeFps = [24, 30, 60].includes(parseInt(fps, 10)) ? parseInt(fps, 10) : 30;
  const safeDur = Math.min(30, Math.max(3, parseFloat(duration) || 10));
  const totalFrames = Math.round(safeFps * safeDur);

  const isProRes = format === 'mov-prores';
  const ext = format.startsWith('mov') ? 'mov' : 'mp4';
  const tmpOut = path.join(os.tmpdir(), `adobestock-${Date.now()}.${ext}`);
  let browser = null;

  try {
    console.log(`[Adobe Stock Renderer] ${safeW}x${safeH} @ ${safeFps}fps (${totalFrames} frames) -> ${format}`);

    browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--use-gl=angle',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        `--window-size=${safeW},${safeH}`
      ]
    });

    const page = await browser.newPage();
    await page.setViewport({ width: safeW, height: safeH, deviceScaleFactor: 1 });

    // Load studio in dedicated headless render mode
    await page.goto(`http://127.0.0.1:${PORT}/?renderMode=1`, {
      waitUntil: 'networkidle0',
      timeout: 30000
    });

    // Inject exact scene config & resize WebGL buffer to target 4K/HD resolution
    await page.evaluate((cfg, w, h) => {
      window.__stockLoadConfig(cfg, w, h);
    }, config, safeW, safeH);

    // Build FFmpeg arguments compliant with Adobe Stock Technical Guidelines
    // -an: strictly no audio track (prevents silent-track rejections)
    const ffmpegArgs = [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'png',
      '-framerate', String(safeFps),
      '-i', '-',
      '-an'
    ];

    if (isProRes) {
      // Apple ProRes 422 HQ (10-bit 4:2:2 — Zero Banding Gold Standard for Adobe Stock)
      ffmpegArgs.push(
        '-c:v', 'prores_ks',
        '-profile:v', '3',
        '-vendor', 'apl0',
        '-bits_per_mb', '8000',
        '-pix_fmt', 'yuv422p10le',
        '-f', 'mov',
        tmpOut
      );
    } else if (ext === 'mov') {
      // QuickTime H.264 High Profile
      ffmpegArgs.push(
        '-c:v', 'libx264',
        '-profile:v', 'high',
        '-level', '5.1',
        '-preset', 'slow',
        '-crf', String(crf),
        '-pix_fmt', 'yuv420p',
        '-color_primaries', 'bt709',
        '-color_trc', 'bt709',
        '-colorspace', 'bt709',
        '-movflags', '+faststart',
        '-f', 'mov',
        tmpOut
      );
    } else {
      // MP4 H.264 High Profile (Rec.709, faststart, max compatibility)
      ffmpegArgs.push(
        '-c:v', 'libx264',
        '-profile:v', 'high',
        '-level', '5.1',
        '-preset', 'slow',
        '-crf', String(crf),
        '-pix_fmt', 'yuv420p',
        '-color_primaries', 'bt709',
        '-color_trc', 'bt709',
        '-colorspace', 'bt709',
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
        else reject(new Error(`FFmpeg error (code ${code}): ${ffmpegErr.slice(-300)}`));
      });
      ffmpeg.on('error', reject);
    });

    // Capture exact frames 0 .. totalFrames-1 (frame N === frame 0 for seamless loop)
    for (let f = 0; f < totalFrames; f++) {
      const progress = f / totalFrames; // [0, 1) exact seamless loop phase
      await page.evaluate((p, dur) => {
        window.__stockSeekPhase(p, dur);
      }, progress, safeDur);

      const pngBuffer = await page.screenshot({ type: 'png' });
      const ok = ffmpeg.stdin.write(pngBuffer);
      if (!ok) await new Promise((r) => ffmpeg.stdin.once('drain', r));
    }

    ffmpeg.stdin.end();
    await ffmpegDone;
    await browser.close();
    browser = null;

    res.setHeader('Content-Type', ext === 'mov' ? 'video/quicktime' : 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="adobestock-${safeW}x${safeH}-${safeFps}fps.${ext}"`);

    const stream = fs.createReadStream(tmpOut);
    stream.pipe(res);
    stream.on('close', () => fs.unlink(tmpOut, () => {}));
  } catch (err) {
    if (browser) await browser.close().catch(() => {});
    fs.unlink(tmpOut, () => {});
    console.error('[Adobe Stock Render Error]', err);
    res.status(500).json({ error: err.message || 'Render failed' });
  }
});

app.listen(PORT, () => {
  console.log(`\n🎬 MotionHero — Adobe Stock Pro Edition running at:`);
  console.log(`   http://localhost:${PORT}\n`);
});
