# QuoteBot

An AI chat assistant for small local businesses in Finland (cleaning, renovation, painting).

It sits on the company's website as a chat bubble, answers customer questions in Finnish, Swedish or English using only the company's own information, and when a customer wants a price quote it collects their details and emails the owner right away.

**Live demo:** https://quotebot-crp1.onrender.com/demo/kaakelikuu
(Kaakelikuu is a made-up bathroom renovation company used for the demo. The free server sleeps, so the first load can take about 30 seconds.)

---

## The problem

Small trade businesses lose customers because nobody answers the phone while they are on a job. A customer who asks "how much does a bathroom renovation cost?" at 9 pm usually just calls the next company.

QuoteBot answers that question straight away and turns the conversation into a quote request the owner can call back the next morning.

## What it does

- **Answers questions 24/7** from the company's own price list and info sheet. It never makes up prices. If something is missing, it says the owner will confirm.
- **Collects quote requests** (name, phone, area, job details, photos) and emails them to the owner.
- **Speaks three languages.** Replies in the language the customer writes in.
- **One line to install.** The company adds one `<script>` tag to its website and a chat bubble appears in its brand colour.
- **Owner page.** Each owner gets a private link to see their quote requests and chats.
- **Monthly report email** with how many chats and quote requests came in.
- **Self-service onboarding.** A new client fills in a form, AI writes their info sheet, I review it, test it and make it live. No code changes.

## How it works

```
Customer on the company website
        │  chat bubble (public/widget.js, Shadow DOM so it never breaks the site's styling)
        ▼
Express server (server/index.js)
        │  checks the website is allowed, rate limits, monthly message cap
        ▼
Claude (server/ai.js + server/prompt.js)
        │  answers only from clients/<company>/info.md
        │  calls a "submit quote" tool when the customer wants a quote
        ▼
Quote saved + emailed to the owner (server/quotes.js, server/email.js)
```

**One server, many companies.** Each company is one folder in `clients/` with a `config.json` (name, colour, contact info, allowed websites) and an `info.md` (services and prices). Adding a company means adding a folder.

## Tech

- Node.js + Express
- Anthropic Claude API (Haiku), with prompt caching to keep costs low
- Plain JavaScript chat widget (no framework)
- Resend / Gmail for email
- JSON files for storage
- Hosted on Render, tests run on GitHub Actions

## Run it yourself

You need Node 18 or newer and an Anthropic API key.

```bash
npm install
cp .env.example .env     # then add your ANTHROPIC_API_KEY
npm start
```

Open http://localhost:3000/demo/kaakelikuu and start chatting.

Without an email key, quote emails are printed in the terminal instead of being sent.

Other commands:

```bash
npm run chat kaakelikuu        # chat with a company's bot in the terminal
npm run new-client my-company  # create a new company folder from the template
npm test                       # 40 tests, no internet or API key needed
```

## Project structure

| Folder | What's inside |
|---|---|
| `server/` | The web server, AI calls, quotes, emails, admin and owner pages |
| `public/widget.js` | The chat bubble that goes on client websites |
| `clients/` | One folder per company (the demo companies are fictional) |
| `scripts/` | Command-line tools: test chat, add/remove client, reports |
| `tests/` | Automated tests (they use a fake AI, so they run offline) |
| `docs/` | Install guide for clients, privacy and data-processing templates |

## Status

Working product, live on Render. I also built a lead-finding and outreach system around it (finds local companies from the Finnish business register, checks if they already have a chat, sends a short email). The real lead data is kept private; `leads/leads.json` here is fictional sample data.

Built by Odgerel Batdelger.
