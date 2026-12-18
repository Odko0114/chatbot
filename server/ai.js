// Talks to the Anthropic API (the AI).
//
// How one chat turn works:
// 1. We send the AI: the bot rules + business info (system prompt), the
//    conversation so far, and a description of the "submit_quote_request" tool.
// 2. The AI either replies with text, or asks us to run the tool (when it has
//    collected a customer's details). If it asks for the tool, we run it, send
//    the result back, and the AI then writes its final reply.
// 3. We log how many tokens each AI call used, so we know the cost per client.

const Anthropic = require('@anthropic-ai/sdk');
const { buildSystemPrompt, buildDynamicContext } = require('./prompt');
const { logUsage } = require('./storage');
const { handleQuoteRequest } = require('./quotes');

const MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';
const EFFORT = process.env.AI_EFFORT || 'low'; // how hard the AI "thinks": low = fast and cheap
const MAX_TOOL_ROUNDS = 3;

// There are two ways to send the key to Anthropic: the "x-api-key" header or an
// "Authorization: Bearer" header. Different key types accept different ways, so
// checkKey() tries both when the server starts and remembers the one that works.
let authMode = 'x-api-key';
let anthropic = null;

function cleanKey() {
  return (process.env.ANTHROPIC_API_KEY || '').trim().replace(/^["'“”]+|["'“”]+$/g, '');
}

function makeClient(mode) {
  const key = cleanKey();
  // Only the key from .env is used (never other Anthropic logins on the computer).
  if (mode === 'bearer') {
    return new Anthropic({ apiKey: key, authToken: null, timeout: 30_000, maxRetries: 2 });
  }
  return new Anthropic({ apiKey: null, authToken: null, defaultHeaders: { 'x-api-key': key }, timeout: 30_000, maxRetries: 2 });
}

function getClient() {
  if (!cleanKey()) throw new Error('ANTHROPIC_API_KEY is missing from .env');
  if (!anthropic) anthropic = makeClient(authMode);
  return anthropic;
}

// Tests the key once at startup. Returns { ok, mode } or { ok: false, reason }.
async function checkKey() {
  const key = cleanKey();
  if (!key) return { ok: false, reason: 'missing' };
  if (/\s/.test(key) || !key.startsWith('sk-ant-')) return { ok: false, reason: 'not-a-key' };
  let lastError = null;
  for (const mode of ['x-api-key', 'bearer']) {
    try {
      await makeClient(mode).messages.create({ model: MODEL, max_tokens: 16, messages: [{ role: 'user', content: 'Hi' }] });
      authMode = mode;
      anthropic = makeClient(mode);
      return { ok: true, mode };
    } catch (err) {
      lastError = err;
      if (err.status !== 401) break; // not a key problem (e.g. no credit, wrong model): stop trying
    }
  }
  return { ok: false, reason: 'rejected', status: lastError && lastError.status, message: lastError && lastError.message };
}

const QUOTE_TOOL = {
  name: 'submit_quote_request',
  description:
    "Send the customer's quote/booking request to the business owner by email. Call this only after the customer has given their name, phone number, address or area, job details and preferred timing, and you have briefly confirmed them with the customer.",
  input_schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: "Customer's name" },
      phone: { type: 'string', description: "Customer's phone number, exactly as they gave it" },
      area: { type: 'string', description: 'Address or area/town where the job is' },
      job_type: { type: 'string', description: 'Short job type in Finnish, 1–4 words, e.g. "Muuttosiivous" or "Ikkunanpesu"' },
      job_details: { type: 'string', description: 'Size and details of the job in Finnish, e.g. "Kaksio 55 m², uuni ja jääkaappi, 8 ikkunaa"' },
      preferred_timing: { type: 'string', description: 'When the customer would like the job done, as they said it' },
      email: { type: 'string', description: "Customer's email address, only if they gave one" },
      customer_language: { type: 'string', enum: ['fi', 'sv', 'en'], description: 'Language the customer is writing in (fi = Finnish, sv = Swedish, en = English)' },
    },
    required: ['name', 'phone', 'area', 'job_type', 'job_details', 'preferred_timing', 'customer_language'],
    additionalProperties: false,
  },
};

