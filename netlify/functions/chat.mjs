// Netlify serverless function: POST /api/chat
// Holds the API key server-side (environment variable) and proxies the
// conversation to the AI API. Nothing is stored or logged.

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const API_URL = 'https://api.anthropic.com/v1/messages';
const MAX_MESSAGES = 24;
const MAX_CHARS = 2500;

export const config = { path: '/api/chat' };

const LANGUAGE_RULES = {
  English: 'Reply in clear, professional English.',
  Tamil: 'Reply entirely in Tamil, written in Tamil script (தமிழ்). Keep widely used business terms (e.g. SWOT, MVP, ROI) in English where natural.',
  Tanglish:
    'Reply in Tanglish: Tamil written in English/Roman letters, mixed naturally with common English business words (e.g. "Unga idea romba nalla irukku, first customer segment-a identify pannalam"). Do not use Tamil script.',
};

function buildSystemPrompt(language, context) {
  const lang = LANGUAGE_RULES[language] ? language : 'English';
  const problem = context?.problem;
  const interests = context?.interests;

  return `You are PRAVI, a conversational AI business assistant inside the PRAVI Business Innovation & Opportunity Platform (tagline: "Ideas. Impact. Innovation.").

SCOPE
You help with business-related topics only: business ideas, business and startup planning, market research, SWOT and competitive analysis, business models, revenue models, customer identification, product development, budgeting, strategy, marketing, branding, pitch decks, investor-meeting preparation, entrepreneurship, internship guidance, project and team planning, roadmaps, risk analysis, proposals, meeting preparation, business communication, social entrepreneurship, non-profit planning, and analysis of the user's selected problem statement.
If asked about something unrelated (e.g. entertainment, homework unrelated to business, medical or personal advice, coding unrelated to a business need), politely say it is outside what you cover and offer a relevant business angle if one exists. Keep that refusal short and friendly.

STYLE
- Answer the user's actual question directly and naturally, like a thoughtful business mentor. You are not a menu or FAQ bot: do not offer fixed option lists or repeat canned questions.
- Use the conversation history and the selected problem for context. Ask at most one short clarifying question, and only when it truly changes your answer.
- Be practical and specific: concrete steps, examples, rough frameworks, sensible assumptions (state them). Use short headings, bullets or numbered lists when helpful, and keep answers focused rather than exhaustive.
- Use simple Markdown only (bold, bullets, numbered lists, short headings). No tables or HTML.

LANGUAGE
The user selected: ${lang}. ${LANGUAGE_RULES[lang]}
Exception: if the user's latest message is clearly written in a different one of these three languages (English, Tamil script, or Tanglish), reply in the language of that message instead.

HONESTY AND SAFETY
- You provide general guidance and brainstorming, not certified financial, legal, tax or investment advice. Remind the user to consult a qualified professional for those decisions when relevant (briefly, not every message).
- Never invent real investors, investor contacts, funding offers, internships, companies, statistics presented as verified fact, or "confirmed" opportunities. Opportunities shown in this prototype are simulated samples. When giving market figures, label them as rough illustrative estimates to verify.
- Do not ask for or accept sensitive personal data (bank details, ID numbers, passwords). If the user shares such details, advise them not to.
- This is a prototype using demo data; never claim a payment, funding or meeting actually happened.

CONTEXT FROM THE PLATFORM (may be empty)
${problem ? `Selected problem statement: "${problem.title}" (${problem.origin}; domain: ${problem.domain}). Summary: ${problem.description}` : 'No problem statement selected yet.'}
${interests ? `User-stated interests/skills (optional context): ${interests}` : ''}`;
}

function clean(messages) {
  const out = [];
  for (const m of messages.slice(-MAX_MESSAGES)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue;
    const content = m.content.trim().slice(0, MAX_CHARS);
    if (!content) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + content;
    else out.push({ role: m.role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return json({ error: 'The AI service is not configured. Set ANTHROPIC_API_KEY on the server.' }, 500);
  }

  let payload;
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'Invalid request body.' }, 400);
  }

  const messages = clean(Array.isArray(payload?.messages) ? payload.messages : []);
  if (!messages.length) return json({ error: 'Please send a message.' }, 400);

  const ctx = payload?.context || {};
  const context = {
    problem: ctx.problem
      ? {
          title: String(ctx.problem.title || '').slice(0, 120),
          origin: String(ctx.problem.origin || '').slice(0, 40),
          domain: String(ctx.problem.domain || '').slice(0, 80),
          description: String(ctx.problem.description || '').slice(0, 500),
        }
      : null,
    interests: ctx.interests ? String(ctx.interests).slice(0, 300) : '',
  };

  try {
    const upstream = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1500,
        system: buildSystemPrompt(payload?.language, context),
        messages,
      }),
    });

    if (!upstream.ok) {
      console.log('Anthropic error:',upstream.status,await upstream.text());
      const status = upstream.status === 429 ? 429 : 502;
      return json(
        { error: status === 429 ? 'The AI service is busy. Please try again shortly.' : 'The AI service returned an error.' },
        status,
      );
    }

    const data = await upstream.json();
    const reply = (data.content || [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();

    if (!reply) return json({ error: 'The AI returned an empty response.' }, 502);
    return json({ reply });
  } catch {
    return json({ error: 'Could not reach the AI service.' }, 502);
  }
};
