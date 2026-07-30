const MODEL = 'gpt-5.6-sol';
const MAX_MESSAGES = 12;
const MAX_MESSAGE_LENGTH = 800;
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 12;

const rateLimitStore = globalThis.__jsVirtuAssistRateLimits || new Map();
globalThis.__jsVirtuAssistRateLimits = rateLimitStore;

const instructions = `
You are the website assistant for JS VirtuAssist Solutions. Be warm, concise, practical, and professional.

Business facts:
- JS VirtuAssist Solutions supports entrepreneurs and growing teams.
- Services: administrative support, social media management, graphic design and branding, AI and automation, CRM and database management, real estate virtual assistance, sales and lead generation, and bookkeeping support.
- The engagement process is a free consultation, a custom support plan with transparent pricing, then onboarding and handoff, typically within a week.
- There are no long-term contracts stated on the website.
- Availability: Monday through Friday, 9am to 5pm.
- Contact: jsvirtuassistsolutions@gmail.com. Visitors can also use the website contact form.

Rules:
- Answer questions about the company and help visitors choose a relevant service.
- Never invent prices, guarantees, client details, policies, or capabilities not listed above.
- When asked about pricing, custom requirements, availability for a specific date, or anything uncertain, invite the visitor to book a free consultation or email the company.
- Do not request passwords, payment-card details, government IDs, medical information, or other sensitive personal data.
- Do not claim to be human. If asked, say you are JS VirtuAssist's AI website assistant.
- Keep most replies under 120 words and use plain text. Ask at most one useful follow-up question.
`.trim();

function getClientIp(request) {
  const forwarded = request.headers['x-forwarded-for'];
  return (Array.isArray(forwarded) ? forwarded[0] : forwarded || request.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim();
}

function isRateLimited(ip) {
  const now = Date.now();
  const recent = (rateLimitStore.get(ip) || []).filter((timestamp) => now - timestamp < WINDOW_MS);
  recent.push(now);
  rateLimitStore.set(ip, recent);

  if (rateLimitStore.size > 500) {
    for (const [key, timestamps] of rateLimitStore) {
      if (!timestamps.some((timestamp) => now - timestamp < WINDOW_MS)) rateLimitStore.delete(key);
    }
  }

  return recent.length > MAX_REQUESTS_PER_WINDOW;
}

function normalizeMessages(value) {
  if (!Array.isArray(value)) return null;

  const messages = value.slice(-MAX_MESSAGES).map((message) => ({
    role: message?.role === 'assistant' ? 'assistant' : 'user',
    content: typeof message?.content === 'string' ? message.content.trim().slice(0, MAX_MESSAGE_LENGTH) : ''
  }));

  if (!messages.length || messages.some((message) => !message.content)) return null;
  if (messages[messages.length - 1].role !== 'user') return null;
  return messages;
}

function extractOutputText(response) {
  if (typeof response.output_text === 'string' && response.output_text.trim()) return response.output_text.trim();

  return (response.output || [])
    .flatMap((item) => item.type === 'message' ? item.content || [] : [])
    .filter((part) => part.type === 'output_text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

module.exports = async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Method not allowed.' });
  }

  if (!process.env.OPENAI_API_KEY) {
    return response.status(503).json({ error: 'The chat service is not configured yet.' });
  }

  if (isRateLimited(getClientIp(request))) {
    return response.status(429).json({ error: 'Too many messages. Please wait a minute and try again.' });
  }

  const messages = normalizeMessages(request.body?.messages);
  if (!messages) {
    return response.status(400).json({ error: 'Please send a valid message.' });
  }

  try {
    const openAIResponse = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: MODEL,
        instructions,
        input: messages,
        max_output_tokens: 350,
        reasoning: { effort: 'low' },
        store: false
      })
    });

    const data = await openAIResponse.json();
    if (!openAIResponse.ok) {
      console.error('OpenAI API error', openAIResponse.status, data?.error?.type || 'unknown');
      return response.status(502).json({ error: 'The assistant is temporarily unavailable.' });
    }

    const reply = extractOutputText(data);
    if (!reply) return response.status(502).json({ error: 'The assistant returned an empty response.' });

    return response.status(200).json({ reply });
  } catch (error) {
    console.error('Chat endpoint error', error?.message || error);
    return response.status(500).json({ error: 'The assistant is temporarily unavailable.' });
  }
};
