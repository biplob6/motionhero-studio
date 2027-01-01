export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { prompt, style = '3D Cinematic', imageBase64, mimeType, userApiKey } = req.body || {};
  const apiKey = userApiKey || process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return res.status(400).json({
      error: 'GEMINI_API_KEY is missing. Set it in Vercel Environment Variables or in the API tab.'
    });
  }

  try {
    const systemInstruction = `You are an elite 60 FPS HTML5 Canvas Motion Graphics & Web Visual Effects Engineer.
Return a JSON object with a single key "code" containing ONLY the raw JavaScript body of:
function renderFrame(ctx, w, h, t, dur, state, img) { ... }

Parameters available:
- ctx: CanvasRenderingContext2D
- w, h: Canvas width and height
- t: Elapsed time in seconds (0 to dur)
- dur: Total duration in seconds
- state: { headline, subtitle, primaryColor, accentColor, speed, intensity }
- img: HTMLImageElement or null (when img && img.complete && img.naturalWidth, draw it smoothly with parallax, zoom, glow, or lighting)

Rules:
1. Pure 2D Canvas JavaScript only. No markdown fences, no function wrapper, no DOM/fetch/external libs.
2. Scale all sizes relative to w and h so 16:9, 9:16, and 1:1 all look sharp.
3. Render state.headline and state.subtitle cleanly if non-empty.`;

    const parts = [
      {
        text: `Create a premium, broadcast-quality motion graphics animation.
Motion Style: ${style}
User Prompt: ${prompt || 'Cinematic golden bokeh motion stock background with floating light particles and smooth zoom'}
Has Reference Image: ${imageBase64 ? 'YES' : 'NO'}`
      }
    ];

    if (imageBase64 && mimeType) {
      parts.push({
        inline_data: {
          mime_type: mimeType,
          data: imageBase64
        }
      });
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
            properties: {
              code: { type: 'STRING' }
            },
            required: ['code']
          }
        }
      })
    });

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || 'Gemini API request failed'
      });
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    let code = '';
    try {
      const parsed = JSON.parse(rawText);
      code = parsed.code || '';
    } catch {
      code = rawText;
    }

    code = code.replace(/^```(?:javascript|js)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const fnMatch = code.match(/^function\s+renderFrame\s*\([^)]*\)\s*\{([\s\S]*)\}$/);
    if (fnMatch) code = fnMatch[1].trim();

    return res.status(200).json({ code });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Internal Server Error' });
  }
}
