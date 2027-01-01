export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { prompt, style = '3D Cinematic', imageBase64, mimeType, userApiKey } = req.body || {};
  const apiKey = (userApiKey || process.env.GEMINI_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();

  if (!apiKey) {
    return res.status(400).json({
      error: 'API Key is missing. Add a Gemini API Key or OpenRouter API Key (sk-or-...) in the API tab or .env.'
    });
  }

  const systemInstruction = `You are an elite HyperFrames HTML/CSS/GSAP Motion Graphics Architect.
Return a JSON object with a single key "html" containing a COMPLETE, self-contained HTML5 document (<!DOCTYPE html>...) designed for deterministic frame-by-frame video rendering.

CRITICAL HYPERFRAMES CONTRACT:
1. The document MUST fill 100vw x 100vh with overflow:hidden and scale cleanly to 16:9, 9:16, and 1:1 using viewport units (vw, vh, vmin, clamp()).
2. You MUST define a global deterministic seek function:
   window.__hfSeek = function(t, dur) { ... }
   where t is current time in seconds (0 to dur) and dur is total duration in seconds.
   - Update ALL animations (CSS transforms, opacity, blur, gradients, 3D rotateX/Y, particles, parallax) purely as a function of t and dur inside window.__hfSeek(t, dur) so Node.js Puppeteer frame capture is 100% frame-accurate!
   - Do NOT rely on CSS @keyframes or setInterval for primary motion (they don't sync with frame-by-frame seeking). Drive transforms directly from t and dur inside __hfSeek(t, dur).
3. Support live state injection via:
   window.__hfSetState = function(s) { ... }
   where s = { headline, subtitle, primaryColor, accentColor, speed, intensity, imageDataUrl }.
   - If s.imageDataUrl is provided, display it inside an <img> or background layer with smooth 2.5D parallax/zoom/glow.
   - Update headline/subtitle DOM elements and CSS custom properties (--primary, --accent) inside __hfSetState.
4. No external CDN dependencies required (pure HTML + CSS 3D + vanilla JS math/easing) so offline Node.js Puppeteer renders instantaneously with zero network lag.`;

  const userPrompt = `Build a broadcast-grade HyperFrames motion composition.
Style: ${style}
User Prompt: ${prompt || 'Cinematic luxury golden bokeh motion background with smooth 3D depth and bold typography'}
Has Reference Image: ${imageBase64 ? 'YES — feature the uploaded image prominently with cinematic camera zoom, 3D tilt, and volumetric lighting.' : 'NO — create a rich procedural HTML/CSS 3D & glow composition.'}`;

  try {
    // Route 1: OpenRouter API (if key starts with sk-or-)
    if (apiKey.startsWith('sk-or-')) {
      const content = [{ type: 'text', text: userPrompt }];
      if (imageBase64 && mimeType) {
        content.push({
          type: 'image_url',
          image_url: { url: `data:${mimeType};base64,${imageBase64}` }
        });
      }

      const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://motionhero.studio',
          'X-Title': 'MotionHero HyperFrames Studio'
        },
        body: JSON.stringify({
          model: 'google/gemini-2.5-flash',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content }
          ]
        })
      });

      const orData = await orRes.json();
      if (!orRes.ok) {
        return res.status(orRes.status).json({ error: orData?.error?.message || 'OpenRouter API failed' });
      }
      const raw = orData?.choices?.[0]?.message?.content || '';
      const parsed = JSON.parse(raw);
      return res.status(200).json({ html: parsed.html || raw });
    }

    // Route 2: Google Gemini API
    const parts = [{ text: userPrompt }];
    if (imageBase64 && mimeType) {
      parts.push({ inline_data: { mime_type: mimeType, data: imageBase64 } });
    }

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
    const response = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: { html: { type: 'STRING' } },
            required: ['html']
          }
        }
      })
    });

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({ error: data?.error?.message || 'Gemini API request failed' });
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    let html = '';
    try {
      html = JSON.parse(rawText).html || '';
    } catch {
      html = rawText;
    }
    html = html.replace(/^```(?:html)?\s*/i, '').replace(/\s*```$/i, '').trim();
    return res.status(200).json({ html });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Internal Server Error' });
  }
}
