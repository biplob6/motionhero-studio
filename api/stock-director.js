export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { prompt, imageBase64, mimeType, userApiKey, takeIndex = 1, previousPresets = [] } = req.body || {};
  const apiKey = (userApiKey || process.env.GEMINI_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();

  if (!apiKey) {
    return res.status(400).json({
      error: 'API Key missing. Save your Gemini (AIza...) or OpenRouter (sk-or-...) key in the 🔑 API tab.'
    });
  }

  const systemInstruction = `You are a Senior Art Director & Commercial Motion Designer specializing in top-selling 4K seamless-loop stock backgrounds for Adobe Stock.
Return ONLY a valid JSON object matching this exact schema:
{
  "presetId": one of ["liquid-gold", "aurora-ribbons", "golden-bokeh", "glass-waves", "cyber-matrix", "plasma-tunnel", "volumetric-rays", "corporate-mesh"],
  "colorA": "#RRGGBB" (deep rich background or shadow tone),
  "colorB": "#RRGGBB" (primary luminous color),
  "colorC": "#RRGGBB" (secondary highlight/accent color),
  "complexity": number between 0.6 and 2.2,
  "flowSpeed": integer 1, 2, or 3 (MUST be integer for seamless loop!),
  "glowIntensity": number between 0.6 and 1.8,
  "scale": number between 0.7 and 2.2,
  "seed": number between 1.0 and 999.0,
  "stockTitle": "Clean, commercial, keyword-rich Adobe Stock title under 70 chars (NO brand names, NO '4K' spam)",
  "stockKeywords": "25 to 30 comma-separated high-converting Adobe Stock keywords ordered by relevance",
  "artDirectionNote": "Short 1-sentence note explaining why this take looks different and commercial"
}

ANTI-REPEAT RULE:
This is Take #${takeIndex}. Previously used presets: ${JSON.stringify(previousPresets)}.
You MUST create a visually distinct color harmony, composition scale, seed, and (when fitting) a fresh presetId compared to previous takes so the user gets unique sellable variations every time.`;

  const userText = `Design an Adobe Stock commercial seamless-loop motion background.
User Concept: ${prompt || 'Luxury abstract dark golden light waves for corporate awards and festive promos'}
Take Number: ${takeIndex}
${imageBase64 ? 'A reference image is attached — extract its color mood, lighting contrast, and atmosphere to design a clean, text-free, sellable stock motion background inspired by it.' : ''}`;

  try {
    // Route 1: OpenRouter
    if (apiKey.startsWith('sk-or-')) {
      const content = [{ type: 'text', text: userText }];
      if (imageBase64 && mimeType) {
        content.push({ type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } });
      }
      const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://motionhero.studio',
          'X-Title': 'MotionHero Adobe Stock Pro'
        },
        body: JSON.stringify({
          model: 'google/gemini-2.5-flash',
          temperature: 0.95,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content }
          ]
        })
      });
      const orData = await orRes.json();
      if (!orRes.ok) return res.status(orRes.status).json({ error: orData?.error?.message || 'OpenRouter request failed' });
      const parsed = JSON.parse(orData?.choices?.[0]?.message?.content || '{}');
      return res.status(200).json(parsed);
    }

    // Route 2: Google Gemini API
    const parts = [{ text: userText }];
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
          temperature: 0.95,
          responseMimeType: 'application/json'
        }
      })
    });
    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ error: data?.error?.message || 'Gemini request failed' });
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(raw);
    return res.status(200).json(parsed);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Director API failed' });
  }
}
