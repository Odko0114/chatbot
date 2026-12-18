// The sales guide for salespeople: /myynti
// Public (but hidden from search engines). No secrets here: the company list is shared
// separately as a Google Sheet.

const { publicBaseUrl } = require('./urls');

function renderSalesGuide() {
  const base = publicBaseUrl();
  const demo = `${base}/demo/kaakelikuu`;
  const video = `${base}/esittely.mp4`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Sales guide</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; background: #f3f5f6; color: #17212b; line-height: 1.55; }
  header { background: #0f6475; color: #fff; padding: 26px 18px; }
  header h1 { margin: 0; font-size: 26px; } header p { margin: 6px 0 0; opacity: .9; }
  main { max-width: 760px; margin: 0 auto; padding: 18px 16px 60px; }
  section { background: #fff; border: 1px solid #e3e8eb; border-radius: 14px; padding: 18px; margin-bottom: 14px; }
  h2 { margin: 0 0 10px; font-size: 20px; }
  .fi { background: #eef6f7; border-left: 4px solid #0f6475; padding: 10px 12px; border-radius: 6px; margin: 8px 0; }
  .fi small { display: block; color: #4b5a63; margin-top: 4px; }
  a.btn { display: inline-block; background: #0f6475; color: #fff; padding: 11px 16px; border-radius: 10px; font-weight: 700; text-decoration: none; margin: 4px 6px 4px 0; }
  li { margin-bottom: 6px; }
  .no li::marker { content: "✗  "; color: #a33; }
</style></head>
<body>
<header><h1>Sales guide</h1><p>Everything you need to sell the chat assistant. Read once (10 min).</p></header>
<main>

<section><h2>1. What we sell (in one sentence)</h2>
<p>A chat assistant for a company's website. It answers customers' questions <b>day and night</b> using the company's own prices,
in Finnish, Swedish and English, and when a customer wants a quote, it collects their details and emails them to the owner immediately.</p>
<p><b>Who buys it:</b> small renovation, plumbing, electrical, painting and cleaning companies. The owner is busy on a job site and can't answer the phone,
so customers go to a competitor.</p>
<p><a class="btn" href="${demo}" target="_blank">Try the demo</a><a class="btn" href="${video}" target="_blank">▶ Video (51 s)</a></p>
<p><small>The demo company "Kaakelikuu" is fictional. Always say so.</small></p></section>

<section><h2>2. The offer</h2>
<ul>
<li><b>1 month free</b>, on their own website. No contract, no card, nothing to pay.</li>
<li><b>We do the setup.</b> They fill in one short form (about 5 minutes); the assistant is ready the same day.</li>
<li>Installing = pasting one line of code on their website (we send instructions for WordPress and Wix, or help them).</li>
<li><b>After the free month: €49 per month.</b> No setup fee, no contract, cancel any time (no VAT is added).</li>
<li><b>Promise to the first clients:</b> their price stays €49 per month, even if prices go up later.</li>
</ul></section>

<section><h2>3. How you work (step by step)</h2>
<ol>
<li>Open the <b>lead board</b> (you got the link from the project owner; save it as a bookmark).</li>
<li>Pick a company with an empty <b>Salesperson</b> box. Write your name there and press <b>Save</b> <b>before</b> contacting them, so nobody else contacts the same company.
Companies marked 🤖 "Robot emailed" already got our email: perfect for a phone call.</li>
<li>For companies the robot has not emailed: click <b>✉️ Email</b>. Type your name and phone once. Read the email, press <b>Open in my email app</b> and send it from your own email. Then set the status to <b>Emailed</b>.</li>
<li>No answer in 4–5 days? Call them once (script below). Calling and visiting work better than email.</li>
<li>Write what happened in <b>Notes</b> (e.g. "call back Tue 10:00") and change the status: <b>Replied</b> / <b>Call booked</b> / <b>Free trial</b> / <b>Client</b> / <b>Not interested</b>.</li>
<li>They say yes → message the project owner with the company name and the owner's email. The owner sends them the form link.</li>
</ol>
<p><b>Max 10 new emails per day per person.</b> One personal email at a time; never send the same email to many companies at once (that is spam).</p></section>

<section><h2>4. Phone script (Finnish)</h2>
<div class="fi">"Hei, täällä [nimi]. Lähetin teille sähköpostia chat-avustajasta. Onko teillä hetki?"<small>Hi, this is [name]. I sent you an email about a chat assistant. Do you have a moment?</small></div>
<div class="fi">"Moni asiakas katsoo remonttifirman sivuja illalla, kun te olette jo kotona. Meidän avustaja vastaa heille teidän hinnoilla ja ottaa tarjouspyynnön talteen, niin aamulla teillä on valmis lista soitettavista."<small>Many customers look at company websites in the evening when you're already at home. Our assistant answers them with your prices and saves the quote request, so in the morning you have a ready list of people to call.</small></div>
<div class="fi">"Kokeilu on kuukauden ilmainen, eikä siitä jää mitään velvoitteita. Saanko lähettää lomakkeen, niin laitamme sen pystyyn?"<small>The trial is free for a month, with no obligations. Can I send you the form so we can set it up?</small></div></section>

<section><h2>5. Common questions (answers in Finnish)</h2>
<div class="fi"><b>"Mitä se maksaa?"</b><br>"Ensimmäinen kuukausi on ilmainen. Sen jälkeen 49 euroa kuukaudessa, ei avausmaksua, ja voitte lopettaa milloin tahansa. Ensimmäisten asiakkaiden hinta pysyy 49 eurossa myös jatkossa."<small>"What does it cost?" First month free, then €49 a month, no setup fee, cancel any time. The first clients keep €49 even if prices go up.</small></div>
<div class="fi"><b>"Entä jos botti vastaa väärin?"</b><br>"Se vastaa vain teidän antamien tietojen pohjalta eikä keksi hintoja. Jos se ei tiedä, se lupaa että otatte yhteyttä."<small>"What if it answers wrong?" It only uses your information and never invents prices. If it doesn't know, it says you'll be in touch.</small></div>
<div class="fi"><b>"Pitääkö minun tehdä jotain?"</b><br>"Täytätte yhden lomakkeen (5 min) ja sivuille lisätään yksi koodirivi. Autamme siinä."<small>"Do I have to do anything?" One form (5 min) and one line of code on the website. We help.</small></div>
<div class="fi"><b>"Onko asiakkaiden tiedot turvassa?"</b><br>"Kyllä. Tiedot menevät vain teille, keskustelut poistetaan 30 päivän jälkeen, eikä evästeitä käytetä."<small>"Is customer data safe?" Yes. Data goes only to you, chats are deleted after 30 days, no cookies.</small></div>
<div class="fi"><b>"Toimiiko ruotsiksi?"</b><br>"Kyllä, suomeksi, ruotsiksi ja englanniksi."<small>"Does it work in Swedish?" Yes: Finnish, Swedish and English.</small></div></section>

<section><h2>6. Answering email replies (copy, paste, change the name)</h2>
<div class="fi"><b>They wrote "kyllä" (yes):</b><br>"Hienoa, kiitos! Tässä lyhyt lomake (noin 5 min), jonka perusteella avustaja tehdään teidän tiedoillanne: [LOMAKELINKKI]. Kun se on täytetty, avustaja on valmis samana päivänä, ja lähetämme ohjeet sen lisäämiseen sivuillenne."<small>Get the form link from the project owner (admin page → "+ Create a form link").</small></div>
<div class="fi"><b>They asked for more information:</b><br>"Kiitos vastauksesta! Avustaja vastaa asiakkaillenne teidän hinnoillanne ja kerää tarjouspyynnöt (nimi, puhelin, työ, ajankohta) suoraan sähköpostiinne. Kuukauden kokeilu on ilmainen, eikä siitä jää velvoitteita. Sopisiko, että soitan 5 minuutin puhelun, esimerkiksi huomenna?"<small>Then call them.</small></div>
<div class="fi"><b>They said no:</b><br>"Kiitos vastauksesta, emme ota enää yhteyttä. Hyvää jatkoa!"<small>The robot marks "no thanks" by itself; set the status to "Do not contact" if it didn't.</small></div></section>

<section><h2>7. Rules (important)</h2>
<ul class="no">
<li>Don't promise prices, features or results that are not on this page. If unsure: "I'll check and get back to you."</li>
<li>Don't say we are a registered company or that a school is behind this. We are students testing a product.</li>
<li>Don't pretend the demo company is real.</li>
<li>Don't contact a company someone else has written their name next to.</li>
<li>If a company says no or "don't contact me": set the status to <b>Do not contact</b>. Nobody (and no robot) contacts them again.</li>
<li>Don't share the lead board link or customer information outside the team.</li>
</ul></section>

<section><h2>8. Your commission</h2>
<p><b>30% of everything a client you brought pays, for their first 12 months.</b> You get paid only after the client pays.
A client is "yours" if your name is in the Salesperson box on the lead board and they start the free trial within 60 days of your first contact.
The details are in the short agreement you get from the project owner.</p></section>

</main></body></html>`;
}

module.exports = { renderSalesGuide };
