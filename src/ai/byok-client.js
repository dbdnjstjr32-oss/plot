// BYOK (Bring Your Own Key): 사용자가 설정에 넣은 Gemini / OpenAI API 키로 직접 코스 JSON을 요청한다.
// 키는 오직 기기 localStorage에만 저장되며, 별도 서버로 전송되지 않는다.

export async function generateWithByok({ provider, apiKey, prompt }) {
  const key = String(apiKey ?? '').trim();
  if (!key) throw new Error('API 키가 비어 있습니다.');

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.7,
        messages: [
          { role: 'system', content: 'Return only valid JSON wrapped in <<<PLOT_JSON_START>>> and <<<PLOT_JSON_END>>>.' },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenAI 요청 실패 (${res.status}): ${errText.slice(0, 120)}`);
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error('OpenAI 응답이 비어 있습니다.');
    return content;
  }

  // Default: Google Gemini Generative Language API
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7 },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini 요청 실패 (${res.status}): ${errText.slice(0, 120)}`);
  }
  const data = await res.json();
  const content = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('');
  if (!content) throw new Error('Gemini 응답이 비어 있습니다.');
  return content;
}
