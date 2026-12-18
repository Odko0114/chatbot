# Chatin asentaminen verkkosivuille / Installing the chat on your website

Replace OUR-SERVER and CLIENT-ID before sending. / Vaihda OUR-SERVER ja CLIENT-ID ennen lähettämistä.

---

## 🇫🇮 Suomeksi

Lisää tämä yksi rivi verkkosivuillesi:

```
<script src="https://OUR-SERVER/widget.js" data-client="CLIENT-ID" defer></script>
```

Kerro meille myös sivustosi osoite (esim. `www.yrityksesi.fi`), jotta chat toimii juuri sinun sivuillasi.

### WordPress
1. Kirjaudu WordPressiin. Valitse **Lisäosat → Lisää uusi**.
2. Hae **WPCode** ja klikkaa **Asenna** ja sitten **Ota käyttöön**.
3. Valitse vasemmasta valikosta **Code Snippets → Header & Footer**.
4. Liitä rivi kohtaan **Footer**. Klikkaa **Save Changes**.
5. Avaa sivustosi. Oikeaan alakulmaan ilmestyy chat-pallo.

### Wix
(Vaatii Wixin maksullisen paketin ja oman verkkotunnuksen.)
1. Avaa Wixin hallintapaneeli. Valitse **Asetukset → Mukautettu koodi** (Custom Code).
2. Klikkaa **+ Lisää mukautettu koodi**.
3. Liitä rivi. Valitse **Kaikki sivut** ja sijainniksi **Body – loppu**.
4. Klikkaa **Käytä**. Julkaise sivusto uudelleen.

### Muut sivustot
Liitä rivi jokaisen sivun koodiin juuri ennen `</body>`-tagia, tai pyydä sivustosi tekijää tekemään se. Se vie noin 2 minuuttia.

---

## 🇬🇧 In English

Add this one line to your website:

```
<script src="https://OUR-SERVER/widget.js" data-client="CLIENT-ID" defer></script>
```

Also tell us your website address (e.g. `www.yourcompany.fi`) so the chat works on your site.

### WordPress
1. Log in to WordPress. Go to **Plugins → Add New**.
2. Search for **WPCode**, click **Install**, then **Activate**.
3. In the left menu, go to **Code Snippets → Header & Footer**.
4. Paste the line into the **Footer** box. Click **Save Changes**.
5. Open your website. A chat bubble appears in the bottom-right corner.

### Wix
(Needs a paid Wix plan and your own domain.)
1. Open the Wix dashboard. Go to **Settings → Custom Code**.
2. Click **+ Add Custom Code**.
3. Paste the line. Choose **All pages** and place it in **Body – end**.
4. Click **Apply**. Publish the site again.

### Any other website
Paste the line into every page just before the `</body>` tag, or ask your web designer to do it. It takes about 2 minutes.
