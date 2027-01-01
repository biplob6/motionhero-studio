const MODEL_ENDPOINTS = {
  'wan-i2v': 'fal-ai/wan-i2v',
  'kling-i2v': 'fal-ai/kling-video/v1.6/standard/image-to-video',
  'ltx-t2v': 'fal-ai/ltx-video',
  'wan-t2v': 'fal-ai/wan/v2.1/1.3b/text-to-video'
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const userFalKey = req.method === 'GET' ? req.query?.userFalKey : req.body?.userFalKey;
  const falKey = userFalKey || process.env.FAL_API_KEY;

  if (!falKey) {
    return res.status(400).json({
      error: 'FAL_API_KEY is not configured. Add it in Vercel Environment Variables or in the API tab.'
    });
  }

  if (req.method === 'GET') {
    const { requestId, modelKey } = req.query;
    const endpoint = MODEL_ENDPOINTS[modelKey];
    if (!requestId || !endpoint) {
      return res.status(400).json({ error: 'Missing requestId or invalid modelKey' });
    }
    try {
      const statusRes = await fetch(
        `https://queue.fal.run/${endpoint}/requests/${requestId}/status`,
        { headers: { Authorization: `Key ${falKey}` } }
      );
      const statusData = await statusRes.json();
      if (statusData.status === 'COMPLETED') {
        const resultRes = await fetch(
          `https://queue.fal.run/${endpoint}/requests/${requestId}`,
          { headers: { Authorization: `Key ${falKey}` } }
        );
        const resultData = await resultRes.json();
        const videoUrl = resultData?.video?.url || resultData?.data?.video?.url || null;
        return res.status(200).json({ status: 'COMPLETED', videoUrl, raw: resultData });
      }
      return res.status(200).json({
        status: statusData.status || 'IN_PROGRESS',
        queuePosition: statusData.queue_position ?? null
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Polling failed' });
    }
  }

  if (req.method === 'POST') {
    try {
      const { prompt, imageDataUrl, modelKey = 'wan-i2v', aspectRatio = '16:9' } = req.body || {};
      const endpoint = MODEL_ENDPOINTS[modelKey];
      if (!endpoint) return res.status(400).json({ error: 'Invalid model selected' });

      const payload = {
        prompt: prompt || 'Cinematic smooth camera dolly motion, realistic lighting, high detail, 4k'
      };
      if (modelKey.endsWith('-i2v')) {
        if (!imageDataUrl) return res.status(400).json({ error: 'Please upload a reference image for Image-to-Video mode.' });
        payload.image_url = imageDataUrl;
      } else {
        payload.aspect_ratio = aspectRatio;
      }

      const submitRes = await fetch(`https://queue.fal.run/${endpoint}`, {
        method: 'POST',
        headers: { Authorization: `Key ${falKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const submitData = await submitRes.json();
      if (!submitRes.ok) {
        return res.status(submitRes.status).json({ error: submitData?.detail || submitData?.error || 'Failed to submit video job' });
      }
      return res.status(200).json({ requestId: submitData.request_id, status: 'IN_QUEUE', modelKey });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Job submission failed' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