// Runs one chat turn. `history` is the conversation so far, ending with the
// customer's newest message: [{ role: 'user' | 'assistant', content: 'text' }, ...]
// Returns { reply, quoteSubmitted }.
async function chat(client, history, { conversationId } = {}) {
  const system = [
    // The big, unchanging part: cached by Anthropic for a few minutes.
    { type: 'text', text: buildSystemPrompt(client), cache_control: { type: 'ephemeral' } },
    // The small, changing part.
    { type: 'text', text: buildDynamicContext() },
  ];

  const messages = history.map((m) => ({ role: m.role, content: m.content }));
  let quoteSubmitted = false;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const response = await getClient().messages.create({
      model: MODEL,
      max_tokens: 2000,
      thinking: { type: 'adaptive' },
      output_config: { effort: EFFORT },
      system,
      tools: [QUOTE_TOOL],
      messages,
    });

    const u = response.usage || {};
    logUsage(client.id, {
      model: MODEL,
      conversationId,
      input: u.input_tokens || 0,
      output: u.output_tokens || 0,
      cacheWrite: u.cache_creation_input_tokens || 0,
      cacheRead: u.cache_read_input_tokens || 0,
    });

    if (response.stop_reason === 'refusal') {
      return { reply: null, quoteSubmitted, refused: true };
    }

    const toolUses = response.content.filter((b) => b.type === 'tool_use');
    if (response.stop_reason === 'tool_use' && toolUses.length && round < MAX_TOOL_ROUNDS) {
      // Keep the AI's full answer (including its hidden "thinking" blocks) unchanged.
      messages.push({ role: 'assistant', content: response.content });
      const results = [];
      for (const tu of toolUses) {
        let result;
        if (tu.name === 'submit_quote_request') {
          result = await handleQuoteRequest(client, tu.input, { conversationId });
          if (result.ok) quoteSubmitted = true;
        } else {
          result = { ok: false, message: 'Unknown tool.' };
        }
        results.push({
          type: 'tool_result',
          tool_use_id: tu.id,
          content: result.message,
          ...(result.ok ? {} : { is_error: true }),
        });
      }
      messages.push({ role: 'user', content: results });
      continue;
    }

    const reply = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    return { reply: reply || null, quoteSubmitted };
  }
  return { reply: null, quoteSubmitted };
}

// ---------- writing a new client's info sheet (questionnaire) ----------
const INFO_WRITER = `You write the "business information sheet" for the website chat assistant of a small Finnish business.
The chat assistant will answer customers ONLY from this sheet, so accuracy matters more than style.

Output: Finnish Markdown, nothing else (no preface, no code fences). Use exactly this structure, keeping section titles:
# <business name>
<one short paragraph: what the company does, where; contact details>
## Palvelut ja hinnat
<a "### <service name>" heading per service, each followed by "- " bullet lines with prices and details>
## Emme tee
## Toiminta-alue
## Aukioloajat
## Miten tarjous ja varaus toimii
## Maksaminen
## Usein kysytyt kysymykset
<questions as **Kysymys?** followed by the answer on the next line>

Rules:
- Use ONLY facts written in the input. Never invent services, prices, discounts, guarantees, timeframes or certificates.
- Copy every price, number and condition exactly. Keep "alkaen", "noin", "sis. alv" etc. If VAT is not mentioned, do not mention it.
- The input may be messy, pasted from a website, or in Swedish or English: translate to clear Finnish without changing facts.
- If a section has no information, write a single line: "- (Ei tietoa – kysy omistajalta)".
- Keep it compact and well organised. No marketing language.`;

async function writeInfoSheet(form) {
  const input = Object.entries(form)
    .filter(([k, v]) => v && !['brandColor', 'language', 'privacyUrl', 'bookingLink'].includes(k))
    .map(([k, v]) => `### ${k}\n${v}`)
    .join('\n\n');
  const response = await getClient().messages.create({
    model: MODEL,
    max_tokens: 8000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    system: INFO_WRITER,
    messages: [{ role: 'user', content: `Answers from the business's questionnaire:\n\n${input}` }],
  });
  if (response.stop_reason === 'refusal') throw new Error('refused');
  const text = response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .replace(/^```(?:markdown)?\s*|\s*```$/g, '')
    .trim();
  if (!text.startsWith('#')) throw new Error('unexpected output');
  return text + '\n';
}

module.exports = { chat, checkKey, writeInfoSheet, MODEL };
